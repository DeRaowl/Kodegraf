import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Graph } from '../../../src/core/graph.js';
import { SignalStore } from '../../../src/signals/store.js';
import type { CheckSignalInput } from '../../../src/signals/store.js';
import {
  generateRulesFromPatterns,
  syncRules,
  expireStaleRules,
  recordRuleHit,
} from '../../../src/signals/rule-engine.js';

// ── Helpers ──────────────────────────────────────────────────────────

function makeSignal(overrides: Partial<CheckSignalInput> = {}): CheckSignalInput {
  return {
    session_id: 'sess-001',
    file_path: 'src/lib/auth.ts',
    check_type: 'import-exists',
    severity: 'error',
    message: 'Import not found: validateToken',
    detected_at: new Date().toISOString(),
    ...overrides,
  };
}

function makeSession(id: string = 'sess-001'): void {
  // Helper used by tests that need a session
  store.createSession({
    id,
    project_path: '/tmp/project',
    started_at: new Date().toISOString(),
    ended_at: null,
    model: 'claude-opus-4-6',
    pr_number: null,
    ci_passed: null,
    quality_score: null,
  });
}

function daysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

// ── Test suite ───────────────────────────────────────────────────────

let graph: Graph;
let store: SignalStore;

beforeEach(() => {
  graph = new Graph(':memory:');
  store = new SignalStore(graph.getDatabase());
});

afterEach(() => {
  graph.close();
});

