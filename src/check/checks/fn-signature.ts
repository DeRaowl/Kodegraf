/**
 * fn-signature check — validates function call argument count against known signatures.
 */

import type { Tree } from 'web-tree-sitter';
import type { Graph } from '../../core/graph.js';
import type { KodegrafConfig } from '../../core/config.js';
import type { CheckResult } from '../types.js';

/**
 * For function calls, count the arguments. Look up the function node by name.
 * Compare arg count against metadata.params.length. If mismatch, WARN.
 * (Not error — could be optional params, rest params, etc.)
 */
export function checkFnSignature(
  graph: Graph,
  filePath: string,
  tree: Tree,
  source: string,
  config: KodegrafConfig,
): CheckResult[] {
  const results: CheckResult[] = [];
  const severity = config.check.severity['fn-signature'];
  const root = tree.rootNode;

  // Build a lookup of function name → param count
  const allFunctions = graph.getNodesByType('function');
  const fnParamMap = new Map<string, number>();
  for (const fn of allFunctions) {
    const metadata = JSON.parse(fn.metadata || '{}');
    const params: string[] = metadata.params ?? [];
    fnParamMap.set(fn.name, params.length);
  }

  if (fnParamMap.size === 0) return results;

  const callExprs = root.descendantsOfType('call_expression');

  for (const call of callExprs) {
    if (!call) continue;

    const fnNode = call.childForFieldName('function');
    if (!fnNode) continue;

    // Only handle simple identifier calls (not method calls)
    if (fnNode.type !== 'identifier') continue;

    const fnName = fnNode.text;
    const expectedParamCount = fnParamMap.get(fnName);
    if (expectedParamCount === undefined) continue;

    // Count actual arguments
    const argsNode = call.childForFieldName('arguments');
    if (!argsNode) continue;

    const actualArgCount = argsNode.namedChildren.filter(
      c => c !== null && c.type !== 'comment',
    ).length;

    const line = call.startPosition.row + 1;

    if (actualArgCount > expectedParamCount) {
      // More args than params — likely wrong
      results.push({
        checkId: 'fn-signature',
        severity,
        status: 'fail',
        file: filePath,
        line,
        message: `Function '${fnName}' expects ${expectedParamCount} parameter(s) but called with ${actualArgCount} argument(s)`,
      });
    } else if (actualArgCount < expectedParamCount) {
      // Fewer args could be optional params — warn but don't error
      results.push({
        checkId: 'fn-signature',
        severity,
        status: 'fail',
        file: filePath,
        line,
        message: `Function '${fnName}' expects ${expectedParamCount} parameter(s) but called with ${actualArgCount} argument(s) (some may be optional)`,
      });
    }
    // If counts match, no result needed (pass is implicit)
  }

  return results;
}
