/**
 * env-var check — validates process.env.X references against env_var nodes in the graph.
 */

import type { Tree } from 'web-tree-sitter';
import type { Graph } from '../../core/graph.js';
import type { KodegrafConfig } from '../../core/config.js';
import type { CheckResult } from '../types.js';

/**
 * Find `process.env.VARNAME` patterns in the AST. Check if an env_var node
 * with that name exists in the graph. If not, WARN.
 * Graceful if no env_var nodes exist in the graph (returns empty).
 */
export function checkEnvVar(
  graph: Graph,
  filePath: string,
  tree: Tree,
  source: string,
  config: KodegrafConfig,
): CheckResult[] {
  const results: CheckResult[] = [];
  const severity = config.check.severity['env-var-defined'];
  const root = tree.rootNode;

  // Get all known env_var nodes — if none exist, skip gracefully
  const envVarNodes = graph.getNodesByType('env_var');
  if (envVarNodes.length === 0) return results;

  const knownEnvVars = new Set(envVarNodes.map(n => n.name));

  // Find member_expression nodes matching process.env.X pattern
  const memberExprs = root.descendantsOfType('member_expression');

  for (const expr of memberExprs) {
    if (!expr) continue;

    const objectNode = expr.childForFieldName('object');
    const propertyNode = expr.childForFieldName('property');
    if (!objectNode || !propertyNode) continue;

    // Check for process.env.X pattern: object is `process.env`, property is X
    if (objectNode.type !== 'member_expression') continue;

    const innerObj = objectNode.childForFieldName('object');
    const innerProp = objectNode.childForFieldName('property');
    if (!innerObj || !innerProp) continue;
    if (innerObj.type !== 'identifier' || innerObj.text !== 'process') continue;
    if (innerProp.text !== 'env') continue;

    const varName = propertyNode.text;
    const line = expr.startPosition.row + 1;

    if (knownEnvVars.has(varName)) {
      results.push({
        checkId: 'env-var-defined',
        severity,
        status: 'pass',
        file: filePath,
        line,
        message: `Environment variable '${varName}' is defined`,
      });
    } else {
      results.push({
        checkId: 'env-var-defined',
        severity,
        status: 'fail',
        file: filePath,
        line,
        message: `Environment variable '${varName}' is not defined in the codebase`,
      });
    }
  }

  return results;
}