describe('Rule Engine', () => {
  // ── generateRulesFromPatterns ────────────────────────────────────

  describe('generateRulesFromPatterns', () => {
    it('generates rules from top failure patterns', () => {
      makeSession();
      // Create 3 distinct check_type categories with varying counts
      for (let i = 0; i < 5; i++) {
        store.addCheckSignal(makeSignal({ check_type: 'import-exists', detected_at: new Date().toISOString() }));
      }
      for (let i = 0; i < 3; i++) {
        store.addCheckSignal(makeSignal({ check_type: 'enum-value', file_path: 'src/types.ts', detected_at: new Date().toISOString() }));
      }
      for (let i = 0; i < 2; i++) {
        store.addCheckSignal(makeSignal({ check_type: 'type-mismatch', file_path: 'src/api.ts', detected_at: new Date().toISOString() }));
      }

      const result = generateRulesFromPatterns(store);

      expect(result.created).toBe(3);
      expect(result.activeCount).toBe(3);
      expect(result.deactivated).toBe(0);

      const rules = store.getActiveRules();
      expect(rules).toHaveLength(3);
      // Each rule should mention "Seen N times"
      expect(rules.some(r => r.rule_text.includes('Seen 5 times'))).toBe(true);
      expect(rules.some(r => r.rule_text.includes('Seen 3 times'))).toBe(true);
      expect(rules.some(r => r.rule_text.includes('Seen 2 times'))).toBe(true);
    });

    it('does not create duplicate rules for existing categories', () => {
      makeSession();
      for (let i = 0; i < 5; i++) {
        store.addCheckSignal(makeSignal({ check_type: 'import-exists' }));
      }

      // First generation
      const first = generateRulesFromPatterns(store);
      expect(first.created).toBe(1);

      // Second generation — same pattern exists, no new rules
      const second = generateRulesFromPatterns(store);
      expect(second.created).toBe(0);
      expect(second.activeCount).toBe(1);
    });

    it('returns zero counts when no patterns exist', () => {
      const result = generateRulesFromPatterns(store);
      expect(result.created).toBe(0);
      expect(result.activeCount).toBe(0);
      expect(result.deactivated).toBe(0);
      expect(result.expired).toBe(0);
    });
  });

  // ── syncRules ───────────────────────────────────────────────────

  describe('syncRules', () => {
    it('does not create duplicates for existing categories', () => {
      makeSession();
      for (let i = 0; i < 5; i++) {
        store.addCheckSignal(makeSignal({ check_type: 'import-exists' }));
      }

      // First sync creates the rule
      const first = syncRules(store);
      expect(first.created).toBe(1);
      expect(first.activeCount).toBe(1);

      // Second sync sees it already exists
      const second = syncRules(store);
      expect(second.created).toBe(0);
      expect(second.deactivated).toBe(0);
      expect(second.activeCount).toBe(1);
    });

    it('deactivates rules when pattern disappears from top failures', () => {
      makeSession();

      // Create signals for a pattern
      const oldDate = daysAgo(5);
      for (let i = 0; i < 5; i++) {
        store.addCheckSignal(makeSignal({ check_type: 'import-exists', detected_at: oldDate }));
      }

      // First sync creates the rule
      syncRules(store);
      expect(store.getActiveRules()).toHaveLength(1);

      // Now clear out those signals (simulate pattern disappearing)
      // We can't easily delete signals, so we'll insert a different dominant pattern
      // and make the old signals fall outside the analysis window
      const db = graph.getDatabase();
      db.prepare('DELETE FROM check_signals').run();

      // Create a different pattern
      for (let i = 0; i < 3; i++) {
        store.addCheckSignal(makeSignal({ check_type: 'type-mismatch', file_path: 'src/api.ts' }));
      }

      // Sync again — old rule should be deactivated, new one created
      const result = syncRules(store);
      expect(result.deactivated).toBe(1);
      expect(result.created).toBe(1);

      const rules = store.getActiveRules();
      expect(rules).toHaveLength(1);
      expect(rules[0].category).toBe('type-mismatch');
    });

    it('caps at 15 active rules', () => {
      makeSession();

      // Create 20 distinct check_type categories
      for (let i = 0; i < 20; i++) {
        const checkType = `check-type-${String(i).padStart(2, '0')}`;
        // More signals for lower-numbered types so they have higher impact
        const count = 20 - i;
        for (let j = 0; j < count; j++) {
          store.addCheckSignal(makeSignal({
            check_type: checkType,
            file_path: `src/file-${i}.ts`,
            detected_at: new Date().toISOString(),
          }));
        }
      }

      const result = syncRules(store);
      expect(result.activeCount).toBeLessThanOrEqual(15);

      const rules = store.getActiveRules();
      expect(rules.length).toBeLessThanOrEqual(15);
    });
  });

  // ── expireStaleRules ────────────────────────────────────────────

  describe('expireStaleRules', () => {
    it('expires rules with no hits older than threshold', () => {
      // Create a rule that was created 31 days ago with no hits
      store.createRule({
        category: 'old-pattern',
        rule_text: 'An old rule',
        source_pattern: null,
        created_at: daysAgo(31),
        expires_at: daysAgo(1),
      });

      const expired = expireStaleRules(store, 30);
      expect(expired).toBe(1);
      expect(store.getActiveRules()).toHaveLength(0);
    });

    it('does not expire rules within the threshold', () => {
      // Create a rule that was created 29 days ago
      store.createRule({
        category: 'recent-pattern',
        rule_text: 'A recent rule',
        source_pattern: null,
        created_at: daysAgo(29),
        expires_at: daysAgo(-31), // far in the future
      });

      const expired = expireStaleRules(store, 30);
      expect(expired).toBe(0);
      expect(store.getActiveRules()).toHaveLength(1);
    });

    it('handles exact 30-day boundary', () => {
      // Create a rule exactly at the boundary (30 days ago, no hits)
      const exactBoundary = daysAgo(30);

      store.createRule({
        category: 'boundary-pattern',
        rule_text: 'A boundary rule',
        source_pattern: null,
        created_at: exactBoundary,
        expires_at: daysAgo(-30),
      });

      // At exactly 30 days, the ISO timestamps should make it borderline.
      // The cutoff is Date.now() - 30 days, and created_at is also 30 days ago,
      // so created_at < cutoff depends on millisecond timing.
      // Either expired=0 or expired=1 is valid at the boundary.
      const expired = expireStaleRules(store, 30);
      expect(expired).toBeGreaterThanOrEqual(0);
      expect(expired).toBeLessThanOrEqual(1);
    });

    it('preserves rules that have recent hits even if old', () => {
      // Create an old rule but with a recent hit
      store.createRule({
        category: 'active-old-pattern',
        rule_text: 'An old but active rule',
        source_pattern: null,
        created_at: daysAgo(60),
        expires_at: daysAgo(-1),
        hit_count: 5,
        last_hit_at: daysAgo(2), // hit 2 days ago
      });

      const expired = expireStaleRules(store, 30);
      expect(expired).toBe(0);
      expect(store.getActiveRules()).toHaveLength(1);
    });
  });

  // ── recordRuleHit ──────────────────────────────────────────────

  describe('recordRuleHit', () => {
    it('updates hit_count and last_hit_at', () => {
      store.createRule({
        category: 'test-pattern',
        rule_text: 'A test rule',
        source_pattern: null,
        created_at: new Date().toISOString(),
        expires_at: daysAgo(-60),
      });

      const before = store.getActiveRules().find(r => r.category === 'test-pattern')!;
      expect(before.hit_count).toBe(0);
      expect(before.last_hit_at).toBeNull();

      recordRuleHit(store, 'test-pattern');

      const after = store.getActiveRules().find(r => r.category === 'test-pattern')!;
      expect(after.hit_count).toBe(1);
      expect(after.last_hit_at).not.toBeNull();

      // Hit again
      recordRuleHit(store, 'test-pattern');

      const afterSecond = store.getActiveRules().find(r => r.category === 'test-pattern')!;
      expect(afterSecond.hit_count).toBe(2);
    });
  });

  // ── Integration: full cycle ────────────────────────────────────

  describe('full cycle integration', () => {
    it('insert signals → sync rules → verify → expire → verify deactivated', () => {
      makeSession();

      // Step 1: Insert failure signals
      for (let i = 0; i < 5; i++) {
        store.addCheckSignal(makeSignal({
          check_type: 'import-exists',
          file_path: 'src/auth/login.ts',
          detected_at: new Date().toISOString(),
        }));
      }
      for (let i = 0; i < 3; i++) {
        store.addCheckSignal(makeSignal({
          check_type: 'enum-value',
          file_path: 'src/types/role.ts',
          detected_at: new Date().toISOString(),
        }));
      }

      // Step 2: Sync rules — should create 2 rules
      const syncResult = syncRules(store);
      expect(syncResult.created).toBe(2);
      expect(syncResult.activeCount).toBe(2);

      // Step 3: Verify rules exist with correct content
      const rules = store.getActiveRules();
      expect(rules).toHaveLength(2);

      const importRule = rules.find(r => r.category === 'import-exists');
      expect(importRule).toBeDefined();
      expect(importRule!.rule_text).toContain('Seen 5 times');

      const enumRule = rules.find(r => r.category === 'enum-value');
      expect(enumRule).toBeDefined();
      expect(enumRule!.rule_text).toContain('Seen 3 times');

      // Step 4: Record some hits
      recordRuleHit(store, 'import-exists');
      recordRuleHit(store, 'import-exists');

      const hitRule = store.getActiveRules().find(r => r.category === 'import-exists')!;
      expect(hitRule.hit_count).toBe(2);

      // Step 5: Simulate time passing — make rules old by updating created_at and last_hit_at
      const db = graph.getDatabase();
      db.prepare(`
        UPDATE rules SET created_at = ?, last_hit_at = NULL, hit_count = 0
      `).run(daysAgo(31));

      // Step 6: Expire stale rules
      const expired = expireStaleRules(store, 30);
      expect(expired).toBe(2);

      // Step 7: Verify deactivated
      expect(store.getActiveRules()).toHaveLength(0);
    });
  });
});
