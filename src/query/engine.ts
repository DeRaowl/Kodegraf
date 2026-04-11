/**
 * Query engine — shared helpers for all query commands.
 * Handles graph loading, target resolution, and staleness checking.
 */

import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { Graph, type NodeRow } from '../core/graph.js';
import { fuzzyMatch } from '../utils/fuzzy.js';

/**
 * Load the graph database for querying.
 * Throws if no graph exists (user must run `kodegraf build` first).
 */
export function loadGraphForQuery(projectRoot: string): Graph {
  const dbPath = join(projectRoot, '.kodegraf', 'graph.db');
  if (!existsSync(dbPath)) {
    throw new Error('No graph found. Run `kodegraf build` first.');
  }
  return new Graph(dbPath);
}

/**
 * Check if the graph is stale (last build > 1 hour ago).
 * Returns a warning string if stale, null otherwise.
 */
export function checkStaleness(graph: Graph): string | null {
  const buildTimestamp = graph.getBuildMeta('build_timestamp');
  if (!buildTimestamp) return null;

  const buildTime = new Date(buildTimestamp).getTime();
  const now = Date.now();
  const ageMs = now - buildTime;
  const oneHourMs = 60 * 60 * 1000;

  if (ageMs > oneHourMs) {
    const hours = Math.round(ageMs / oneHourMs);
    return `Graph is ${hours} hour${hours !== 1 ? 's' : ''} old. Run \`kodegraf build\` or \`kodegraf sync\` to refresh.`;
  }

  return null;
}

/**
 * Print staleness warning to stderr if the graph is stale.
 * Uses stderr so JSON output on stdout is unaffected.
 */
export function warnIfStale(graph: Graph): void {
  const warning = checkStaleness(graph);
  if (warning) {
    console.error(`Warning: ${warning}`);
  }
}

/**
 * Get all node names from the graph for fuzzy matching.
 */
function getAllNodeNames(graph: Graph): string[] {
  const db = graph.getDatabase();
  const rows = db.prepare('SELECT name, qualified_name FROM nodes').all() as { name: string; qualified_name: string }[];
  const names: string[] = [];
  for (const row of rows) {
    names.push(row.qualified_name);
    // Also include short name if different
    if (row.name !== row.qualified_name) {
      names.push(row.name);
    }
  }
  return [...new Set(names)];
}

/**
 * Get all nodes from the graph (used for matching).
 */
function getAllNodes(graph: Graph): NodeRow[] {
  const db = graph.getDatabase();
  return db.prepare('SELECT * FROM nodes').all() as NodeRow[];
}

/**
 * Resolve a user query to a node in the graph.
 *
 * Resolution order:
 * 1. Exact match on qualified_name
 * 2. Exact match on name
 * 3. FTS5 search
 * 4. Fuzzy match on all node names
 *
 * If no match, throws with "did you mean?" suggestions.
 */
export function resolveTarget(graph: Graph, query: string): NodeRow {
  const db = graph.getDatabase();

  // 1. Exact match on qualified_name
  const byQualified = db.prepare(
    'SELECT * FROM nodes WHERE qualified_name = ? LIMIT 1'
  ).get(query) as NodeRow | undefined;
  if (byQualified) return byQualified;

  // 2. Exact match on name
  const byName = db.prepare(
    'SELECT * FROM nodes WHERE name = ? LIMIT 1'
  ).get(query) as NodeRow | undefined;
  if (byName) return byName;

  // 3. FTS5 search
  try {
    const ftsResults = graph.search(query);
    if (ftsResults.length > 0) return ftsResults[0];
  } catch {
    // FTS5 may throw on special characters; fall through to fuzzy
  }

  // 4. Fuzzy match
  const allNodes = getAllNodes(graph);
  const candidates = allNodes.map(n => n.qualified_name);
  const fuzzyResults = fuzzyMatch(query, candidates);

  if (fuzzyResults.length > 0 && fuzzyResults[0].score >= 0.4) {
    // Fuzzy match found — Levenshtein distance <= 3 gives score >= 0.3
    const matchedQName = fuzzyResults[0].match;
    const node = allNodes.find(n => n.qualified_name === matchedQName);
    if (node) return node;
  }

  // No match — provide suggestions
  const suggestions = fuzzyResults.slice(0, 3).map(r => r.match);
  if (suggestions.length > 0) {
    throw new Error(
      `No node found for "${query}". Did you mean?\n` +
      suggestions.map(s => `  - ${s}`).join('\n')
    );
  }

  throw new Error(`No node found for "${query}".`);
}

/**
 * Search for nodes matching a query (for the find command).
 * Combines FTS5 results with fuzzy matches, deduplicates by node ID.
 */
export function searchNodes(graph: Graph, query: string): NodeRow[] {
  const seen = new Set<string>();
  const results: NodeRow[] = [];

  // FTS5 search first
  try {
    const ftsResults = graph.search(query);
    for (const node of ftsResults) {
      if (!seen.has(node.id)) {
        seen.add(node.id);
        results.push(node);
      }
    }
  } catch {
    // FTS5 may throw on special characters; continue with fuzzy
  }

  // Fuzzy match to catch things FTS5 missed
  const allNodes = getAllNodes(graph);
  const candidates = allNodes.map(n => n.qualified_name);
  const fuzzyResults = fuzzyMatch(query, candidates);

  for (const fr of fuzzyResults) {
    const node = allNodes.find(n => n.qualified_name === fr.match);
    if (node && !seen.has(node.id)) {
      seen.add(node.id);
      results.push(node);
    }
  }

  return results;
}
