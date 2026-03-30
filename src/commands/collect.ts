/**
 * Collect command — fetch CI and PR signals from GitHub via `gh` CLI.
 */

import { resolve, join } from 'node:path';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import chalk from 'chalk';
import { Graph } from '../core/graph.js';
import { SignalStore } from '../signals/store.js';
import {
  checkGhAvailability,
  fetchPrData,
  fetchRecentPrs,
  type PrData,
} from '../signals/github-collector.js';
import { getCurrentSessionId, encodeProjectRoot } from '../signals/session-detector.js';
import { parseSessionFile, type SessionMetadata } from '../signals/session-parser.js';

function prToSessionId(prNumber: number): string {
  return `gh-pr-${prNumber}`;
}

function storePr(store: SignalStore, pr: PrData, projectPath: string): void {
  const sessionId = prToSessionId(pr.number);

  // Check if session already exists — update it instead of inserting
  const existing = store.getSession(sessionId);
  if (existing) {
    store.updateSession(sessionId, {
      pr_number: pr.number,
      ci_passed: pr.ciPassed === null ? null : pr.ciPassed ? 1 : 0,
      ci_fix_cycles: pr.ciFixCycles,
      review_cycles: pr.reviewCycles,
      ended_at: pr.mergedAt,
    });
  } else {
    store.createSession({
      id: sessionId,
      project_path: projectPath,
      started_at: pr.createdAt,
      ended_at: pr.mergedAt,
      model: null,
      pr_number: pr.number,
      ci_passed: pr.ciPassed === null ? null : pr.ciPassed ? 1 : 0,
      ci_fix_cycles: pr.ciFixCycles,
      review_cycles: pr.reviewCycles,
      quality_score: null,
    });
  }
}

function formatPrSummary(pr: PrData): string {
  const status = pr.state === 'MERGED'
    ? chalk.green('MERGED')
    : pr.state === 'CLOSED'
      ? chalk.red('CLOSED')
      : chalk.yellow('OPEN');

  const ci = pr.ciPassed === null
    ? chalk.dim('no checks')
    : pr.ciPassed
      ? chalk.green('CI passed')
      : chalk.red('CI failed');

  const changes = chalk.dim(`+${pr.additions} -${pr.deletions}`);

  return `  PR #${pr.number} ${status} ${ci} ${changes} (${pr.ciFixCycles} fix cycles, ${pr.reviewCycles} review cycles)`;
}

// ── Session helpers ───────────────────────────────────────────────────

function findRecentSessionFiles(projectRoot: string, limit: number = 10): string[] {
  try {
    const encoded = encodeProjectRoot(projectRoot);
    const projectDir = join(homedir(), '.claude', 'projects', encoded);
    const entries = readdirSync(projectDir);
    const jsonlFiles = entries
      .filter(f => f.endsWith('.jsonl'))
      .map(f => join(projectDir, f));

    // Sort by filename (UUIDs are not time-ordered, but this gives a stable set)
    return jsonlFiles.slice(0, limit);
  } catch {
    return [];
  }
}

function storeSessionMetadata(
  store: SignalStore,
  meta: SessionMetadata,
  projectPath: string,
): void {
  const existing = store.getSession(meta.sessionId);
  if (existing) {
    store.updateSession(meta.sessionId, {
      model: meta.model,
      total_input_tokens: meta.totalInputTokens,
      total_output_tokens: meta.totalOutputTokens,
      total_tool_calls: meta.totalToolCalls,
      started_at: meta.startedAt,
      ended_at: meta.endedAt,
    });
  } else {
    store.createSession({
      id: meta.sessionId,
      project_path: projectPath,
      started_at: meta.startedAt,
      ended_at: meta.endedAt,
      model: meta.model,
      total_input_tokens: meta.totalInputTokens,
      total_output_tokens: meta.totalOutputTokens,
      total_tool_calls: meta.totalToolCalls,
      pr_number: null,
      ci_passed: null,
      quality_score: null,
    });
  }
}

function formatSessionSummary(meta: SessionMetadata): string {
  const model = meta.model ?? chalk.dim('unknown model');
  const tokens = chalk.dim(`${meta.totalInputTokens} in / ${meta.totalOutputTokens} out`);
  const tools = chalk.dim(`${meta.totalToolCalls} tool calls`);
  const duration = meta.duration !== null
    ? chalk.dim(`${Math.round(meta.duration / 60)}m`)
    : chalk.dim('unknown duration');

  return `  ${meta.sessionId} ${model} ${tokens} ${tools} ${duration}`;
}

