import { describe, it, expect } from 'vitest';
import { fuzzyMatch, bestMatch, levenshtein } from '../../../src/utils/fuzzy.js';

describe('levenshtein', () => {
  it('returns 0 for identical strings', () => {
    expect(levenshtein('hello', 'hello')).toBe(0);
  });

  it('returns string length for empty vs non-empty', () => {
    expect(levenshtein('', 'hello')).toBe(5);
    expect(levenshtein('hello', '')).toBe(5);
  });

  it('returns 0 for two empty strings', () => {
    expect(levenshtein('', '')).toBe(0);
  });

  it('computes simple substitution distance', () => {
    expect(levenshtein('cat', 'bat')).toBe(1);
  });

  it('computes insertion distance', () => {
    expect(levenshtein('cat', 'cats')).toBe(1);
  });

  it('computes deletion distance', () => {
    expect(levenshtein('cats', 'cat')).toBe(1);
  });

  it('computes mixed edit distance', () => {
    expect(levenshtein('kitten', 'sitting')).toBe(3);
  });
});

describe('fuzzyMatch', () => {
  const candidates = [
    'src/auth.ts::requireAuth',
    'src/auth.ts::hasRole',
    'src/auth.ts::UserRole',
    'src/models.ts::Session',
    'src/models.ts::BaseEntity',
    'src/utils.ts::formatDate',
    'src/utils.ts::generateId',
    'src/index.ts::authenticateAndCreateSession',
  ];

  it('returns exact match with score 1.0', () => {
    const results = fuzzyMatch('requireAuth', candidates);
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].match).toBe('src/auth.ts::requireAuth');
    expect(results[0].score).toBe(1.0);
  });

  it('finds substring match with score 0.7', () => {
    const results = fuzzyMatch('auth', candidates);
    // Should match requireAuth, hasRole (via auth.ts), etc.
    expect(results.length).toBeGreaterThan(0);
    // "auth" is a substring of "requireAuth", "authenticateAndCreateSession", etc.
    const topMatch = results[0];
    expect(topMatch.score).toBeGreaterThanOrEqual(0.7);
  });

  it('handles typos via Levenshtein: "requreAuth" -> "requireAuth"', () => {
    const results = fuzzyMatch('requreAuth', candidates);
    expect(results.length).toBeGreaterThan(0);
    // "requreAuth" vs "requireAuth" has Levenshtein distance 1 on the short name
    const match = results.find(r => r.match === 'src/auth.ts::requireAuth');
    expect(match).toBeDefined();
  });

  it('returns empty for completely unrelated queries', () => {
    const results = fuzzyMatch('xyzzyplugh', candidates);
    expect(results).toEqual([]);
  });

  it('returns results sorted by score descending', () => {
    const results = fuzzyMatch('Session', candidates);
    for (let i = 1; i < results.length; i++) {
      expect(results[i].score).toBeLessThanOrEqual(results[i - 1].score);
    }
  });

  it('finds nodes by qualified name prefix', () => {
    const results = fuzzyMatch('src/auth.ts', candidates);
    expect(results.length).toBeGreaterThan(0);
    // All auth.ts entries should match
    const authMatches = results.filter(r => r.match.startsWith('src/auth.ts'));
    expect(authMatches.length).toBe(3);
  });

  it('case-insensitive matching', () => {
    const results = fuzzyMatch('userrole', candidates);
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].match).toBe('src/auth.ts::UserRole');
    expect(results[0].score).toBe(1.0);
  });
});

describe('bestMatch', () => {
  const candidates = ['requireAuth', 'hasRole', 'formatDate'];

  it('returns the best match', () => {
    expect(bestMatch('requireAuth', candidates)).toBe('requireAuth');
  });

  it('returns null for no match', () => {
    expect(bestMatch('xyzzyplugh', candidates)).toBeNull();
  });

  it('returns closest match for typos', () => {
    const result = bestMatch('hasRol', candidates);
    expect(result).toBe('hasRole');
  });
});
