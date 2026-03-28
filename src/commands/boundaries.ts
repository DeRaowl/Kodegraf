/**
 * Boundaries command — CLI wrapper around detectBoundaryViolations.
 * Reports cross-cluster imports that violate boundary rules.
 */

import { resolve } from 'node:path';
import { loadGraphForQuery, warnIfStale } from '../query/engine.js';
import { loadConfig } from '../core/config.js';
import { detectBoundaryViolations } from '../extract/boundaries.js';
import { Formatter, type FormatterOptions } from '../utils/formatter.js';

export interface BoundariesOptions extends FormatterOptions {
  // No additional options for now
}

/**
 * CLI action handler for `kodegraf boundaries`.
 */
export async function boundariesAction(opts: BoundariesOptions): Promise<void> {
  const projectRoot = resolve(process.cwd());
  const fmt = new Formatter(opts);

  try {
    const graph = loadGraphForQuery(projectRoot);

    try {
      warnIfStale(graph);

      const config = loadConfig(projectRoot);
      const violations = detectBoundaryViolations(graph, config);

      if (opts.json) {
        const output = {
          violations: violations.map(v => ({
            source_file: v.sourcePath,
            target_file: v.targetPath,
            source_cluster: v.sourceCluster,
            target_cluster: v.targetCluster,
          })),
          total: violations.length,
        };
        fmt.raw(output);
        return;
      }

      fmt.heading('Boundary Violations');

      if (violations.length === 0) {
        fmt.success('No boundary violations found.');
        return;
      }

      const headers = ['Source File', 'Target File', 'Source Cluster', 'Target Cluster'];
      const rows = violations.map(v => [
        v.sourcePath,
        v.targetPath,
        v.sourceCluster,
        v.targetCluster,
      ]);

      fmt.table(headers, rows);

      if (!opts.quiet) {
        fmt.warning(`${violations.length} boundary violation${violations.length !== 1 ? 's' : ''} found.`);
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
