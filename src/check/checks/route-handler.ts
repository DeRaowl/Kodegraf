/**
 * route-handler check — validates that route handler functions exist.
 */

import type { Tree } from 'web-tree-sitter';
import type { Graph } from '../../core/graph.js';
import type { KodegrafConfig } from '../../core/config.js';
import type { CheckResult } from '../types.js';

/**
 * For route nodes in the graph, verify the handler function exists.
 * This is more relevant during build than during file check, so kept simple.
 */
export function checkRouteHandler(
  graph: Graph,
  filePath: string,
  tree: Tree,
  source: string,
  config: KodegrafConfig,
): CheckResult[] {
  const results: CheckResult[] = [];

  // Get route nodes defined in this file
  const routeNodes = graph.getNodesByType('route').filter(
    n => n.file_path === filePath,
  );

  if (routeNodes.length === 0) return results;

  // Build set of known function names
  const allFunctions = graph.getNodesByType('function');
  const knownFunctionNames = new Set(allFunctions.map(n => n.name));

  for (const route of routeNodes) {
    const metadata = JSON.parse(route.metadata || '{}');
    const handler = metadata.handler as string | undefined;

    if (!handler) continue;

    if (knownFunctionNames.has(handler)) {
      results.push({
        checkId: 'route-handler',
        severity: 'warning',
        status: 'pass',
        file: filePath,
        line: route.start_line ?? undefined,
        message: `Route handler '${handler}' exists`,
      });
    } else {
      results.push({
        checkId: 'route-handler',
        severity: 'warning',
        status: 'fail',
        file: filePath,
        line: route.start_line ?? undefined,
        message: `Route handler '${handler}' does not exist in the codebase`,
      });
    }
  }

  return results;
}
