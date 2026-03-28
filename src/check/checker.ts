/**
 * Check orchestrator — loads files, parses with tree-sitter, runs checks, collects results.
 */

import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { relative } from 'node:path';
import type { Graph } from '../core/graph.js';
import type { KodegrafConfig } from '../core/config.js';
import { detectLanguage } from '../core/language.js';
import { TreeSitterParser } from '../extract/tree-sitter.js';
import type { CheckResult } from './types.js';
import { parseDiff, isLineInChangedRange } from './diff.js';
import { checkImportExists } from './checks/import-exists.js';
import { checkExportExists } from './checks/export-exists.js';
import { checkFnExists } from './checks/fn-exists.js';
import { checkEnumValue } from './checks/enum-value.js';
import { checkModelName } from './checks/model-name.js';
import { checkFnSignature } from './checks/fn-signature.js';
import { checkTypeField } from './checks/type-field.js';
import { checkBoundary } from './checks/boundary.js';
import { checkTestExists } from './checks/test-exists.js';
import { checkEnvVar } from './checks/env-var.js';
import { checkDeprecated } from './checks/deprecated.js';
import { checkRouteHandler } from './checks/route-handler.js';

/**
 * Simple glob matcher for ignore patterns.
 * Supports `*` (any chars except `/`) and `**` (any chars including `/`).
 */
function matchGlob(filePath: string, pattern: string): boolean {
  // Escape regex special chars except * and ?
  let regex = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  // Replace ** with a placeholder, then * with non-slash match, then restore **
  regex = regex.replace(/\*\*/g, '{{GLOBSTAR}}');
  regex = regex.replace(/\*/g, '[^/]*');
  regex = regex.replace(/{{GLOBSTAR}}/g, '.*');
  regex = regex.replace(/\?/g, '[^/]');
  return new RegExp(`^${regex}$`).test(filePath);
}

export interface CheckerOptions {
  /** Git diff range — only check changed files/lines */
  diff?: string;
  /** Show fix suggestions */
  fix?: boolean;
  /** Specific files to check (if empty, uses diff or all) */
  files?: string[];
  /** Project root directory */
  projectRoot: string;
}

/**
 * All registered checks. Each is a pure function:
 * (graph, filePath, tree, source, config) => CheckResult[]
 */
const CHECKS = [
  checkImportExists,
  checkExportExists,
  checkFnExists,
  checkEnumValue,
  checkModelName,
  checkFnSignature,
  checkTypeField,
  checkBoundary,
  checkTestExists,
  checkEnvVar,
  checkDeprecated,
  checkRouteHandler,
];

/**
 * Run all enabled checks on the specified files.
 */
export async function runChecks(
  graph: Graph,
  config: KodegrafConfig,
  options: CheckerOptions,
): Promise<CheckResult[]> {
  const parser = new TreeSitterParser();
  await parser.init();

  try {
    let filesToCheck: string[] = [];
    let diffFiles: ReturnType<typeof parseDiff> = [];

    if (options.diff) {
      // Diff mode: parse git diff to get changed files and line ranges
      try {
        const diffOutput = execSync(
          `git diff --unified=0 ${options.diff}`,
          { cwd: options.projectRoot, stdio: 'pipe', encoding: 'utf-8' },
        );
        diffFiles = parseDiff(diffOutput);
        filesToCheck = diffFiles.map(f => f.filePath);
      } catch (err) {
        throw new Error(
          `Failed to run git diff: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    } else if (options.files && options.files.length > 0) {
      // Explicit files mode
      filesToCheck = options.files.map(f => {
        // Normalize to relative path from project root
        return relative(options.projectRoot, f) || f;
      });
    }

    // Filter out files matching ignore patterns
    const ignorePatterns = config.check.ignore;
    filesToCheck = filesToCheck.filter(f => {
      return !ignorePatterns.some(pattern => matchGlob(f, pattern));
    });

    // Only check TypeScript/JavaScript files
    filesToCheck = filesToCheck.filter(f => {
      const lang = detectLanguage(f);
      return lang === 'typescript' || lang === 'javascript';
    });

    const allResults: CheckResult[] = [];

    for (const filePath of filesToCheck) {
      let source: string;
      try {
        const absPath = filePath.startsWith('/')
          ? filePath
          : `${options.projectRoot}/${filePath}`;
        source = readFileSync(absPath, 'utf-8');
      } catch {
        // File doesn't exist or can't be read — skip
        continue;
      }

      const lang = detectLanguage(filePath);
      if (!lang) continue;

      const tree = await parser.parse(source, lang, filePath);
      if (!tree) continue;

      // Run each check
      for (const check of CHECKS) {
        const results = check(graph, filePath, tree, source, config);
        allResults.push(...results);
      }
    }

    // If diff mode, filter to only violations on changed lines
    let filteredResults = allResults;
    if (options.diff && diffFiles.length > 0) {
      filteredResults = allResults.filter(r => {
        if (r.line === undefined) return true; // Keep results without line info
        const diffFile = diffFiles.find(df => df.filePath === r.file);
        if (!diffFile) return false; // File not in diff
        return isLineInChangedRange(r.line, diffFile.addedRanges);
      });
    }

    // Sort by file then line
    filteredResults.sort((a, b) => {
      if (a.file !== b.file) return a.file.localeCompare(b.file);
      return (a.line ?? 0) - (b.line ?? 0);
    });

    return filteredResults;
  } finally {
    parser.dispose();
  }
}
