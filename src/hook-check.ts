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
import { SignalStore } from './signals/store.js';
import { getCurrentSessionId } from './signals/session-detector.js';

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

      // Store failures as hallucinations (backward compat)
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

      // Record check signals with session correlation
      try {
        const signalStore = new SignalStore(graph.getDatabase());
        const sessionInfo = getCurrentSessionId(projectRoot);

        // Ensure session exists
        if (!signalStore.getSession(sessionInfo.id)) {
          signalStore.createSession({
            id: sessionInfo.id,
            project_path: projectRoot,
            started_at: new Date().toISOString(),
            ended_at: null,
            model: null,
            pr_number: null,
            ci_passed: null,
            quality_score: null,
          });
        }

        if (failures.length > 0) {
          // Record each failure as a check_signal
          for (const failure of failures) {
            signalStore.addCheckSignal({
              session_id: sessionInfo.id,
              file_path: filePath,
              check_type: failure.checkId,
              severity: failure.severity,
              message: failure.message,
              suggestion: failure.suggestion ?? null,
              detected_at: new Date().toISOString(),
            });
          }

          // Record rule hits for matching failure categories
          try {
            const { recordRuleHit } = await import('./signals/rule-engine.js');
            for (const failure of failures) {
              recordRuleHit(signalStore, failure.checkId);
            }
          } catch {
            // Rule hit recording must never crash the hook
          }
        } else {
          // No failures — check if prior failures exist for self-correction detection
          signalStore.markSelfCorrected(sessionInfo.id, filePath);
        }
      } catch {
        // Signal collection must never crash the hook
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
