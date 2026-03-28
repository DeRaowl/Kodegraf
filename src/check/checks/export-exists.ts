/**
 * export-exists check — verifies that named imports exist as exports in the target module.
 */

import type { Tree, Node as SyntaxNode } from 'web-tree-sitter';
import type { Graph } from '../../core/graph.js';
import type { KodegrafConfig } from '../../core/config.js';
import type { CheckResult } from '../types.js';
import { resolveImportSource } from '../../extract/parsers/typescript.js';

/**
 * For each named import `{ foo, bar } from './module'`, verify that the target
 * module has nodes with those names (exported symbols).
 */
export function checkExportExists(
  graph: Graph,
  filePath: string,
  tree: Tree,
  source: string,
  config: KodegrafConfig,
): CheckResult[] {
  const results: CheckResult[] = [];
  const severity = config.check.severity['export-exists'];
  const root = tree.rootNode;

  const importStatements = root.descendantsOfType('import_statement');

  for (const importNode of importStatements) {
    if (!importNode) continue;

    const sourceString = importNode.namedChildren.find(c => c?.type === 'string');
    if (!sourceString) continue;

    const rawSource = sourceString.text.replace(/^['"]|['"]$/g, '');

    // Skip external/bare imports
    if (!rawSource.startsWith('.') && !rawSource.startsWith('/')) {
      continue;
    }

    const resolved = resolveImportSource(sourceString.text, filePath);
    const line = importNode.startPosition.row + 1;

    // Find the import clause to get named imports
    const importClause = importNode.namedChildren.find(c => c?.type === 'import_clause');
    if (!importClause) continue;

    const namedImports = importClause.namedChildren.find(c => c?.type === 'named_imports');
    if (!namedImports) continue;

    // Get all nodes in the target module file
    // We need to check multiple possible file paths (with various extensions)
    const targetNodes = graph.getNodesByFile(resolved)
      .concat(graph.getNodesByFile(resolved + '.ts'))
      .concat(graph.getNodesByFile(resolved + '.tsx'))
      .concat(graph.getNodesByFile(resolved + '.js'))
      .concat(graph.getNodesByFile(resolved + '.jsx'));

    const exportedNames = new Set(
      targetNodes
        .filter(n => n.type !== 'module')
        .map(n => n.name)
    );

    const specifiers = namedImports.namedChildren.filter(
      (c): c is SyntaxNode => c !== null && c.type === 'import_specifier',
    );

    for (const spec of specifiers) {
      const nameNode = spec.childForFieldName('name');
      const name = nameNode?.text ?? spec.text;

      // Skip type-only imports (import type { X })
      // These are valid even if the type isn't in the graph
      const isTypeImport = importNode.children.some(
        c => c && !c.isNamed && c.type === 'type'
      );
      if (isTypeImport) continue;

      if (exportedNames.has(name)) {
        results.push({
          checkId: 'export-exists',
          severity,
          status: 'pass',
          file: filePath,
          line,
          message: `'${name}' exists in '${rawSource}'`,
        });
      } else if (targetNodes.length > 0) {
        // Only report failure if we found the target module but not the name
        // If module not found, import-exists check handles that
        const available = [...exportedNames].slice(0, 5);
        const suggestion = available.length > 0
          ? `Available exports: ${available.join(', ')}`
          : undefined;

        results.push({
          checkId: 'export-exists',
          severity,
          status: 'fail',
          file: filePath,
          line,
          message: `'${name}' is not exported from '${rawSource}'`,
          suggestion,
        });
      }
    }
  }

  return results;
}
