import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { SignalStore } from '../../../src/signals/store.js';
import type { SessionInput, CheckSignalInput, RuleInput } from '../../../src/signals/store.js';

// ── Helpers ──────────────────────────────────────────────────────────

function makeSession(overrides: Partial<SessionInput> = {}): SessionInput {
  return {
    id: 'sess-001',
    project_path: '/tmp/my-project',
    started_at: '2026-03-29T10:00:00.000Z',
    ended_at: '2026-03-29T10:30:00.000Z',
    model: 'claude-opus-4-6',
    pr_number: 42,
    ci_passed: 1,
    quality_score: 0.85,
    ...overrides,
  };
}

function makeCheckSignal(overrides: Partial<CheckSignalInput> = {}): CheckSignalInput {
  return {
    session_id: 'sess-001',
    file_path: 'src/lib/auth.ts',
    check_type: 'import-exists',
    severity: 'error',
    message: 'Import not found: validateToken',
    suggestion: 'Did you mean verifyToken?',
    detected_at: '2026-03-29T10:05:00.000Z',
    ...overrides,
  };
}

function makeRule(overrides: Partial<RuleInput> = {}): RuleInput {
  return {
    category: 'import-pattern',
    rule_text: 'Always use .js extension in import paths',
    source_pattern: 'import-exists',
    created_at: '2026-03-29T10:00:00.000Z',
    expires_at: '2026-06-29T10:00:00.000Z',
    ...overrides,
  };
}

// ── Tests ────────────────────────────────────────────────────────────

