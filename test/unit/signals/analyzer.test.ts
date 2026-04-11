import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Graph } from '../../../src/core/graph.js';
import { SignalStore } from '../../../src/signals/store.js';
import type { SessionInput, CheckSignalInput } from '../../../src/signals/store.js';
import {
  computeScorecard,
  detectPatterns,
  getQualityTrend,
  getImprovementDelta,
} from '../../../src/signals/analyzer.js';

// ── Helpers ──────────────────────────────────────────────────────────

function makeSession(overrides: Partial<SessionInput> = {}): SessionInput {
  return {
    id: 'sess-001',
    project_path: '/tmp/project',
    started_at: '2026-03-29T10:00:00.000Z',
    ended_at: '2026-03-29T10:30:00.000Z',
    model: 'claude-opus-4-6',
    pr_number: null,
    ci_passed: 1,
    quality_score: null,
    ...overrides,
  };
}

function makeSignal(overrides: Partial<CheckSignalInput> = {}): CheckSignalInput {
  return {
    session_id: 'sess-001',
    file_path: 'src/lib/auth.ts',
    check_type: 'import-exists',
    severity: 'error',
    message: 'Import not found: validateToken',
    detected_at: '2026-03-29T10:05:00.000Z',
    ...overrides,
  };
}

// ── Test suite ───────────────────────────────────────────────────────