// ── Main action ───────────────────────────────────────────────────────

export async function collectAction(
  options: { pr?: string; recent?: string; session?: string; sessions?: boolean; json?: boolean },
): Promise<void> {
  // 1. Open graph + signal store
  const projectRoot = resolve(process.cwd());
  const dbPath = join(projectRoot, '.kodegraf', 'graph.db');
  if (!existsSync(dbPath)) {
    console.error(chalk.red('No graph database found. Run `kodegraf build` first.'));
    process.exitCode = 1;
    return;
  }

  const graph = new Graph(dbPath);
  try {
    const store = new SignalStore(graph.getDatabase());

    // ── Sessions collection ─────────────────────────────────────
    if (options.sessions) {
      const sessionFiles = findRecentSessionFiles(projectRoot);

      if (sessionFiles.length === 0) {
        // Try current session as fallback
        const current = getCurrentSessionId(projectRoot);
        if (current.source === 'claude' && current.jsonlPath) {
          sessionFiles.push(current.jsonlPath);
        }
      }

      const parsed: SessionMetadata[] = [];
      for (const filePath of sessionFiles) {
        const meta = parseSessionFile(filePath);
        if (meta) {
          storeSessionMetadata(store, meta, projectRoot);
          parsed.push(meta);
        }
      }

      if (options.json) {
        console.log(JSON.stringify({ collected: parsed.length, sessions: parsed }, null, 2));
      } else {
        if (parsed.length === 0) {
          console.log(chalk.yellow('No Claude Code sessions found to collect.'));
        } else {
          console.log(chalk.green(`Collected ${parsed.length} session(s):\n`));
          for (const meta of parsed) {
            console.log(formatSessionSummary(meta));
          }
        }
      }
      return;
    }

    // ── PR collection (existing behavior) ────────────────────────
    const gh = checkGhAvailability();
    if (!gh.available) {
      console.error(chalk.red('GitHub CLI not available: ') + (gh.reason ?? 'unknown'));
      process.exitCode = 1;
      return;
    }

    const collected: PrData[] = [];

    if (options.pr) {
      const prNumber = parseInt(options.pr, 10);
      if (isNaN(prNumber)) {
        console.error(chalk.red('Invalid PR number: ') + options.pr);
        process.exitCode = 1;
        return;
      }

      const pr = fetchPrData(prNumber);
      if (!pr) {
        console.error(chalk.red(`Could not fetch PR #${prNumber}. Check that it exists.`));
        process.exitCode = 1;
        return;
      }

      // If --session is provided, link to existing session
      if (options.session) {
        const existing = store.getSession(options.session);
        if (existing) {
          store.updateSession(options.session, {
            pr_number: pr.number,
            ci_passed: pr.ciPassed === null ? null : pr.ciPassed ? 1 : 0,
            ci_fix_cycles: pr.ciFixCycles,
            review_cycles: pr.reviewCycles,
          });
          if (options.json) {
            console.log(JSON.stringify({ linked: { session: options.session, pr: pr.number } }));
          } else {
            console.log(chalk.green(`Linked PR #${pr.number} to session ${options.session}`));
          }
          return;
        } else {
          console.error(chalk.red(`Session ${options.session} not found.`));
          process.exitCode = 1;
          return;
        }
      }

      storePr(store, pr, projectRoot);
      collected.push(pr);
    } else {
      // Default: fetch recent PRs
      const limit = options.recent ? parseInt(options.recent, 10) : 5;
      const prs = fetchRecentPrs(isNaN(limit) ? 5 : limit);

      for (const pr of prs) {
        storePr(store, pr, projectRoot);
        collected.push(pr);
      }
    }

    // 4. Output
    if (options.json) {
      console.log(JSON.stringify({ collected: collected.length, prs: collected }, null, 2));
    } else {
      if (collected.length === 0) {
        console.log(chalk.yellow('No PRs found to collect.'));
      } else {
        console.log(chalk.green(`Collected ${collected.length} PR(s):\n`));
        for (const pr of collected) {
          console.log(formatPrSummary(pr));
        }
      }
    }
  } finally {
    graph.close();
  }
}
