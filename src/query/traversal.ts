/**
 * Graph traversal utilities — BFS for transitive impact analysis.
 */

import type { Graph, NodeRow } from '../core/graph.js';

export interface TraversalResult {
  node: NodeRow;
  depth: number;
}

/**
 * BFS traversal: starting from a node, follow incoming edges (who depends on this)
 * transitively, collecting all reachable nodes with their depth.
 *
 * @param graph - The graph to traverse
 * @param nodeId - Starting node ID
 * @param maxDepth - Maximum traversal depth (default 10)
 * @returns Array of { node, depth } sorted by depth ascending
 */
export function getTransitiveDependents(
  graph: Graph,
  nodeId: string,
  maxDepth: number = 10,
): TraversalResult[] {
  const visited = new Set<string>();
  const results: TraversalResult[] = [];
  const queue: { id: string; depth: number }[] = [{ id: nodeId, depth: 0 }];

  visited.add(nodeId);

  while (queue.length > 0) {
    const current = queue.shift()!;

    if (current.depth > 0) {
      const node = graph.getNode(current.id);
      if (node) {
        results.push({ node, depth: current.depth });
      }
    }

    if (current.depth >= maxDepth) continue;

    // Follow incoming edges: who depends on this node?
    const dependents = graph.getDependents(current.id);
    for (const dep of dependents) {
      if (!visited.has(dep.id)) {
        visited.add(dep.id);
        queue.push({ id: dep.id, depth: current.depth + 1 });
      }
    }
  }

  return results.sort((a, b) => a.depth - b.depth);
}