describe('Analyzer', () => {
  let graph: Graph;
  let store: SignalStore;

  beforeEach(() => {
    graph = new Graph(':memory:');
    store = new SignalStore(graph.getDatabase());
  });

  afterEach(() => {
    graph.close();
  });

  // ── computeScorecard ────────────────────────────────────────────

  describe('computeScorecard', () => {
    it('returns null for nonexistent session', () => {
      expect(computeScorecard(store, 'nonexistent')).toBeNull();
    });

    it('computes scorecard with mixed pass/fail signals', () => {
      store.createSession(makeSession());
      store.addCheckSignal(makeSignal({ check_type: 'import-exists', severity: 'error' }));
      store.addCheckSignal(makeSignal({ check_type: 'type-check', severity: 'warning' }));
      store.addCheckSignal(makeSignal({ check_type: 'import-exists', severity: 'error', self_corrected: 1 }));

      const card = computeScorecard(store, 'sess-001');
      expect(card).not.toBeNull();
      expect(card!.totalFailures).toBe(3);
      expect(card!.totalSelfCorrected).toBe(1);
      expect(card!.selfCorrectionRate).toBeCloseTo(1 / 3, 4);
      expect(card!.failureRate).toBeCloseTo(3 / 20, 4);
      expect(card!.qualityScore).toBeGreaterThan(0);
      expect(card!.qualityScore).toBeLessThanOrEqual(1);
      expect(card!.ciPassed).toBe(true);
      expect(card!.failuresByCategory).toEqual({
        'import-exists': 2,
        'type-check': 1,
      });
    });

    it('handles null CI — weights redistribute, comparable score', () => {
      store.createSession(makeSession({ ci_passed: null }));
      store.addCheckSignal(makeSignal({ severity: 'error' }));
      store.addCheckSignal(makeSignal({ severity: 'warning', self_corrected: 1 }));

      const card = computeScorecard(store, 'sess-001');
      expect(card).not.toBeNull();
      expect(card!.ciPassed).toBeNull();
      expect(card!.qualityScore).toBeGreaterThan(0);
      expect(card!.qualityScore).toBeLessThanOrEqual(1);
    });

    it('zero check signals → selfCorrectionRate = 1.0, high quality', () => {
      store.createSession(makeSession());
      // No signals added

      const card = computeScorecard(store, 'sess-001');
      expect(card).not.toBeNull();
      expect(card!.totalFailures).toBe(0);
      expect(card!.selfCorrectionRate).toBe(1.0);
      // No failures + full self-correction + CI passed = high quality
      // (1 - 0) * 0.5 + 1.0 * 0.3 + 1.0 * 0.2 = 1.0
      expect(card!.qualityScore).toBe(1.0);
    });

    it('all signals self-corrected → high quality score', () => {
      store.createSession(makeSession());
      store.addCheckSignal(makeSignal({ self_corrected: 1 }));
      store.addCheckSignal(makeSignal({ self_corrected: 1, file_path: 'src/other.ts' }));

      const card = computeScorecard(store, 'sess-001');
      expect(card).not.toBeNull();
      expect(card!.selfCorrectionRate).toBe(1.0);
      // failureRate = 2/20 = 0.1, so (1-0.1)*0.5 + 1.0*0.3 + 1.0*0.2 = 0.95
      expect(card!.qualityScore).toBeCloseTo(0.95, 4);
    });

    it('persists quality_score back to session', () => {
      store.createSession(makeSession());
      computeScorecard(store, 'sess-001');

      const session = store.getSession('sess-001');
      expect(session!.quality_score).not.toBeNull();
      expect(session!.quality_score).toBeGreaterThan(0);
    });
  });

  // ── detectPatterns ──────────────────────────────────────────────

  describe('detectPatterns', () => {
    it('finds top failures across multiple sessions', () => {
      // Create 5 sessions with various signals
      for (let i = 1; i <= 5; i++) {
        const sid = `sess-${String(i).padStart(3, '0')}`;
        store.createSession(makeSession({ id: sid, started_at: `2026-03-${20 + i}T10:00:00.000Z` }));

        // import-exists errors in every session (5 total)
        store.addCheckSignal(makeSignal({
          session_id: sid,
          check_type: 'import-exists',
          severity: 'error',
          detected_at: `2026-03-${20 + i}T10:05:00.000Z`,
        }));
      }

      // type-check warnings in 2 sessions
      store.addCheckSignal(makeSignal({
        session_id: 'sess-001',
        check_type: 'type-check',
        severity: 'warning',
        file_path: 'src/foo.ts',
        detected_at: '2026-03-21T10:06:00.000Z',
      }));
      store.addCheckSignal(makeSignal({
        session_id: 'sess-002',
        check_type: 'type-check',
        severity: 'warning',
        file_path: 'src/bar.ts',
        detected_at: '2026-03-22T10:06:00.000Z',
      }));

      const patterns = detectPatterns(store, { days: 30 });
      expect(patterns.length).toBe(2);

      // import-exists should rank first: 5 * 2 = 10 impact
      expect(patterns[0].category).toBe('import-exists');
      expect(patterns[0].count).toBe(5);
      expect(patterns[0].averageSeverity).toBe(2); // all errors
      expect(patterns[0].impactScore).toBe(10);

      // type-check: 2 * 1 = 2 impact
      expect(patterns[1].category).toBe('type-check');
      expect(patterns[1].count).toBe(2);
      expect(patterns[1].averageSeverity).toBe(1); // all warnings
      expect(patterns[1].impactScore).toBe(2);
      expect(patterns[1].affectedFiles).toEqual(['src/bar.ts', 'src/foo.ts']);
    });

    it('respects limit option', () => {
      store.createSession(makeSession());
      store.addCheckSignal(makeSignal({ check_type: 'a-check' }));
      store.addCheckSignal(makeSignal({ check_type: 'b-check' }));
      store.addCheckSignal(makeSignal({ check_type: 'c-check' }));

      const patterns = detectPatterns(store, { limit: 2 });
      expect(patterns.length).toBe(2);
    });

    it('stable ordering on ties — by count DESC then alphabetical', () => {
      store.createSession(makeSession());
      // Same severity and count for all three
      store.addCheckSignal(makeSignal({ check_type: 'z-check', severity: 'error' }));
      store.addCheckSignal(makeSignal({ check_type: 'a-check', severity: 'error' }));
      store.addCheckSignal(makeSignal({ check_type: 'm-check', severity: 'error' }));

      const patterns = detectPatterns(store);
      // All have same impactScore (1 * 2 = 2), same count (1), so alphabetical
      expect(patterns[0].category).toBe('a-check');
      expect(patterns[1].category).toBe('m-check');
      expect(patterns[2].category).toBe('z-check');
    });

    it('returns empty array when no signals exist', () => {
      const patterns = detectPatterns(store);
      expect(patterns).toEqual([]);
    });
  });

  // ── getQualityTrend ─────────────────────────────────────────────

  describe('getQualityTrend', () => {
    it('returns ordered data points for sessions with quality scores', () => {
      for (let i = 1; i <= 3; i++) {
        store.createSession(makeSession({
          id: `sess-${String(i).padStart(3, '0')}`,
          started_at: `2026-03-${20 + i}T10:00:00.000Z`,
          quality_score: 0.5 + i * 0.1,
        }));
      }

      const trend = getQualityTrend(store, { days: 30 });
      expect(trend.length).toBe(3);
      // Should be ordered chronologically (ascending)
      expect(trend[0].sessionId).toBe('sess-001');
      expect(trend[0].qualityScore).toBe(0.6);
      expect(trend[0].date).toBe('2026-03-21');
      expect(trend[2].sessionId).toBe('sess-003');
      expect(trend[2].qualityScore).toBe(0.8);
    });

    it('excludes sessions without quality_score', () => {
      store.createSession(makeSession({ id: 'scored', quality_score: 0.9 }));
      store.createSession(makeSession({ id: 'unscored', quality_score: null }));

      const trend = getQualityTrend(store, { days: 30 });
      expect(trend.length).toBe(1);
      expect(trend[0].sessionId).toBe('scored');
    });

    it('returns empty array when no sessions exist', () => {
      const trend = getQualityTrend(store);
      expect(trend).toEqual([]);
    });
  });

  // ── getImprovementDelta ─────────────────────────────────────────

  describe('getImprovementDelta', () => {
    it('returns insufficient_data with fewer than 5 sessions', () => {
      for (let i = 1; i <= 4; i++) {
        store.createSession(makeSession({
          id: `sess-${i}`,
          started_at: `2026-03-${20 + i}T10:00:00.000Z`,
          quality_score: 0.7,
        }));
      }

      const delta = getImprovementDelta(store);
      expect(delta.trend).toBe('insufficient_data');
      expect(delta.deltaPercent).toBe(0);
    });

    it('detects improving trend', () => {
      // Older sessions: low quality
      for (let i = 1; i <= 5; i++) {
        store.createSession(makeSession({
          id: `sess-${String(i).padStart(3, '0')}`,
          started_at: `2026-03-${10 + i}T10:00:00.000Z`,
          quality_score: 0.5,
        }));
      }
      // Newer sessions: high quality
      for (let i = 6; i <= 10; i++) {
        store.createSession(makeSession({
          id: `sess-${String(i).padStart(3, '0')}`,
          started_at: `2026-03-${10 + i}T10:00:00.000Z`,
          quality_score: 0.9,
        }));
      }

      const delta = getImprovementDelta(store);
      expect(delta.trend).toBe('improving');
      expect(delta.recentAverage).toBeCloseTo(0.9, 2);
      expect(delta.previousAverage).toBeCloseTo(0.5, 2);
      expect(delta.deltaPercent).toBeGreaterThan(5);
    });

    it('detects declining trend', () => {
      // Older sessions: high quality
      for (let i = 1; i <= 5; i++) {
        store.createSession(makeSession({
          id: `sess-${String(i).padStart(3, '0')}`,
          started_at: `2026-03-${10 + i}T10:00:00.000Z`,
          quality_score: 0.9,
        }));
      }
      // Newer sessions: low quality
      for (let i = 6; i <= 10; i++) {
        store.createSession(makeSession({
          id: `sess-${String(i).padStart(3, '0')}`,
          started_at: `2026-03-${10 + i}T10:00:00.000Z`,
          quality_score: 0.4,
        }));
      }

      const delta = getImprovementDelta(store);
      expect(delta.trend).toBe('declining');
      expect(delta.deltaPercent).toBeLessThan(-5);
    });

    it('detects stable trend when scores are close', () => {
      for (let i = 1; i <= 10; i++) {
        store.createSession(makeSession({
          id: `sess-${String(i).padStart(3, '0')}`,
          started_at: `2026-03-${10 + i}T10:00:00.000Z`,
          quality_score: 0.75 + (i % 2 === 0 ? 0.01 : -0.01),
        }));
      }

      const delta = getImprovementDelta(store);
      expect(delta.trend).toBe('stable');
    });
  });

  // ── Integration ─────────────────────────────────────────────────

  describe('integration', () => {
    it('insert signals across multiple sessions, verify patterns emerge', () => {
      // Set up 3 sessions with different failure profiles
      const sessions = [
        { id: 'int-001', started_at: '2026-03-25T10:00:00.000Z' },
        { id: 'int-002', started_at: '2026-03-26T10:00:00.000Z' },
        { id: 'int-003', started_at: '2026-03-27T10:00:00.000Z' },
      ];

      for (const s of sessions) {
        store.createSession(makeSession({ id: s.id, started_at: s.started_at, ci_passed: null, quality_score: null }));
      }

      // import-exists: 6 errors across all sessions, 2 self-corrected
      for (const s of sessions) {
        store.addCheckSignal(makeSignal({
          session_id: s.id,
          check_type: 'import-exists',
          severity: 'error',
          file_path: 'src/auth.ts',
          message: 'Import not found: validateToken',
          detected_at: `${s.started_at.slice(0, 10)}T10:01:00.000Z`,
        }));
        store.addCheckSignal(makeSignal({
          session_id: s.id,
          check_type: 'import-exists',
          severity: 'error',
          file_path: 'src/utils.ts',
          message: 'Import not found: formatDate',
          detected_at: `${s.started_at.slice(0, 10)}T10:02:00.000Z`,
          self_corrected: s.id === 'int-003' ? 1 : 0,
        }));
      }

      // enum-value: 3 warnings in 2 sessions
      store.addCheckSignal(makeSignal({
        session_id: 'int-001',
        check_type: 'enum-value',
        severity: 'warning',
        file_path: 'src/types.ts',
        message: 'Invalid enum value: Status.active',
        detected_at: '2026-03-25T10:03:00.000Z',
      }));
      store.addCheckSignal(makeSignal({
        session_id: 'int-002',
        check_type: 'enum-value',
        severity: 'warning',
        file_path: 'src/types.ts',
        message: 'Invalid enum value: Status.pending',
        detected_at: '2026-03-26T10:03:00.000Z',
      }));
      store.addCheckSignal(makeSignal({
        session_id: 'int-002',
        check_type: 'enum-value',
        severity: 'warning',
        file_path: 'src/models.ts',
        message: 'Invalid enum value: Role.admin',
        detected_at: '2026-03-26T10:04:00.000Z',
      }));

      // Compute scorecards for each session
      for (const s of sessions) {
        const card = computeScorecard(store, s.id);
        expect(card).not.toBeNull();
        expect(card!.qualityScore).toBeGreaterThan(0);
        expect(card!.qualityScore).toBeLessThanOrEqual(1);
      }

      // Verify int-003 has better self-correction
      const card3 = computeScorecard(store, 'int-003');
      expect(card3!.totalSelfCorrected).toBe(1);
      expect(card3!.selfCorrectionRate).toBe(0.5);

      // Detect patterns
      const patterns = detectPatterns(store, { days: 30 });
      expect(patterns.length).toBe(2);
      // import-exists: 6 * 2 = 12 impact
      expect(patterns[0].category).toBe('import-exists');
      expect(patterns[0].count).toBe(6);
      expect(patterns[0].impactScore).toBe(12);
      expect(patterns[0].affectedFiles).toEqual(['src/auth.ts', 'src/utils.ts']);
      // enum-value: 3 * 1 = 3 impact
      expect(patterns[1].category).toBe('enum-value');
      expect(patterns[1].count).toBe(3);
      expect(patterns[1].impactScore).toBe(3);

      // Quality trend should have 3 data points (scorecards persisted quality_score)
      const trend = getQualityTrend(store, { days: 30 });
      expect(trend.length).toBe(3);
      expect(trend[0].date).toBe('2026-03-25');
      expect(trend[2].date).toBe('2026-03-27');
    });
  });
});