describe('SignalStore', () => {
  let db: Database.Database;
  let store: SignalStore;

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    store = new SignalStore(db);
  });

  afterEach(() => {
    db.close();
  });

  // ── Sessions ──────────────────────────────────────────────────

  describe('sessions', () => {
    it('creates and retrieves a session', () => {
      store.createSession(makeSession());
      const session = store.getSession('sess-001');

      expect(session).toBeDefined();
      expect(session!.id).toBe('sess-001');
      expect(session!.project_path).toBe('/tmp/my-project');
      expect(session!.model).toBe('claude-opus-4-6');
      expect(session!.pr_number).toBe(42);
      expect(session!.ci_passed).toBe(1);
      expect(session!.quality_score).toBe(0.85);
    });

    it('creates a session with nullable fields', () => {
      store.createSession(makeSession({
        id: 'sess-minimal',
        project_path: null,
        ended_at: null,
        model: null,
        pr_number: null,
        ci_passed: null,
        quality_score: null,
      }));

      const session = store.getSession('sess-minimal');
      expect(session).toBeDefined();
      expect(session!.project_path).toBeNull();
      expect(session!.pr_number).toBeNull();
      expect(session!.ci_passed).toBeNull();
      expect(session!.quality_score).toBeNull();
      expect(session!.total_input_tokens).toBe(0);
      expect(session!.ci_fix_cycles).toBe(0);
    });

    it('updates session fields partially', () => {
      store.createSession(makeSession());
      store.updateSession('sess-001', { ended_at: '2026-03-29T11:00:00.000Z', quality_score: 0.92 });

      const session = store.getSession('sess-001');
      expect(session!.ended_at).toBe('2026-03-29T11:00:00.000Z');
      expect(session!.quality_score).toBe(0.92);
      // Unchanged fields preserved
      expect(session!.model).toBe('claude-opus-4-6');
    });

    it('returns undefined for non-existent session', () => {
      expect(store.getSession('nope')).toBeUndefined();
    });

    it('returns recent sessions ordered by started_at DESC', () => {
      store.createSession(makeSession({ id: 'sess-a', started_at: '2026-03-28T10:00:00.000Z' }));
      store.createSession(makeSession({ id: 'sess-b', started_at: '2026-03-29T10:00:00.000Z' }));
      store.createSession(makeSession({ id: 'sess-c', started_at: '2026-03-27T10:00:00.000Z' }));

      const recent = store.getRecentSessions(2);
      expect(recent).toHaveLength(2);
      expect(recent[0]!.id).toBe('sess-b');
      expect(recent[1]!.id).toBe('sess-a');
    });
  });

  // ── Check signals ─────────────────────────────────────────────

  describe('check signals', () => {
    it('adds and queries check signals by session', () => {
      store.addCheckSignal(makeCheckSignal());
      store.addCheckSignal(makeCheckSignal({ file_path: 'src/lib/db.ts', check_type: 'fn-exists' }));

      const signals = store.getCheckSignals({ session_id: 'sess-001' });
      expect(signals).toHaveLength(2);
    });

    it('queries by check_type', () => {
      store.addCheckSignal(makeCheckSignal({ check_type: 'import-exists' }));
      store.addCheckSignal(makeCheckSignal({ check_type: 'fn-exists' }));

      const signals = store.getCheckSignals({ check_type: 'fn-exists' });
      expect(signals).toHaveLength(1);
      expect(signals[0]!.check_type).toBe('fn-exists');
    });

    it('queries by file_path', () => {
      store.addCheckSignal(makeCheckSignal({ file_path: 'src/a.ts' }));
      store.addCheckSignal(makeCheckSignal({ file_path: 'src/b.ts' }));

      const signals = store.getCheckSignals({ file_path: 'src/a.ts' });
      expect(signals).toHaveLength(1);
    });

    it('queries by severity', () => {
      store.addCheckSignal(makeCheckSignal({ severity: 'error' }));
      store.addCheckSignal(makeCheckSignal({ severity: 'warning' }));

      const signals = store.getCheckSignals({ severity: 'warning' });
      expect(signals).toHaveLength(1);
    });

    it('returns all signals when no filters given', () => {
      store.addCheckSignal(makeCheckSignal());
      store.addCheckSignal(makeCheckSignal({ file_path: 'src/other.ts' }));

      const signals = store.getCheckSignals();
      expect(signals).toHaveLength(2);
    });

    it('allows check signals without a session (lazy session creation)', () => {
      store.addCheckSignal(makeCheckSignal({ session_id: null }));
      const signals = store.getCheckSignals();
      expect(signals).toHaveLength(1);
      expect(signals[0]!.session_id).toBeNull();
    });
  });

  // ── markSelfCorrected ─────────────────────────────────────────

  describe('markSelfCorrected', () => {
    it('marks correct signals and leaves others untouched', () => {
      // Two signals for same session+file
      store.addCheckSignal(makeCheckSignal({ session_id: 'sess-001', file_path: 'src/a.ts' }));
      store.addCheckSignal(makeCheckSignal({ session_id: 'sess-001', file_path: 'src/a.ts', check_type: 'fn-exists' }));
      // One signal for different file
      store.addCheckSignal(makeCheckSignal({ session_id: 'sess-001', file_path: 'src/b.ts' }));
      // One signal for different session
      store.addCheckSignal(makeCheckSignal({ session_id: 'sess-002', file_path: 'src/a.ts' }));

      const changed = store.markSelfCorrected('sess-001', 'src/a.ts');
      expect(changed).toBe(2);

      // Verify the correct ones were marked
      const aSignals = store.getCheckSignals({ session_id: 'sess-001', file_path: 'src/a.ts' });
      expect(aSignals.every(s => s.self_corrected === 1)).toBe(true);

      // Others untouched
      const bSignals = store.getCheckSignals({ session_id: 'sess-001', file_path: 'src/b.ts' });
      expect(bSignals[0]!.self_corrected).toBe(0);

      const otherSession = store.getCheckSignals({ session_id: 'sess-002' });
      expect(otherSession[0]!.self_corrected).toBe(0);
    });

    it('does not double-mark already self-corrected signals', () => {
      store.addCheckSignal(makeCheckSignal({ session_id: 'sess-001', file_path: 'src/a.ts' }));

      store.markSelfCorrected('sess-001', 'src/a.ts');
      const secondRun = store.markSelfCorrected('sess-001', 'src/a.ts');
      expect(secondRun).toBe(0);
    });
  });

  // ── Rules ─────────────────────────────────────────────────────

  describe('rules', () => {
    it('creates and queries active rules', () => {
      store.createRule(makeRule());
      store.createRule(makeRule({ category: 'naming', rule_text: 'Use camelCase for functions' }));

      const active = store.getActiveRules();
      expect(active).toHaveLength(2);
      expect(active[0]!.category).toBe('import-pattern');
      expect(active[1]!.category).toBe('naming');
    });

    it('does not return inactive rules', () => {
      store.createRule(makeRule({ active: 0 }));

      const active = store.getActiveRules();
      expect(active).toHaveLength(0);
    });

    it('records a rule hit and updates last_hit_at', () => {
      store.createRule(makeRule({ category: 'import-pattern' }));

      const changed = store.recordRuleHit('import-pattern');
      expect(changed).toBe(1);

      const rules = store.getActiveRules();
      expect(rules[0]!.hit_count).toBe(1);
      expect(rules[0]!.last_hit_at).toBeTruthy();
    });

    it('does not record hit for inactive rules', () => {
      store.createRule(makeRule({ category: 'old-rule', active: 0 }));

      const changed = store.recordRuleHit('old-rule');
      expect(changed).toBe(0);
    });
  });

  // ── expireStaleRules ──────────────────────────────────────────

  describe('expireStaleRules', () => {
    it('expires rules with old last_hit_at', () => {
      const oldDate = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
      store.createRule(makeRule({ category: 'stale', last_hit_at: oldDate }));

      const expired = store.expireStaleRules(30);
      expect(expired).toBe(1);
      expect(store.getActiveRules()).toHaveLength(0);
    });

    it('expires rules with no hits and old created_at', () => {
      const oldDate = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
      store.createRule(makeRule({ category: 'never-hit', created_at: oldDate }));

      const expired = store.expireStaleRules(30);
      expect(expired).toBe(1);
    });

    it('keeps recently hit rules', () => {
      const recentDate = new Date().toISOString();
      store.createRule(makeRule({ category: 'active', last_hit_at: recentDate }));

      const expired = store.expireStaleRules(30);
      expect(expired).toBe(0);
      expect(store.getActiveRules()).toHaveLength(1);
    });

    it('keeps recently created rules with no hits', () => {
      store.createRule(makeRule({ category: 'new-rule', created_at: new Date().toISOString() }));

      const expired = store.expireStaleRules(30);
      expect(expired).toBe(0);
      expect(store.getActiveRules()).toHaveLength(1);
    });
  });

  // ── pruneOldSignals ───────────────────────────────────────────

  describe('pruneOldSignals', () => {
    it('deletes old signals and sessions but keeps recent ones', () => {
      const oldDate = new Date(Date.now() - 91 * 24 * 60 * 60 * 1000).toISOString();
      const recentDate = new Date().toISOString();

      store.createSession(makeSession({ id: 'old-sess', started_at: oldDate }));
      store.createSession(makeSession({ id: 'new-sess', started_at: recentDate }));

      store.addCheckSignal(makeCheckSignal({ session_id: 'old-sess', detected_at: oldDate }));
      store.addCheckSignal(makeCheckSignal({ session_id: 'new-sess', detected_at: recentDate }));

      const result = store.pruneOldSignals(90);
      expect(result.sessions).toBe(1);
      expect(result.checkSignals).toBe(1);

      expect(store.getSession('old-sess')).toBeUndefined();
      expect(store.getSession('new-sess')).toBeDefined();

      const signals = store.getCheckSignals();
      expect(signals).toHaveLength(1);
      expect(signals[0]!.session_id).toBe('new-sess');
    });
  });

  // ── getSignalCounts ───────────────────────────────────────────

  describe('getSignalCounts', () => {
    it('returns correct counts', () => {
      store.createSession(makeSession({ id: 'sess-1' }));
      store.createSession(makeSession({ id: 'sess-2' }));
      store.addCheckSignal(makeCheckSignal({ session_id: 'sess-1' }));
      store.addCheckSignal(makeCheckSignal({ session_id: 'sess-1', file_path: 'src/b.ts' }));
      store.addCheckSignal(makeCheckSignal({ session_id: 'sess-2' }));
      store.createRule(makeRule());

      const counts = store.getSignalCounts();
      expect(counts.sessions).toBe(2);
      expect(counts.checkSignals).toBe(3);
      expect(counts.rules).toBe(1);
    });

    it('returns zeros when empty', () => {
      const counts = store.getSignalCounts();
      expect(counts.sessions).toBe(0);
      expect(counts.checkSignals).toBe(0);
      expect(counts.rules).toBe(0);
    });
  });
});
