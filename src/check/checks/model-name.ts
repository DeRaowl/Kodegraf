/**
 * model-name check — validates ORM model names (e.g., `db.preference.findUnique()`).
 */

import type { Tree } from 'web-tree-sitter';
import type { Graph } from '../../core/graph.js';
import type { KodegrafConfig } from '../../core/config.js';
import type { CheckResult } from '../types.js';
import { bestMatch } from '../../utils/fuzzy.js';

/**
 * Find call chains like `db.modelName.method()` (member expression chains).
 * Check if `modelName` exists as a model-type node in the graph. If not, FAIL.
 */
export function checkModelName(
  graph: Graph,
  filePath: string,
  tree: Tree,
  source: string,
  config: KodegrafConfig,
): CheckResult[] {
  const results: CheckResult[] = [];
  const severity = config.check.severity['model-name'];
  const root = tree.rootNode;

  // Build set of known model names
  const allModels = graph.getNodesByType('model');
  const modelNames = allModels.map(m => m.name);
  const modelNameSet = new Set(modelNames);

  if (modelNames.length === 0) return results;

  // Common ORM client variable names
  const ormClients = new Set(['db', 'prisma', 'client', 'orm']);

  // Find call expressions with member expression chains like db.modelName.method()
  const callExprs = root.descendantsOfType('call_expression');

  for (const call of callExprs) {
    if (!call) continue;

    const fnNode = call.childForFieldName('function');
    if (!fnNode || fnNode.type !== 'member_expression') continue;

    // fnNode is the `db.modelName.method` part
    const methodObject = fnNode.childForFieldName('object');
    if (!methodObject || methodObject.type !== 'member_expression') continue;

    // methodObject is `db.modelName`
    const dbNode = methodObject.childForFieldName('object');
    const modelNode = methodObject.childForFieldName('property');
    if (!dbNode || !modelNode) continue;
    if (dbNode.type !== 'identifier') continue;

    const clientName = dbNode.text;
    if (!ormClients.has(clientName)) continue;

    const modelName = modelNode.text;
    const line = call.startPosition.row + 1;

    if (modelNameSet.has(modelName)) {
      results.push({
        checkId: 'model-name',
        severity,
        status: 'pass',
        file: filePath,
        line,
        message: `Model '${modelName}' exists in the graph`,
      });
    } else {
      const suggestion = bestMatch(modelName, modelNames);
      results.push({
        checkId: 'model-name',
        severity,
        status: 'fail',
        file: filePath,
        line,
        message: `Model '${modelName}' does not exist in the graph`,
        suggestion: suggestion ? `Did you mean '${suggestion}'?` : undefined,
      });
    }
  }

  return results;
}
