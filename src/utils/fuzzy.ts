/**
 * Fuzzy matching utilities for symbol resolution.
 * Uses substring matching + Levenshtein distance — no external libraries.
 */

export interface FuzzyResult {
  match: string;
  score: number;
}

/**
 * Compute the Levenshtein distance between two strings.
 */
export function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;

  // Optimize: if either string is empty, distance is the other's length
  if (m === 0) return n;
  if (n === 0) return m;

  // Use single-row optimization (O(n) space)
  let prev = new Array(n + 1);
  let curr = new Array(n + 1);

  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        curr[j - 1] + 1,     // insertion
        prev[j] + 1,         // deletion
        prev[j - 1] + cost,  // substitution
      );
    }
    [prev, curr] = [curr, prev];
  }

  return prev[n];
}

/**
 * Score a query against a candidate string.
 *
 * Scoring tiers:
 * - Exact match (case-insensitive): 1.0
 * - Starts with query: 0.9
 * - Contains query as substring: 0.7
 * - Levenshtein distance <= 3: 0.5 (scaled by closeness)
 * - No match: 0
 *
 * For qualified names like "src/auth.ts::requireAuth", we also check
 * the short name (after "::") separately.
 */
function scoreCandidate(query: string, candidate: string): number {
  const q = query.toLowerCase();
  const c = candidate.toLowerCase();

  // Check against full candidate
  if (c === q) return 1.0;

  // Check against the short name (after ::)
  const colonIdx = candidate.lastIndexOf('::');
  const shortName = colonIdx >= 0 ? candidate.slice(colonIdx + 2) : candidate;
  const sn = shortName.toLowerCase();

  if (sn === q) return 1.0;

  // Starts-with checks
  if (sn.startsWith(q)) return 0.9;
  if (c.startsWith(q)) return 0.9;

  // Substring checks
  if (sn.includes(q)) return 0.7;
  if (c.includes(q)) return 0.7;

  // Levenshtein on short name (more useful for typo correction)
  const dist = levenshtein(q, sn);
  if (dist <= 3) {
    // Scale: distance 0 = 0.5, distance 3 = 0.3
    return 0.5 - (dist * 0.067);
  }

  // Levenshtein on full candidate (for path-like queries)
  const fullDist = levenshtein(q, c);
  if (fullDist <= 3) {
    return 0.5 - (fullDist * 0.067);
  }

  return 0;
}

/**
 * Fuzzy match a query against a list of candidate strings.
 * Returns matches sorted by score descending, filtered to score > 0.
 */
export function fuzzyMatch(query: string, candidates: string[]): FuzzyResult[] {
  const results: FuzzyResult[] = [];

  for (const candidate of candidates) {
    const score = scoreCandidate(query, candidate);
    if (score > 0) {
      results.push({ match: candidate, score });
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results;
}

/**
 * Convenience wrapper: return the best match or null.
 */
export function bestMatch(query: string, candidates: string[]): string | null {
  const results = fuzzyMatch(query, candidates);
  return results.length > 0 ? results[0].match : null;
}
