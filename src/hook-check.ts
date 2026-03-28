/**
 * Hook entry point for Claude Code PostToolUse hook.
 *
 * Reads JSON from stdin, runs checks on the written file,
 * and outputs failure context to stdout for Claude.
 *
 * Always exits 0 — never crashes Claude Code's hook system.
 */

import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { Graph } from './core/graph.js';
import { loadConfig } from './core/config.js';
import { runChecks } from './check/checker.js';

async function main(): Promise<void> {
  try {
    // Read stdin
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
      chunks.push(chunk as Buffer);
    }
    const input = Buffer.concat(chunks).toString('utf-8').trim();

    if (!input) return;

    let parsed: any;
    try {
      parsed = JSON.parse(input);
    } catch {
      return; // Invalid JSON, exit silently
    }

    // Extract file path from hook payload
    const filePath =
      parsed?.tool_input?.file_path ??
      parsed?.tool_response?.filePath ??
      null;

    if (!filePath || typeof filePath !== 'string') return;

    // Find project root by looking for .kodegraf directory
    const projectRoot = process.cwd();
    const dbPath = join(projectRoot, '.kodegraf', 'graph.db');

    if (!existsSync(dbPath)) return; // No graph — exit silently

    const graph = new Graph(dbPath);

    try {
      const config = loadConfig(projectRoot);

      const results = await runChecks(graph, config, {
        files: [filePath],
        projectRoot,
      });

      // Filter to failures only
      const failures = results.filter((r) => r.status === 'fail');

      // Store failures as hallucinations
      for (const failure of failures) {
        if (failure.suggestion) {
          graph.addHallucination({
            hallucinatedValue: failure.message,
            correctValue: failure.suggestion,
            checkId: failure.checkId,
            filePath: failure.file,
            source: 'hook',
          });
        }
      }

      // Output failures to stdout for Claude
      if (failures.length > 0) {
        const failureLines = failures.map(
          (f) => `- FAIL: ${f.message}${f.suggestion ? `. ${f.suggestion}` : ''}`,
        );
        const output = {
          hookSpecificOutput: {
            additionalContext: `Kodegraf validation:\n${failureLines.join('\n')}`,
          },
        };
        process.stdout.write(JSON.stringify(output));
      }
      // If no failures, output nothing (don't add noise to Claude's context)
    } finally {
      graph.close();
    }
  } catch {
    // Always exit 0 — never crash Claude Code's hook system
  }
}

main();
