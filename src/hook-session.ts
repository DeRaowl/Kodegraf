/**
 * Hook entry point for Claude Code SessionStart hook and git post-commit hook.
 *
 * When a Claude Code session starts (or a commit is made):
 * 1. Checks if .kodegraf/graph.db exists
 * 2. If yes: rebuilds graph (incremental sync) + regenerates CLAUDE.md + updates Claude memory
 * 3. If no: outputs a hint to run `kodegraf init && kodegraf build`
 *
 * Always exits 0 — never crashes Claude Code's hook system.
 * Outputs JSON: { "systemMessage": "..." } for Claude Code to display.
 */

import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { loadConfig } from './core/config.js';
import { buildGraph } from './extract/extractor.js';

async function main(): Promise<void> {
  try {
    const projectRoot = process.cwd();
    const dbPath = join(projectRoot, '.kodegraf', 'graph.db');

    if (!existsSync(dbPath)) {
      // No graph — hint the user
      const output = {
        systemMessage: 'Kodegraf: no graph found. Run `kodegraf init && kodegraf build` to enable codebase intelligence.',
      };
      process.stdout.write(JSON.stringify(output));
      return;
    }

    // Graph exists — do a full rebuild (which now includes rules + memory)
    const config = loadConfig(projectRoot);
    const result = await buildGraph(projectRoot, config);

    const output = {
      systemMessage: `Kodegraf: graph synced (${result.parsedFiles} files, ${result.totalNodes} nodes, ${result.totalEdges} edges)`,
    };
    process.stdout.write(JSON.stringify(output));
  } catch {
    // Always exit 0 — never crash Claude Code's hook system
  }
}

main();
