/**
 * Build command — performs a full knowledge graph rebuild.
 */

import { resolve } from 'node:path';
import { loadConfig } from '../core/config.js';
import { buildGraph, type BuildResult } from '../extract/extractor.js';

export async function buildCommand(projectRoot: string): Promise<BuildResult> {
  const config = loadConfig(projectRoot);
  return buildGraph(projectRoot, config);
}

/**
 * CLI action handler for `kodegraf build`.
 */
export async function buildAction(): Promise<void> {
  const projectRoot = resolve(process.cwd());

  console.log('Building knowledge graph...');

  try {
    const result = await buildCommand(projectRoot);

    console.log('');
    console.log(`Build complete in ${result.durationMs}ms`);
    console.log(`  Files scanned:  ${result.totalFiles}`);
    console.log(`  Files parsed:   ${result.parsedFiles}`);
    console.log(`  Files skipped:  ${result.skippedFiles}`);
    console.log(`  Nodes:          ${result.totalNodes}`);
    console.log(`  Edges:          ${result.totalEdges}`);

    if (Object.keys(result.languageStats).length > 0) {
      console.log('  Languages:');
      for (const [lang, count] of Object.entries(result.languageStats)) {
        console.log(`    ${lang}: ${count} files`);
      }
    }

    if (result.commitHash) {
      console.log(`  Git commit:     ${result.commitHash.slice(0, 8)}`);
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Build failed: ${message}`);
    process.exitCode = 1;
  }
}
