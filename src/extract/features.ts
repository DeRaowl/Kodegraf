/**
 * Feature detection via Louvain community detection on the import graph.
 *
 * Builds a graphology DirectedGraph from module nodes + import edges,
 * runs Louvain clustering (or falls back to directory grouping for small graphs),
 * then writes feature_cluster metadata and feature records back to the graph store.
 */

import { DirectedGraph } from 'graphology';
import louvain from 'graphology-communities-louvain';
import type { Graph } from '../core/graph.js';

const LOUVAIN_THRESHOLD = 10;

/**
 * Detect feature clusters from import graph structure and write them back.
 */
export function detectFeatures(graph: Graph): void {
  // 1. Query all module nodes and import edges
  const modules = graph.getNodesByType('module');
  const importEdges = graph.getEdges({ type: 'imports' });

  if (modules.length === 0) return;

  // 2. Build graphology DirectedGraph
  const dg = new DirectedGraph();

  for (const mod of modules) {
    dg.addNode(mod.id, { filePath: mod.file_path });
  }

  const nodeSet = new Set(modules.map((m) => m.id));
  for (const edge of importEdges) {
    if (nodeSet.has(edge.source_id) && nodeSet.has(edge.target_id)) {
      // graphology throws on duplicate edges
      if (!dg.hasEdge(edge.source_id, edge.target_id)) {
        dg.addEdge(edge.source_id, edge.target_id);
      }
    }
  }

  // 3. Assign communities
  let communities: Map<string, number>;

  if (modules.length < LOUVAIN_THRESHOLD) {
    // Fall back to directory-based grouping
    communities = directoryGrouping(modules);
  } else {
    // Run Louvain — assign needs an undirected graph, so we create one
    // Actually louvain.assign works on directed graphs too
    try {
      louvain.assign(dg, { resolution: 1.0 });
      communities = new Map<string, number>();
      dg.forEachNode((nodeId, attrs) => {
        communities.set(nodeId, (attrs as any).community ?? 0);
      });
    } catch {
      // If louvain fails (e.g. disconnected graph), fall back
      communities = directoryGrouping(modules);
    }
  }

  // 4. Group nodes by community
  const clusters = new Map<number, string[]>();
  for (const [nodeId, community] of communities) {
    if (!clusters.has(community)) {
      clusters.set(community, []);
    }
    clusters.get(community)!.push(nodeId);
  }

  // 5. Auto-name clusters by most common directory segment
  const nodeFileMap = new Map<string, string>();
  for (const mod of modules) {
    nodeFileMap.set(mod.id, mod.file_path);
  }

  for (const [community, nodeIds] of clusters) {
    const clusterName = autoNameCluster(nodeIds, nodeFileMap);

    // Write feature_cluster to each module node
    for (const nodeId of nodeIds) {
      graph.updateNodeMetadata(nodeId, { feature_cluster: clusterName });
    }

    // Write feature record
    graph.addFeature({
      id: `cluster-${community}`,
      name: clusterName,
      description: `Auto-detected cluster with ${nodeIds.length} modules`,
      moduleCount: nodeIds.length,
      primaryModules: nodeIds.slice(0, 5),
      detectedVia: modules.length < LOUVAIN_THRESHOLD ? 'directory_grouping' : 'louvain',
    });
  }
}

/**
 * Directory-based grouping: group by first directory segment after src/ (or top-level dir).
 */
function directoryGrouping(
  modules: { id: string; file_path: string }[],
): Map<string, number> {
  const dirMap = new Map<string, number>();
  const communities = new Map<string, number>();
  let nextCommunity = 0;

  for (const mod of modules) {
    const dir = getDirectorySegment(mod.file_path);
    if (!dirMap.has(dir)) {
      dirMap.set(dir, nextCommunity++);
    }
    communities.set(mod.id, dirMap.get(dir)!);
  }

  return communities;
}

/**
 * Extract the first meaningful directory segment from a file path.
 * E.g. "src/core/graph.ts" -> "core", "lib/utils/hash.ts" -> "utils"
 */
function getDirectorySegment(filePath: string): string {
  const parts = filePath.replace(/\\/g, '/').split('/');
  // Skip common top-level dirs like src/, lib/, app/
  const skipDirs = new Set(['src', 'lib', 'app']);
  let foundSkip = false;
  for (const part of parts) {
    if (skipDirs.has(part)) {
      foundSkip = true;
      continue;
    }
    if (foundSkip && part && !part.includes('.')) {
      return part;
    }
  }
  // Fallback: use first non-file part
  for (const part of parts) {
    if (part && !part.includes('.')) {
      return part;
    }
  }
  return 'root';
}

/**
 * Auto-name a cluster by the most common directory segment among its members.
 */
function autoNameCluster(
  nodeIds: string[],
  nodeFileMap: Map<string, string>,
): string {
  const segmentCounts = new Map<string, number>();
  for (const nodeId of nodeIds) {
    const filePath = nodeFileMap.get(nodeId) ?? '';
    const segment = getDirectorySegment(filePath);
    segmentCounts.set(segment, (segmentCounts.get(segment) ?? 0) + 1);
  }

  let bestSegment = 'unknown';
  let bestCount = 0;
  for (const [segment, count] of segmentCounts) {
    if (count > bestCount) {
      bestCount = count;
      bestSegment = segment;
    }
  }

  return bestSegment;
}
