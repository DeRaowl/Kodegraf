/**
 * Coverage command — test coverage summary for the project or a specific feature.
 * Counts modules with/without `tests` edges.
 */

import { resolve } from 'node:path';
import { loadGraphForQuery, warnIfStale } from '../query/engine.js';
import { Formatter, type FormatterOptions } from '../utils/formatter.js';

export interface CoverageOptions extends FormatterOptions {
  // No additional options for now
}

/**
 * CLI action handler for `kodegraf coverage [feature]`.
 */
export async function coverageAction(feature: string | undefined, opts: CoverageOptions): Promise<void> {
  const projectRoot = resolve(process.cwd());
  const fmt = new Formatter(opts);

  try {
    const graph = loadGraphForQuery(projectRoot);

    try {
      warnIfStale(graph);

      let modules = graph.getNodesByType('module');

      // If feature specified, filter by feature_cluster
      if (feature) {
        modules = modules.filter(mod => mod.feature_cluster === feature);
        if (modules.length === 0) {
          if (opts.json) {
            fmt.raw({ error: `No modules found for feature "${feature}".` });
          } else {
            fmt.warning(`No modules found for feature "${feature}".`);
          }
          return;
        }
      }

      // Count modules with and without test edges
      let tested = 0;
      let untested = 0;
      const untestedModules: { name: string; file: string; risk_score: number }[] = [];

      for (const mod of modules) {
        const testEdgesAsSource = graph.getEdges({ sourceId: mod.id, type: 'tests' });
        const testEdgesAsTarget = graph.getEdges({ targetId: mod.id, type: 'tests' });
        if (testEdgesAsSource.length > 0 || testEdgesAsTarget.length > 0) {
          tested++;
        } else {
          untested++;
          untestedModules.push({
            name: mod.name,
            file: mod.file_path,
            risk_score: mod.risk_score,
          });
        }
      }

      const total = modules.length;
      const coveragePct = total > 0 ? (tested / total * 100) : 0;

      if (opts.json) {
        const output = {
          feature: feature ?? null,
          total_modules: total,
          tested,
          untested,
          coverage_percent: parseFloat(coveragePct.toFixed(1)),
          untested_modules: untestedModules,
        };
        fmt.raw(output);
        return;
      }

      const scope = feature ? `Feature: ${feature}` : 'Project';
      fmt.heading(`Test Coverage — ${scope}`);

      fmt.keyValue([
        ['Total modules', String(total)],
        ['Tested', String(tested)],
        ['Untested', String(untested)],
        ['Coverage', `${coveragePct.toFixed(1)}%`],
      ]);

      if (untestedModules.length > 0 && !opts.quiet) {
        // Sort untested by risk_score descending
        untestedModules.sort((a, b) => b.risk_score - a.risk_score);

        fmt.heading('Untested Modules (by risk)');
        const headers = ['File', 'Risk Score'];
        const rows = untestedModules.map(m => [
          m.file,
          m.risk_score.toFixed(2),
        ]);
        fmt.table(headers, rows);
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
