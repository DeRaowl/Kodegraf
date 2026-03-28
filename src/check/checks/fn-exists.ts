/**
 * fn-exists check — verifies that called functions exist somewhere in the graph.
 */

import type { Tree } from 'web-tree-sitter';
import type { Graph } from '../../core/graph.js';
import type { KodegrafConfig } from '../../core/config.js';
import type { CheckResult } from '../types.js';

/**
 * For each call expression with a simple identifier callee (not method calls),
 * verify a function node with that name exists somewhere in the graph.
 */
export function checkFnExists(
  graph: Graph,
  filePath: string,
  tree: Tree,
  source: string,
  config: KodegrafConfig,
): CheckResult[] {
  const results: CheckResult[] = [];
  const severity = config.check.severity['fn-exists'];
  const root = tree.rootNode;

  // Build a set of all known function names in the graph
  const allFunctions = graph.getNodesByType('function');
  const knownFunctionNames = new Set(allFunctions.map(n => n.name));

  // Also include class names (for new X() calls)
  const allClasses = graph.getNodesByType('class');
  const knownClassNames = new Set(allClasses.map(n => n.name));

  // Collect all imported names so we don't flag them as missing functions
  const importedNames = new Set<string>();
  const importStatements = root.descendantsOfType('import_statement');
  for (const importNode of importStatements) {
    if (!importNode) continue;
    const importClause = importNode.namedChildren.find(c => c?.type === 'import_clause');
    if (!importClause) continue;

    // Default imports
    const defaultImport = importClause.namedChildren.find(c => c?.type === 'identifier');
    if (defaultImport) importedNames.add(defaultImport.text);

    // Named imports
    const namedImports = importClause.namedChildren.find(c => c?.type === 'named_imports');
    if (namedImports) {
      for (const spec of namedImports.namedChildren) {
        if (spec?.type === 'import_specifier') {
          const aliasNode = spec.childForFieldName('alias');
          const nameNode = spec.childForFieldName('name');
          importedNames.add(aliasNode?.text ?? nameNode?.text ?? spec.text);
        }
      }
    }
  }

  // Also collect locally declared function/variable names so we don't flag them
  const localDeclarations = new Set<string>();
  const funcDecls = root.descendantsOfType('function_declaration');
  for (const fn of funcDecls) {
    const nameNode = fn?.childForFieldName('name');
    if (nameNode) localDeclarations.add(nameNode.text);
  }
  const varDeclarators = root.descendantsOfType('variable_declarator');
  for (const vd of varDeclarators) {
    const nameNode = vd?.childForFieldName('name');
    if (nameNode) localDeclarations.add(nameNode.text);
  }

  // Common built-in functions to skip
  const builtins = new Set([
    'require', 'parseInt', 'parseFloat', 'isNaN', 'isFinite',
    'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval',
    'console', 'JSON', 'Math', 'Object', 'Array', 'String', 'Number',
    'Boolean', 'Date', 'Error', 'Promise', 'Map', 'Set', 'WeakMap',
    'WeakSet', 'Symbol', 'RegExp', 'Proxy', 'Reflect',
    'fetch', 'Buffer', 'process', 'URL', 'URLSearchParams',
    'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI',
    'atob', 'btoa', 'structuredClone', 'queueMicrotask',
    'describe', 'it', 'test', 'expect', 'beforeAll', 'afterAll',
    'beforeEach', 'afterEach', 'vi', 'jest',
    'alert', 'confirm', 'prompt',
  ]);

  const callExpressions = root.descendantsOfType('call_expression');

  for (const call of callExpressions) {
    if (!call) continue;
    const fnNode = call.childForFieldName('function');
    if (!fnNode) continue;

    // Only handle simple identifiers (not member expressions like a.b())
    if (fnNode.type !== 'identifier') continue;

    const fnName = fnNode.text;
    const line = call.startPosition.row + 1;

    // Skip builtins, imported names, and local declarations
    if (builtins.has(fnName)) continue;
    if (importedNames.has(fnName)) continue;
    if (localDeclarations.has(fnName)) continue;

    if (knownFunctionNames.has(fnName) || knownClassNames.has(fnName)) {
      results.push({
        checkId: 'fn-exists',
        severity,
        status: 'pass',
        file: filePath,
        line,
        message: `Function '${fnName}' exists in the codebase`,
      });
    } else {
      results.push({
        checkId: 'fn-exists',
        severity,
        status: 'fail',
        file: filePath,
        line,
        message: `Function '${fnName}' does not exist in the codebase`,
      });
    }
  }

  return results;
}
