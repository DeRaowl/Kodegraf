/**
 * import-exists check — verifies that import paths resolve to known modules in the graph.
 */

import type { Tree } from 'web-tree-sitter';
import type { Graph } from '../../core/graph.js';
import type { KodegrafConfig } from '../../core/config.js';
import type { CheckResult } from '../types.js';
import { resolveImportSource } from '../../extract/parsers/typescript.js';
import { generateNodeId } from '../../utils/hash.js';

/**
 * For each import statement in the AST, verify the import source resolves
 * to a module node in the graph.
 */
export function checkImportExists(
  graph: Graph,
  filePath: string,
  tree: Tree,
  source: string,
  config: KodegrafConfig,
): CheckResult[] {
  const results: CheckResult[] = [];
  const severity = config.check.severity['import-exists'];
  const root = tree.rootNode;

  const importStatements = root.descendantsOfType('import_statement');

  for (const importNode of importStatements) {
    if (!importNode) continue;

    const sourceString = importNode.namedChildren.find(c => c?.type === 'string');
    if (!sourceString) continue;

    const rawSource = sourceString.text.replace(/^['"]|['"]$/g, '');

    // Skip external/bare imports (not relative paths)
    if (!rawSource.startsWith('.') && !rawSource.startsWith('/')) {
      continue;
    }

    const resolved = resolveImportSource(sourceString.text, filePath);
    const line = importNode.startPosition.row + 1;

    // Try the resolved path as-is, and with common extensions
    // The graph stores module nodes with the original file extension (e.g., 'src/auth.ts')
    // but resolveImportSource strips extensions (e.g., 'src/auth')
    const candidates = [
      resolved,
      `${resolved}.ts`,
      `${resolved}.tsx`,
      `${resolved}.js`,
      `${resolved}.jsx`,
      `${resolved}/index.ts`,
      `${resolved}/index.js`,
    ];

    const moduleNode = candidates
      .map(c => graph.getNode(generateNodeId('module', c)))
      .find(n => n !== undefined);

    if (moduleNode) {
      results.push({
        checkId: 'import-exists',
        severity,
        status: 'pass',
        file: filePath,
        line,
        message: `Import '${rawSource}' resolves to known module`,
      });
    } else {
      results.push({
        checkId: 'import-exists',
        severity,
        status: 'fail',
        file: filePath,
        line,
        message: `Import path '${rawSource}' does not resolve to a known module`,
      });
    }
  }

  return results;
}
