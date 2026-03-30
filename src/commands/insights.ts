/**
 * Insights command — show session history, quality trends, active rules,
 * and top failure patterns.
 *
 * Part of Kodegraf's observability layer (Unit 9).
 */

import chalk from 'chalk';
import { resolve, join } from 'node:path';
import { Graph } from '../core/graph.js';
import { SignalStore, type SessionRow, type RuleRow } from '../signals/store.js';
import {
  computeScorecard,
  detectPatterns,
  getQualityTrend,
  getImprovementDelta,
  type FailurePattern,
  type QualityTrendPoint,
  type ImprovementDelta,
} from '../signals/analyzer.js';

// ── Constants ──────────────────────────────────────────────────────────

const MAX_ACTIVE_RULES = 15;
const SPARKLINE_CHARS = '▁▂▃▄▅▆▇█';

// ── Types ──────────────────────────────────────────────────────────────

export interface InsightsOptions {
  json?: boolean;
  sessions?: boolean;
  rules?: boolean;
}

export interface InsightsData {
  sessions: SessionRow[];
  qualityTrend: QualityTrendPoint[];
  improvementDelta: ImprovementDelta;
  failurePatterns: FailurePattern[];
  activeRules: RuleRow[];
  signalCounts: { sessions: number; checkSignals: number; rules: number };
}

// ── Helpers ────────────────────────────────────────────────────────────

function sparkline(values: number[]): string {
  if (values.length === 0) return '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  return values
    .map(v => {
      const idx = Math.round(((v - min) / range) * (SPARKLINE_CHARS.length - 1));
      return SPARKLINE_CHARS[idx];
    })
    .join('');
}

function qualityBar(score: number): string {
  const filled = Math.round(score * 4);
  return '\u2588'.repeat(filled);
}

