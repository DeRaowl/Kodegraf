/**
 * Recent command — show recently modified files.
 * Filters module nodes by last_modified within config.git.recent_window_days.
 */

import { resolve } from 'node:path';
import { loadGraphForQuery, warnIfStale } from '../query/engine.js';
import { loadConfig } from '../core/config.js';
import { Formatter, type FormatterOptions } from '../utils/formatter.js';

export interface RecentOptions extends FormatterOptions {
  since?: string;
}

/**
 * CLI action handler for `kodegraf recent`.
 */
export async function recentAction(opts: RecentOptions): Promise<void> {
  const projectRoot = resolve(process.cwd());
  const fmt = new Formatter(opts);

  try {
    const graph = loadGraphForQuery(projectRoot);

    try {
      warnIfStale(graph);

      const config = loadConfig(projectRoot);
      const modules = graph.getNodesByType('module');
      const windowDays = config.git.recent_window_days;

      const now = Date.now();
      const windowMs = windowDays * 24 * 60 * 60 * 1000;
      const cutoff = now - windowMs;

      // Filter to recently modified modules
      const recent = modules.filter(mod => {
        if (!mod.last_modified) return false;
        const modTime = new Date(mod.last_modified).getTime();
        return modTime >= cutoff;
      });

      // Sort by last_modified descending (newest first)
      recent.sort((a, b) => {
        const timeA = new Date(a.last_modified).getTime();
        const timeB = new Date(b.last_modified).getTime();
        return timeB - timeA;
      });

      if (opts.json) {
        const output = {
          window_days: windowDays,
          modules: recent.map(mod => ({
            name: mod.name,
            file: mod.file_path,
            last_modified: mod.last_modified,
            change_count: mod.change_count,
          })),
          total: recent.length,
        };
        fmt.raw(output);
        return;
      }

      fmt.heading(`Recently Modified (last ${windowDays} days)`);

      if (recent.length === 0) {
        fmt.warning(`No modules modified in the last ${windowDays} days.`);
        return;
      }

      const headers = ['File', 'Last Modified', 'Changes'];
      const rows = recent.map(mod => [
        mod.file_path,
        formatDate(mod.last_modified),
        String(mod.change_count),
      ]);

      fmt.table(headers, rows);

      if (!opts.quiet) {
        fmt.success(`\n${recent.length} file${recent.length !== 1 ? 's' : ''} modified recently.`);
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
