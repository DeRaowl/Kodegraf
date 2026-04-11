/**
 * Check reporter — formats check results for terminal, CI, and JSON output.
 */

import chalk from 'chalk';
import type { CheckResult, CheckOutput, CheckSummary } from './types.js';

/**
 * Summarize an array of check results into pass/fail/warning counts.
 */
export function summarize(results: CheckResult[]): CheckSummary {
  let passed = 0;
  let failed = 0;
  let warnings = 0;

  for (const r of results) {
    if (r.status === 'pass') {
      passed++;
    } else if (r.severity === 'warning' || r.severity === 'info') {
      warnings++;
    } else {
      failed++;
    }
  }

  return { passed, failed, warnings };
}

/**
 * Format results for terminal display with colored PASS/FAIL/WARN indicators.
 */
export function formatTerminal(results: CheckResult[], quiet: boolean = false): string {
  if (results.length === 0) {
    return quiet ? '' : chalk.green('  All checks passed.');
  }

  const lines: string[] = [];

  for (const r of results) {
    const loc = r.line ? `${r.file}:${r.line}` : r.file;

    if (r.status === 'pass') {
      if (!quiet) {
        lines.push(`  ${chalk.green('PASS')}  ${chalk.dim(r.checkId)}  ${loc}  ${r.message}`);
      }
    } else if (r.severity === 'error') {
      lines.push(`  ${chalk.red('FAIL')}  ${chalk.dim(r.checkId)}  ${loc}  ${r.message}`);
    } else {
      lines.push(`  ${chalk.yellow('WARN')}  ${chalk.dim(r.checkId)}  ${loc}  ${r.message}`);
    }

    if (r.suggestion) {
      lines.push(`        ${chalk.cyan(r.suggestion)}`);
    }
  }

  const summary = summarize(results);
  lines.push('');
  const summaryParts: string[] = [];
  if (summary.passed > 0) summaryParts.push(chalk.green(`${summary.passed} passed`));
  if (summary.failed > 0) summaryParts.push(chalk.red(`${summary.failed} failed`));
  if (summary.warnings > 0) summaryParts.push(chalk.yellow(`${summary.warnings} warnings`));
  lines.push(`  ${summaryParts.join(', ')}`);

  return lines.join('\n');
}

/**
 * Format results as GitHub Actions annotations.
 * Uses `::error` for error severity and `::warning` for warning/info severity.
 */
export function formatCI(results: CheckResult[]): string {
  const lines: string[] = [];

  for (const r of results) {
    if (r.status === 'pass') continue;

    const level = r.severity === 'error' ? 'error' : 'warning';
    const lineParam = r.line ? `,line=${r.line}` : '';
    const msg = r.suggestion ? `${r.message} ${r.suggestion}` : r.message;
    lines.push(`::${level} file=${r.file}${lineParam}::${msg}`);
  }

  return lines.join('\n');
}

/**
 * Format results as a JSON object with results array and summary.
 */
export function formatJSON(results: CheckResult[]): CheckOutput {
  return {
    results,
    summary: summarize(results),
  };
}
