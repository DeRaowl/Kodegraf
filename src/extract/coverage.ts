/**
 * Test coverage mapping: matches source files to test files using config patterns.
 */

import { existsSync } from 'node:fs';
import { join, dirname, basename, extname } from 'node:path';
import type { Graph } from '../core/graph.js';
import type { KodegrafConfig } from '../core/config.js';
import { generateNodeId } from '../utils/hash.js';

/**
 * Map test files to source files based on config patterns.
 * Creates `tests` edges from test module nodes to source module nodes.
 */
export function mapTestCoverage(
  graph: Graph,
  config: KodegrafConfig,
  projectRoot: string,
): void {
  const patterns = config.test_mapping?.patterns;
  if (!patterns || patterns.length === 0) return;

  const modules = graph.getNodesByType('module');
  if (modules.length === 0) return;

  // Build a map of file_path -> node for quick lookup
  const moduleByFile = new Map<string, { id: string; file_path: string }>();
  for (const mod of modules) {
    moduleByFile.set(mod.file_path, mod);
  }

  for (const mod of modules) {
    const filePath = mod.file_path;

    for (const pattern of patterns) {
      const testPath = applyPattern(filePath, pattern.source, pattern.test);
      if (!testPath) continue;

      // Check if test file exists on disk
      const absoluteTestPath = join(projectRoot, testPath);
      if (!existsSync(absoluteTestPath)) continue;

      // Find or reference test module node
      const testModule = moduleByFile.get(testPath);
      if (!testModule) continue;

      // Create a "tests" edge from test -> source
      try {
        graph.getDatabase().prepare(`
          INSERT OR IGNORE INTO edges (source_id, target_id, type, metadata, confidence)
          VALUES (?, ?, 'tests', '{}', 1.0)
        `).run(testModule.id, mod.id);
      } catch {
        // Ignore duplicate edge errors
      }
    }
  }
}

/**
 * Apply a pattern to extract {path} and {name} from a source file path,
 * then substitute them into the test pattern.
 *
 * Pattern format: "src/{path}/{name}.ts" -> "__tests__/{path}/{name}.spec.ts"
 */
export function applyPattern(
  filePath: string,
  sourcePattern: string,
  testPattern: string,
): string | null {
  // Normalize slashes
  const normalizedPath = filePath.replace(/\\/g, '/');
  const normalizedSource = sourcePattern.replace(/\\/g, '/');

  // Extract the regex from the source pattern
  // {path} matches one or more path segments, {name} matches a file name segment
  const regexStr = normalizedSource
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')  // escape regex special chars
    .replace(/\\\{path\\\}/g, '(?<path>.+)')
    .replace(/\\\{name\\\}/g, '(?<name>[^/]+)');

  const regex = new RegExp(`^${regexStr}$`);
  const match = normalizedPath.match(regex);
  if (!match?.groups) return null;

  const { path: pathVal, name: nameVal } = match.groups;

  // Substitute into test pattern
  let result = testPattern.replace(/\\/g, '/');
  if (pathVal !== undefined) result = result.replace('{path}', pathVal);
  if (nameVal !== undefined) result = result.replace('{name}', nameVal);

  return result;
}
