/**
 * deprecated check — checks if referenced symbols have superseded_by set.
 */

import type { Tree } from 'web-tree-sitter';
import type { Graph } from '../../core/graph.js';
import type { KodegrafConfig } from '../../core/config.js';
import type { CheckResult } from '../types.js';

/**
 * For each symbol referenced in the file (identifiers that match known node names),
 * check if the corresponding node has `superseded_by` set. If so, WARN with the
 * replacement.
 */
export function checkDeprecated(
  graph: Graph,
  filePath: string,
  tree: Tree,
  source: string,
  config: KodegrafConfig,
): CheckResult[] {
  const results: CheckResult[] = [];
  const severity = config.check.severity['deprecated'];
  const root = tree.rootNode;

  // Build lookup of deprecated symbols: name → superseded_by
  const allFunctions = graph.getNodesByType('function');
  const allClasses = graph.getNodesByType('class');
  const allEnums = graph.getNodesByType('enum');
  const allNodes = [...allFunctions, ...allClasses, ...allEnums];

  const deprecatedMap = new Map<string, string>();
  for (const node of allNodes) {
    if (node.superseded_by) {
      deprecatedMap.set(node.name, node.superseded_by);
    }
  }

  if (deprecatedMap.size === 0) return results;

  // Track which deprecated symbols we've already reported (avoid duplicates)
  const reported = new Set<string>();

  // Check identifiers in the file
  const identifiers = root.descendantsOfType('identifier');

  for (const ident of identifiers) {
    if (!ident) continue;

    const name = ident.text;
    const replacement = deprecatedMap.get(name);
    if (!replacement) continue;

    // Only report once per symbol per file
    if (reported.has(name)) continue;
    reported.add(name);

    const line = ident.startPosition.row + 1;

    results.push({
      checkId: 'deprecated',
      severity,
      status: 'fail',
      file: filePath,
      line,
      message: `'${name}' is deprecated`,
      suggestion: `Use '${replacement}' instead`,
    });
  }

  return results;
}
