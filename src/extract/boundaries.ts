/**
 * Boundary detection: circular dependencies and cross-boundary violations.
 *
 * These are query-time operations (not run during build).
 */

import type { Graph, NodeRow } from '../core/graph.js';
import type { KodegrafConfig, BoundaryAllowedImport } from '../core/config.js';

export interface BoundaryViolation {
  sourceId: string;
  targetId: string;
  sourceCluster: string;
  targetCluster: string;
  sourcePath: string;
  targetPath: string;
}

/**
 * Detect circular dependencies via DFS on import edges.
 * Returns an array of cycles, where each cycle is an array of node IDs.
 */
export function detectCircularDeps(graph: Graph): string[][] {
  const importEdges = graph.getEdges({ type: 'imports' });

  // Build adjacency list
  const adj = new Map<string, string[]>();
  const allNodes = new Set<string>();

  for (const edge of importEdges) {
    allNodes.add(edge.source_id);
    allNodes.add(edge.target_id);
    if (!adj.has(edge.source_id)) {
      adj.set(edge.source_id, []);
    }
    adj.get(edge.source_id)!.push(edge.target_id);
  }

  const visited = new Set<string>();
  const recStack = new Set<string>();
  const path: string[] = [];
  const cycles: string[][] = [];

  function dfs(node: string): void {
    visited.add(node);
    recStack.add(node);
    path.push(node);

    const neighbors = adj.get(node) ?? [];
    for (const neighbor of neighbors) {
      if (!visited.has(neighbor)) {
        dfs(neighbor);
      } else if (recStack.has(neighbor)) {
        // Found a back-edge — extract the cycle
        const cycleStart = path.indexOf(neighbor);
        if (cycleStart !== -1) {
          const cycle = path.slice(cycleStart);
          cycles.push([...cycle]);
        }
      }
    }

    path.pop();
    recStack.delete(node);
  }

  for (const node of allNodes) {
    if (!visited.has(node)) {
      dfs(node);
    }
  }

  return cycles;
}

/**
 * Detect boundary violations: cross-cluster imports that are not in the allowed list.
 */
export function detectBoundaryViolations(
  graph: Graph,
  config: KodegrafConfig,
): BoundaryViolation[] {
  const importEdges = graph.getEdges({ type: 'imports' });
  const violations: BoundaryViolation[] = [];

  // Build node lookup
  const nodeCache = new Map<string, NodeRow>();
  const getNodeCached = (id: string): NodeRow | undefined => {
    if (nodeCache.has(id)) return nodeCache.get(id);
    const node = graph.getNode(id);
    if (node) nodeCache.set(id, node);
    return node;
  };

  const allowed = config.boundaries?.allowed_cross_imports ?? [];

  for (const edge of importEdges) {
    const sourceNode = getNodeCached(edge.source_id);
    const targetNode = getNodeCached(edge.target_id);

    if (!sourceNode || !targetNode) continue;

    const sourceCluster = sourceNode.feature_cluster;
    const targetCluster = targetNode.feature_cluster;

    // Skip if same cluster or either has no cluster
    if (!sourceCluster || !targetCluster) continue;
    if (sourceCluster === targetCluster) continue;

    // Check if this cross-import is allowed
    const isAllowed = allowed.some(
      (a) =>
        (a.from === sourceCluster && a.to === targetCluster) ||
        (a.from === '*' || a.to === '*'),
    );

    if (!isAllowed) {
      violations.push({
        sourceId: edge.source_id,
        targetId: edge.target_id,
        sourceCluster,
        targetCluster,
        sourcePath: sourceNode.file_path,
        targetPath: targetNode.file_path,
      });
    }
  }

  return violations;
}
