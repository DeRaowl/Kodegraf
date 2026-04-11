/**
 * Fixer — generates "Did you mean?" suggestions for check failures.
 * Uses fuzzy matching to find the closest correct value for each failure type.
 */

import type { Graph } from '../core/graph.js';
import type { CheckResult } from './types.js';
import { bestMatch } from '../utils/fuzzy.js';

/**
 * Generate a "Did you mean?" suggestion for a failed check result.
 * Returns a formatted string or null if no good suggestion found.
 */
export function suggestFix(checkResult: CheckResult, graph: Graph): string | null {
  // Only suggest fixes for failed checks
  if (checkResult.status !== 'fail') return null;

  // If the check already has a suggestion, return it
  if (checkResult.suggestion) return checkResult.suggestion;

  switch (checkResult.checkId) {
    case 'enum-value':
      return suggestEnumValue(checkResult, graph);
    case 'model-name':
      return suggestModelName(checkResult, graph);
    case 'fn-exists':
      return suggestFnName(checkResult, graph);
    case 'import-exists':
      return suggestImportPath(checkResult, graph);
    case 'export-exists':
      return suggestExportName(checkResult, graph);
    default:
      return null;
  }
}

/**
 * Extract a quoted value from a check message (the hallucinated value).
 */
function extractQuotedValue(message: string): string | null {
  const match = message.match(/'([^']+)'/);
  return match ? match[1] : null;
}

function suggestEnumValue(result: CheckResult, graph: Graph): string | null {
  // Extract the enum name and bad member from the message
  const enumMatch = result.message.match(/Enum '(\w+)' does not have member '(\w+)'/);
  if (!enumMatch) return null;

  const [, enumName, badMember] = enumMatch;
  const enumNodes = graph.getNodesByType('enum');
  const enumNode = enumNodes.find(n => n.name === enumName);
  if (!enumNode) return null;

  const metadata = JSON.parse(enumNode.metadata || '{}');
  const members: Array<{ name: string }> = metadata.members ?? [];
  const memberNames = members.map(m => m.name);

  const suggestion = bestMatch(badMember, memberNames);
  return suggestion ? `Did you mean '${enumName}.${suggestion}'?` : null;
}

function suggestModelName(result: CheckResult, graph: Graph): string | null {
  const badName = extractQuotedValue(result.message);
  if (!badName) return null;

  const models = graph.getNodesByType('model');
  const modelNames = models.map(m => m.name);

  const suggestion = bestMatch(badName, modelNames);
  return suggestion ? `Did you mean '${suggestion}'?` : null;
}

function suggestFnName(result: CheckResult, graph: Graph): string | null {
  const badName = extractQuotedValue(result.message);
  if (!badName) return null;

  const functions = graph.getNodesByType('function');
  const fnNames = functions.map(f => f.name);

  const suggestion = bestMatch(badName, fnNames);
  return suggestion ? `Did you mean '${suggestion}'?` : null;
}

function suggestImportPath(result: CheckResult, graph: Graph): string | null {
  const pathMatch = result.message.match(/Import path '([^']+)'/);
  if (!pathMatch) return null;

  const badPath = pathMatch[1];
  const modules = graph.getNodesByType('module');
  const modulePaths = modules.map(m => m.file_path);

  const suggestion = bestMatch(badPath, modulePaths);
  return suggestion ? `Did you mean '${suggestion}'?` : null;
}

function suggestExportName(result: CheckResult, graph: Graph): string | null {
  // Extract the symbol name and module from the message
  const match = result.message.match(/'(\w+)' is not exported from '([^']+)'/);
  if (!match) return null;

  const [, badName, modulePath] = match;

  // Get nodes from the target module
  const targetNodes = graph.getNodesByFile(modulePath)
    .concat(graph.getNodesByFile(modulePath + '.ts'))
    .concat(graph.getNodesByFile(modulePath + '.tsx'))
    .concat(graph.getNodesByFile(modulePath + '.js'));

  const exportedNames = targetNodes
    .filter(n => n.type !== 'module')
    .map(n => n.name);

  const suggestion = bestMatch(badName, exportedNames);
  return suggestion ? `Did you mean '${suggestion}'?` : null;
}
