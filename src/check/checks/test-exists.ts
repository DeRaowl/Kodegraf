/**
 * test-exists check — checks if a source file has a corresponding test file.
 */

import { existsSync } from 'node:fs';
import { dirname, basename, join } from 'node:path';
import type { Tree } from 'web-tree-sitter';
import type { Graph } from '../../core/graph.js';
import type { KodegrafConfig } from '../../core/config.js';
import type { CheckResult } from '../types.js';

/**
 * Check if a test file exists for the source file using config.test_mapping.patterns.
 * If no matching test file found on disk, report as INFO.
 */
export function checkTestExists(
  graph: Graph,
  filePath: string,
  tree: Tree,
  source: string,
  config: KodegrafConfig,
): CheckResult[] {
  const results: CheckResult[] = [];
  const severity = config.check.severity['test-exists'];

  // Skip test files themselves
  if (filePath.includes('.test.') || filePath.includes('.spec.') ||
      filePath.includes('__tests__')) {
    return results;
  }

  // Skip non-source files
  if (!filePath.match(/\.(ts|tsx|js|jsx)$/)) return results;

  const dir = dirname(filePath);
  const base = basename(filePath);
  const ext = base.match(/\.(ts|tsx|js|jsx)$/)?.[0] ?? '.ts';
  const nameWithoutExt = base.replace(/\.(ts|tsx|js|jsx)$/, '');

  // Common test file patterns to check
  const candidates: string[] = [];

  // Use config patterns if available
  const patterns = config.test_mapping.patterns;
  if (patterns.length > 0) {
    for (const pattern of patterns) {
      const testPath = pattern.test
        .replace('{name}', nameWithoutExt)
        .replace('{dir}', dir)
        .replace('{ext}', ext);
      candidates.push(testPath);
    }
  } else {
    // Default conventions: co-located and __tests__ directory
    candidates.push(join(dir, `${nameWithoutExt}.test${ext}`));
    candidates.push(join(dir, `${nameWithoutExt}.spec${ext}`));
    candidates.push(join(dir, '__tests__', `${nameWithoutExt}.test${ext}`));
    candidates.push(join(dir, '__tests__', `${nameWithoutExt}.spec${ext}`));
  }

  const hasTest = candidates.some(c => existsSync(c));

  // Also check if there's a test edge in the graph
  const graphHasTest = graph.getEdges({ type: 'tests' }).some(
    e => {
      const targetNode = graph.getNode(e.target_id);
      return targetNode?.file_path === filePath;
    },
  );

  if (!hasTest && !graphHasTest) {
    results.push({
      checkId: 'test-exists',
      severity,
      status: 'fail',
      file: filePath,
      message: `No test file found for '${filePath}'`,
    });
  }

  return results;
}