function formatDate(isoDate: string | null): string {
  if (!isoDate) return '—';
  const d = new Date(isoDate);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, ' ')}`;
}

function truncateModel(model: string | null): string {
  if (!model) return '—';
  // Shorten common prefixes
  return model
    .replace('claude-', 'c-')
    .slice(0, 14);
}

function daysUntil(isoDate: string): number {
  const now = new Date();
  const target = new Date(isoDate);
  return Math.max(0, Math.ceil((target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)));
}

// ── Data collection ────────────────────────────────────────────────────

export function collectInsightsData(signalStore: SignalStore): InsightsData {
  const sessions = signalStore.getRecentSessions(10);

  // Ensure scorecards are computed for sessions without quality_score
  for (const session of sessions) {
    if (session.quality_score === null) {
      computeScorecard(signalStore, session.id);
    }
  }

  // Re-fetch sessions after scorecard computation may have updated them
  const updatedSessions = signalStore.getRecentSessions(10);
  const qualityTrend = getQualityTrend(signalStore);
  const improvementDelta = getImprovementDelta(signalStore);
  const failurePatterns = detectPatterns(signalStore);
  const activeRules = signalStore.getActiveRules();
  const signalCounts = signalStore.getSignalCounts();

  return {
    sessions: updatedSessions,
    qualityTrend,
    improvementDelta,
    failurePatterns,
    activeRules,
    signalCounts,
  };
}

// ── Terminal formatters ────────────────────────────────────────────────

function formatSessionsTable(sessions: SessionRow[]): string {
  const lines: string[] = [];
  lines.push(chalk.bold('Sessions (last 10)'));

  if (sessions.length === 0) {
    lines.push(chalk.dim('  No sessions recorded.'));
    return lines.join('\n');
  }

  // Table header
  lines.push(
    chalk.dim('┌─────────┬────────────────┬───────────┬──────────┬─────┐'),
  );
  lines.push(
    chalk.dim('│') +
      ' Date    ' +
      chalk.dim('│') +
      ' Model          ' +
      chalk.dim('│') +
      ' Quality   ' +
      chalk.dim('│') +
      ' CI       ' +
      chalk.dim('│') +
      ' #   ' +
      chalk.dim('│'),
  );
  lines.push(
    chalk.dim('├─────────┼────────────────┼───────────┼──────────┼─────┤'),
  );

  for (const s of sessions) {
    const date = formatDate(s.started_at).padEnd(7);
    const model = truncateModel(s.model).padEnd(14);
    const quality =
      s.quality_score !== null
        ? `${s.quality_score.toFixed(2)} ${qualityBar(s.quality_score)}`
        : '—';
    const qualityCol = quality.padEnd(9);
    const ci =
      s.ci_passed === null
        ? '—'.padEnd(8)
        : s.ci_passed === 1
          ? chalk.green('\u2713 passed').padEnd(8 + 10) // chalk adds invisible chars
          : chalk.red('\u2717 failed').padEnd(8 + 10);
    const checks = String(s.total_tool_calls).padEnd(3);

    // For CI column, handle chalk padding differently
    const ciStr = s.ci_passed === null
      ? '\u2014'.padEnd(8)
      : s.ci_passed === 1
        ? chalk.green('\u2713 passed')
        : chalk.red('\u2717 failed');

    lines.push(
      chalk.dim('│') +
        ` ${date} ` +
        chalk.dim('│') +
        ` ${model} ` +
        chalk.dim('│') +
        ` ${qualityCol} ` +
        chalk.dim('│') +
        ` ${ciStr.padEnd(8)} ` +
        chalk.dim('│') +
        ` ${checks} ` +
        chalk.dim('│'),
    );
  }

  lines.push(
    chalk.dim('└─────────┴────────────────┴───────────┴──────────┴─────┘'),
  );

  return lines.join('\n');
}

function formatTrend(trend: QualityTrendPoint[], delta: ImprovementDelta): string {
  if (trend.length <= 1) return '';

  const lines: string[] = [];
  lines.push('');
  lines.push(chalk.bold('Quality Trend'));

  const scores = trend.map(t => t.qualityScore);
  const spark = sparkline(scores);

  let deltaStr = '';
  if (delta.trend === 'improving') {
    deltaStr = chalk.green(` (improving +${Math.round(delta.deltaPercent)}%)`);
  } else if (delta.trend === 'declining') {
    deltaStr = chalk.red(` (declining ${Math.round(delta.deltaPercent)}%)`);
  } else if (delta.trend === 'stable') {
    deltaStr = chalk.dim(' (stable)');
  } else {
    deltaStr = chalk.dim(' (insufficient data)');
  }

  lines.push(spark + deltaStr);

  return lines.join('\n');
}

function formatPatterns(patterns: FailurePattern[]): string {
  if (patterns.length === 0) return '';

  const lines: string[] = [];
  lines.push('');
  lines.push(chalk.bold('Top Failure Patterns'));

  for (let i = 0; i < Math.min(patterns.length, 5); i++) {
    const p = patterns[i];
    lines.push(
      `${i + 1}. ${chalk.yellow(p.category)} (${p.count} occurrences, impact: ${p.impactScore.toFixed(1)})`,
    );
    if (p.exampleMessage) {
      lines.push(`   Example: ${chalk.dim(p.exampleMessage)}`);
    }
    if (p.affectedFiles.length > 0) {
      const shown = p.affectedFiles.slice(0, 2).join(', ');
      const extra = p.affectedFiles.length > 2 ? ` (+${p.affectedFiles.length - 2} more)` : '';
      lines.push(`   Files: ${shown}${extra}`);
    }
  }

  return lines.join('\n');
}

function formatRules(rules: RuleRow[]): string {
  if (rules.length === 0) return '';

  const lines: string[] = [];
  lines.push('');
  lines.push(chalk.bold(`Active Rules (${rules.length} of ${MAX_ACTIVE_RULES} max)`));

  for (const rule of rules) {
    const days = daysUntil(rule.expires_at);
    const expiry = days > 0 ? `expires in ${days}d` : 'expired';
    lines.push(
      `\u2022 ${rule.rule_text} ${chalk.dim(`(Seen ${rule.hit_count} times, ${expiry})`)}`,
    );
  }

  return lines.join('\n');
}

function formatSignalStats(counts: { sessions: number; checkSignals: number; rules: number }): string {
  return `\n${chalk.dim(`Signal Stats: ${counts.sessions} sessions, ${counts.checkSignals} check signals, ${counts.rules} rules`)}`;
}

// ── Detailed sub-views ─────────────────────────────────────────────────

function formatDetailedSessions(sessions: SessionRow[]): string {
  if (sessions.length === 0) {
    return 'No sessions recorded.';
  }

  const lines: string[] = [];
  lines.push(chalk.bold('Sessions (detailed)'));
  lines.push('');

  for (const s of sessions) {
    lines.push(chalk.bold(`Session: ${s.id}`));
    lines.push(`  Started:  ${s.started_at ?? '—'}`);
    lines.push(`  Ended:    ${s.ended_at ?? '—'}`);
    lines.push(`  Model:    ${s.model ?? '—'}`);
    lines.push(`  Quality:  ${s.quality_score !== null ? s.quality_score.toFixed(4) : '—'}`);
    lines.push(`  CI:       ${s.ci_passed === null ? '—' : s.ci_passed === 1 ? 'passed' : 'failed'}`);
    lines.push(`  Tokens:   ${s.total_input_tokens} in / ${s.total_output_tokens} out`);
    lines.push(`  Tools:    ${s.total_tool_calls}`);
    if (s.pr_number) lines.push(`  PR:       #${s.pr_number}`);
    lines.push('');
  }

  return lines.join('\n');
}

