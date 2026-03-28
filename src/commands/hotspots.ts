/**
 * Hotspots command — most frequently changed files.
 * Sorts module nodes by change_count descending, shows top 10.
 */

import { resolve } from 'node:path';
import { loadGraphForQuery, warnIfStale } from '../query/engine.js';
import { Formatter, type FormatterOptions } from '../utils/formatter.js';

export interface HotspotsOptions extends FormatterOptions {
  limit?: number;
}

/**
 * CLI action handler for `kodegraf hotspots`.
 */
export async function hotspotsAction(opts: HotspotsOptions): Promise<void> {
  const projectRoot = resolve(process.cwd());
  const fmt = new Formatter(opts);

  try {
    const graph = loadGraphForQuery(projectRoot);

    try {
      warnIfStale(graph);

      const modules = graph.getNodesByType('module');
      const limit = opts.limit ?? 10;

      // Sort by change_count descending
      const sorted = [...modules].sort((a, b) => b.change_count - a.change_count);
      const top = sorted.slice(0, limit);

      if (opts.json) {
        const output = {
          hotspots: top.map(mod => ({
            name: mod.name,
            file: mod.file_path,
            change_count: mod.change_count,
            risk_score: mod.risk_score,
            last_modified: mod.last_modified,
          })),
        };
        fmt.raw(output);
        return;
      }

      fmt.heading('Hotspots (most frequently changed)');

      if (top.length === 0) {
        fmt.warning('No module nodes found.');
        return;
      }

      const headers = ['Rank', 'File', 'Changes', 'Risk Score'];
      const rows = top.map((mod, i) => [
        String(i + 1),
        mod.file_path,
        String(mod.change_count),
        mod.risk_score.toFixed(2),
      ]);

      fmt.table(headers, rows);

      if (!opts.quiet) {
        fmt.success(`\nShowing top ${top.length} hotspot${top.length !== 1 ? 's' : ''}.`);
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
