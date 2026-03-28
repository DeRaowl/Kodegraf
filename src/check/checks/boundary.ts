/**
 * boundary check — validates module boundary rules for a single file.
 * Wraps detectBoundaryViolations from src/extract/boundaries.ts.
 */

import type { Tree } from 'web-tree-sitter';
import type { Graph } from '../../core/graph.js';
import type { KodegrafConfig } from '../../core/config.js';
import type { CheckResult } from '../types.js';
import { detectBoundaryViolations } from '../../extract/boundaries.js';

/**
 * For the checked file's imports, check if any cross feature cluster boundaries
 * not in config.boundaries.allowed_cross_imports. Reuses detectBoundaryViolations.
 */
export function checkBoundary(
  graph: Graph,
  filePath: string,
  tree: Tree,
  source: string,
  config: KodegrafConfig,
): CheckResult[] {
  const results: CheckResult[] = [];
  const severity = config.check.severity['boundary'];

  if (!config.boundaries.enforce) return results;

  // Run the full boundary violation detection
  const allViolations = detectBoundaryViolations(graph, config);

  // Filter to only violations involving the current file
  const fileViolations = allViolations.filter(
    v => v.sourcePath === filePath,
  );

  for (const violation of fileViolations) {
    results.push({
      checkId: 'boundary',
      severity,
      status: 'fail',
      file: filePath,
      message: `Cross-boundary import: '${violation.sourcePath}' (${violation.sourceCluster}) imports '${violation.targetPath}' (${violation.targetCluster})`,
    });
  }

  return results;
}