function formatDetailedRules(rules: RuleRow[]): string {
  if (rules.length === 0) {
    return 'No active rules.';
  }

  const lines: string[] = [];
  lines.push(chalk.bold('Active Rules (detailed)'));
  lines.push('');

  for (const r of rules) {
    lines.push(chalk.bold(`[${r.category}]`) + ` ${r.rule_text}`);
    lines.push(`  Hit count:  ${r.hit_count}`);
    lines.push(`  Created:    ${r.created_at}`);
    lines.push(`  Expires:    ${r.expires_at} (${daysUntil(r.expires_at)}d remaining)`);
    if (r.last_hit_at) lines.push(`  Last hit:   ${r.last_hit_at}`);
    if (r.source_pattern) lines.push(`  Source:     ${r.source_pattern}`);
    lines.push('');
  }

  return lines.join('\n');
}

// ── Main action ────────────────────────────────────────────────────────

export async function insightsAction(options: InsightsOptions): Promise<void> {
  const projectRoot = resolve(process.cwd());
  const dbPath = join(projectRoot, '.kodegraf', 'graph.db');

  let graph: Graph;
  try {
    graph = new Graph(dbPath);
  } catch {
    console.log('No sessions recorded. Start using Kodegraf with Claude Code to begin collecting data.');
    return;
  }

  let signalStore: SignalStore;
  try {
    signalStore = new SignalStore(graph.getDatabase());
  } catch {
    console.log('No sessions recorded. Start using Kodegraf with Claude Code to begin collecting data.');
    graph.close();
    return;
  }

  try {
    const data = collectInsightsData(signalStore);

    // Check if there is any data at all
    if (data.signalCounts.sessions === 0) {
      if (options.json) {
        console.log(JSON.stringify(data, null, 2));
      } else {
        console.log('No sessions recorded. Start using Kodegraf with Claude Code to begin collecting data.');
      }
      return;
    }

    // --json mode
    if (options.json) {
      console.log(JSON.stringify(data, null, 2));
      return;
    }

    // --sessions sub-view
    if (options.sessions) {
      console.log(formatDetailedSessions(data.sessions));
      return;
    }

    // --rules sub-view
    if (options.rules) {
      console.log(formatDetailedRules(data.activeRules));
      return;
    }

    // Default: full dashboard
    const output: string[] = [];
    output.push(chalk.bold('\ud83d\udcca Kodegraf Insights'));
    output.push(chalk.dim('\u2501'.repeat(18)));
    output.push('');
    output.push(formatSessionsTable(data.sessions));
    output.push(formatTrend(data.qualityTrend, data.improvementDelta));
    output.push(formatPatterns(data.failurePatterns));
    output.push(formatRules(data.activeRules));
    output.push(formatSignalStats(data.signalCounts));

    console.log(output.filter(Boolean).join('\n'));
  } finally {
    graph.close();
  }
}
