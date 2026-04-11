/**
 * Risk score computation for module nodes.
 *
 * Risk = (dependent_count / max_dependents) * (change_count / max_changes) * (1 - has_test)
 * Normalized to 0.0–1.0.
 */

import type { Graph } from '../core/graph.js';

/**
 * Compute risk scores for all module nodes and write them back.
 */
export function computeRiskScores(graph: Graph): void {
  const modules = graph.getNodesByType('module');
  if (modules.length === 0) return;

  // Collect metrics for each module
  const metrics: Array<{
    id: string;
    dependentCount: number;
    changeCount: number;
    hasTest: boolean;
  }> = [];

  for (const mod of modules) {
    // Count incoming import edges (how many other modules depend on this one)
    const incomingImports = graph.getEdges({ targetId: mod.id, type: 'imports' });
    const dependentCount = incomingImports.length;

    // Get change_count from node metadata
    const changeCount = mod.change_count ?? 0;

    // Check if a 'tests' edge exists targeting this module
    const testEdges = graph.getEdges({ targetId: mod.id, type: 'tests' });
    const hasTest = testEdges.length > 0;

    metrics.push({ id: mod.id, dependentCount, changeCount, hasTest });
  }

  // Find max values for normalization
  const maxDependents = Math.max(1, ...metrics.map((m) => m.dependentCount));
  const maxChanges = Math.max(1, ...metrics.map((m) => m.changeCount));

  // Compute and write risk scores
  for (const m of metrics) {
    const normalizedDeps = m.dependentCount / maxDependents;
    const normalizedChanges = m.changeCount / maxChanges;
    const testFactor = m.hasTest ? 0 : 1;

    const risk = normalizedDeps * normalizedChanges * testFactor;

    graph.updateNodeMetadata(m.id, { risk_score: risk });
  }
}
