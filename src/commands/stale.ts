/**
 * Stale command — files not touched in a long time.
 * Filters module nodes where last_modified is older than config.git.stale_threshold_days.
 */

import { resolve } from 'node:path';
import { loadGraphForQuery, warnIfStale } from '../query/engine.js';
import { loadConfig } from '../core/config.js';
import { Formatter, type FormatterOptions } from '../utils/formatter.js';

export interface StaleOptions extends FormatterOptions {
  // No additional options for now
}

/**
 * CLI action handler for `kodegraf stale`.
 */
export async function staleAction(opts: StaleOptions): Promise<void> {
  const projectRoot = resolve(process.cwd());
  const fmt = new Formatter(opts);

  try {
    const graph = loadGraphForQuery(projectRoot);

    try {
      warnIfStale(graph);

      const config = loadConfig(projectRoot);
      const modules = graph.getNodesByType('module');
      const thresholdDays = config.git.stale_threshold_days;

      const now = Date.now();
      const thresholdMs = thresholdDays * 24 * 60 * 60 * 1000;
      const cutoff = now - thresholdMs;

      // Filter to stale modules
      const stale = modules.filter(mod => {
        if (!mod.last_modified) return false;
        const modTime = new Date(mod.last_modified).getTime();
        return modTime < cutoff;
      });

      // Sort oldest first
      stale.sort((a, b) => {
        const timeA = new Date(a.last_modified).getTime();
        const timeB = new Date(b.last_modified).getTime();
        return timeA - timeB;
      });

      if (opts.json) {
        const output = {
          threshold_days: thresholdDays,
          modules: stale.map(mod => ({
            name: mod.name,
            file: mod.file_path,
            last_modified: mod.last_modified,
            risk_score: mod.risk_score,
          })),
          total: stale.length,
        };
        fmt.raw(output);
        return;
      }

      fmt.heading(`Stale Files (not modified in ${thresholdDays}+ days)`);

      if (stale.length === 0) {
        fmt.success(`No files older than ${thresholdDays} days.`);
        return;
      }

      const headers = ['File', 'Last Modified', 'Risk Score'];
      const rows = stale.map(mod => [
        mod.file_path,
        formatDate(mod.last_modified),
        mod.risk_score.toFixed(2),
      ]);

      fmt.table(headers, rows);

      if (!opts.quiet) {
        fmt.warning(`\n${stale.length} stale file${stale.length !== 1 ? 's' : ''} found.`);
      }
    } finally {
      graph.close();
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    fmt.error(message);
    process.exitCode = 1;
  }
}

function formatDate(isoString: string): string {
  try {
    const date = new Date(isoString);
    return date.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return isoString;
  }
}
