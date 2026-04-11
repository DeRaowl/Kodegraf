import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Graph } from '../../../src/core/graph.js';

describe('Graph — hallucination operations', () => {
  let graph: Graph;

  beforeEach(() => {
    graph = new Graph(':memory:');
  });

  afterEach(() => {
    graph.close();
  });

  // ── addHallucination + getAllHallucinations ──────────────────────

  it('inserts a hallucination and retrieves it via getAllHallucinations', () => {
    graph.addHallucination({
      hallucinatedValue: 'authenticate(req,res)',
      correctValue: 'requireAuth(request)',
      source: 'manual',
    });

    const rows = graph.getAllHallucinations();
    expect(rows).toHaveLength(1);
    expect(rows[0].hallucinated_value).toBe('authenticate(req,res)');
    expect(rows[0].correct_value).toBe('requireAuth(request)');
    expect(rows[0].source).toBe('manual');
    expect(rows[0].detected_at).toBeTruthy();
  });

  it('stores optional fields correctly', () => {
    graph.addHallucination({
      hallucinatedValue: 'UserRole.USER',
      correctValue: 'UserRole.MEMBER',
      provider: 'anthropic',
      model: 'claude-3-opus',
      source: 'check',
    });

    const rows = graph.getAllHallucinations();
    expect(rows).toHaveLength(1);
    expect(rows[0].node_id).toBeNull();
    expect(rows[0].provider).toBe('anthropic');
    expect(rows[0].model).toBe('claude-3-opus');
    expect(rows[0].source).toBe('check');
  });

  it('defaults source to validate when not specified', () => {
    graph.addHallucination({
      hallucinatedValue: 'foo',
      correctValue: 'bar',
    });

    const rows = graph.getAllHallucinations();
    expect(rows[0].source).toBe('validate');
  });

  // ── getTopHallucinations ────────────────────────────────────────

  it('ranks hallucinations by frequency descending', () => {
    // Insert "foo" 5 times
    for (let i = 0; i < 5; i++) {
      graph.addHallucination({
        hallucinatedValue: 'foo',
        correctValue: 'bar',
        source: 'manual',
      });
    }
    // Insert "baz" 2 times
    for (let i = 0; i < 2; i++) {
      graph.addHallucination({
        hallucinatedValue: 'baz',
        correctValue: 'qux',
        source: 'check',
      });
    }
    // Insert "one" 1 time
    graph.addHallucination({
      hallucinatedValue: 'one',
      correctValue: 'two',
      source: 'manual',
    });

    const top = graph.getTopHallucinations();
    expect(top).toHaveLength(3);
    expect(top[0].hallucinatedValue).toBe('foo');
    expect(top[0].count).toBe(5);
    expect(top[1].hallucinatedValue).toBe('baz');
    expect(top[1].count).toBe(2);
    expect(top[2].hallucinatedValue).toBe('one');
    expect(top[2].count).toBe(1);
  });

  it('respects the limit parameter', () => {
    for (let i = 0; i < 5; i++) {
      graph.addHallucination({
        hallucinatedValue: `val-${i}`,
        correctValue: `correct-${i}`,
      });
    }

    const top = graph.getTopHallucinations(2);
    expect(top).toHaveLength(2);
  });

  // ── expireHallucinations ────────────────────────────────────────

  it('removes old entries and keeps new ones', () => {
    // Insert an old hallucination by directly using the database
    const db = graph.getDatabase();
    const oldDate = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString(); // 60 days ago
    db.prepare(`
      INSERT INTO hallucinations (node_id, hallucinated_value, correct_value, provider, model, detected_at, source)
      VALUES (NULL, 'old_value', 'old_correct', NULL, NULL, ?, 'manual')
    `).run(oldDate);

    // Insert a recent hallucination
    graph.addHallucination({
      hallucinatedValue: 'new_value',
      correctValue: 'new_correct',
      source: 'manual',
    });

    expect(graph.getHallucinationCount()).toBe(2);

    graph.expireHallucinations(30);

    expect(graph.getHallucinationCount()).toBe(1);
    const rows = graph.getAllHallucinations();
    expect(rows[0].hallucinated_value).toBe('new_value');
  });

  it('keeps entries exactly at the boundary', () => {
    // Insert entry from 29 days ago (should survive 30-day expiry)
    const db = graph.getDatabase();
    const recentDate = new Date(Date.now() - 29 * 24 * 60 * 60 * 1000).toISOString();
    db.prepare(`
      INSERT INTO hallucinations (node_id, hallucinated_value, correct_value, provider, model, detected_at, source)
      VALUES (NULL, 'borderline', 'correct', NULL, NULL, ?, 'manual')
    `).run(recentDate);

    graph.expireHallucinations(30);

    expect(graph.getHallucinationCount()).toBe(1);
  });

  // ── getHallucinationCount ───────────────────────────────────────

  it('returns correct count', () => {
    expect(graph.getHallucinationCount()).toBe(0);

    graph.addHallucination({ hallucinatedValue: 'a', correctValue: 'b' });
    graph.addHallucination({ hallucinatedValue: 'c', correctValue: 'd' });
    graph.addHallucination({ hallucinatedValue: 'e', correctValue: 'f' });

    expect(graph.getHallucinationCount()).toBe(3);
  });

  // ── clearHallucinations ─────────────────────────────────────────

  it('removes all hallucinations', () => {
    graph.addHallucination({ hallucinatedValue: 'a', correctValue: 'b' });
    graph.addHallucination({ hallucinatedValue: 'c', correctValue: 'd' });
    graph.addHallucination({ hallucinatedValue: 'e', correctValue: 'f' });

    expect(graph.getHallucinationCount()).toBe(3);

    graph.clearHallucinations();

    expect(graph.getHallucinationCount()).toBe(0);
    expect(graph.getAllHallucinations()).toEqual([]);
  });
});
