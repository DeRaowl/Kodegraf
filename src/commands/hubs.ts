/**
 * Hubs command — files with the most dependents (highest fan-in).
 * Shows top 10 modules sorted by incoming edge count.
 */

import { resolve } from 'node:path';
import { loadGraphForQuery, warnIfStale } from '../query/engine.js';
import { Formatter, type FormatterOptions } from '../utils/formatter.js';

export interface HubsOptions extends FormatterOptions {
  limit?: number;
}

/**
 * CLI action handler for `kodegraf hubs`.
 */
export async function hubsAction(opts: HubsOptions): Promise<void> {
  const projectRoot = resolve(process.cwd());
  const fmt = new Formatter(opts);

  try {
    const graph = loadGraphForQuery(projectRoot);

    try {
      warnIfStale(graph);

      const modules = graph.getNodesByType('module');
      const limit = opts.limit ?? 10;

      // Count incoming imports edges for each module
      const hubData = modules.map(mod => {
        const dependents = graph.getDependents(mod.id);
        return {
          node: mod,
          dependentCount: dependents.length,
        };
      });

      // Sort by dependent count descending
      hubData.sort((a, b) => b.dependentCount - a.dependentCount);

      const top = hubData.slice(0, limit);

      if (opts.json) {
        const output = {
          hubs: top.map(h => ({
            name: h.node.name,
            file: h.node.file_path,
            dependents: h.dependentCount,
            risk_score: h.node.risk_score,
            qualified_name: h.node.qualified_name,
          })),
        };
        fmt.raw(output);
        return;
      }

      fmt.heading('Hub Files (most dependents)');

      if (top.length === 0) {
        fmt.warning('No module nodes found.');
        return;
      }

      const headers = ['Rank', 'File', 'Dependents', 'Risk Score'];
      const rows = top.map((h, i) => [
        String(i + 1),
        h.node.file_path,
        String(h.dependentCount),
        h.node.risk_score.toFixed(2),
      ]);

      fmt.table(headers, rows);

      if (!opts.quiet) {
        fmt.success(`\nShowing top ${top.length} hub${top.length !== 1 ? 's' : ''}.`);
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
