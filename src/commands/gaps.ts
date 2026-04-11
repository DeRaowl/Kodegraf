/**
 * Gaps command — files with no test coverage.
 * Shows modules without `tests` edges, sorted by risk score descending.
 */

import { resolve } from 'node:path';
import { loadGraphForQuery, warnIfStale } from '../query/engine.js';
import { Formatter, type FormatterOptions } from '../utils/formatter.js';

export interface GapsOptions extends FormatterOptions {
  // No additional options for now
}

/**
 * CLI action handler for `kodegraf gaps`.
 */
export async function gapsAction(opts: GapsOptions): Promise<void> {
  const projectRoot = resolve(process.cwd());
  const fmt = new Formatter(opts);

  try {
    const graph = loadGraphForQuery(projectRoot);

    try {
      warnIfStale(graph);

      const modules = graph.getNodesByType('module');

      // Find modules without any `tests` edges (neither as source nor target)
      const untested = modules.filter(mod => {
        const testEdgesAsSource = graph.getEdges({ sourceId: mod.id, type: 'tests' });
        const testEdgesAsTarget = graph.getEdges({ targetId: mod.id, type: 'tests' });
        return testEdgesAsSource.length === 0 && testEdgesAsTarget.length === 0;
      });

      // Sort by risk_score descending (highest-risk untested files first)
      untested.sort((a, b) => b.risk_score - a.risk_score);

      if (opts.json) {
        const output = {
          gaps: untested.map(mod => ({
            name: mod.name,
            file: mod.file_path,
            risk_score: mod.risk_score,
            qualified_name: mod.qualified_name,
          })),
          total: untested.length,
          total_modules: modules.length,
        };
        fmt.raw(output);
        return;
      }

      fmt.heading('Test Coverage Gaps');

      if (untested.length === 0) {
        fmt.success('All modules have test coverage!');
        return;
      }

      const headers = ['File', 'Risk Score', 'Layer'];
      const rows = untested.map(mod => [
        mod.file_path,
        mod.risk_score.toFixed(2),
        mod.layer ?? 'unknown',
      ]);

      fmt.table(headers, rows);

      if (!opts.quiet) {
        const pct = modules.length > 0
          ? ((modules.length - untested.length) / modules.length * 100).toFixed(1)
          : '0.0';
        fmt.warning(
          `${untested.length} of ${modules.length} modules have no tests (${pct}% covered).`
        );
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
