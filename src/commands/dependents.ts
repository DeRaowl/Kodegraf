/**
 * Dependents command — show what depends on a file or symbol (incoming edges).
 */

import { resolve } from 'node:path';
import { loadGraphForQuery, warnIfStale, resolveTarget } from '../query/engine.js';
import { Formatter, type FormatterOptions } from '../utils/formatter.js';

export interface DependentsOptions extends FormatterOptions {
  // No additional options for now
}

/**
 * CLI action handler for `kodegraf dependents <target>`.
 */
export async function dependentsAction(target: string, opts: DependentsOptions): Promise<void> {
  const projectRoot = resolve(process.cwd());
  const fmt = new Formatter(opts);

  try {
    const graph = loadGraphForQuery(projectRoot);

    try {
      warnIfStale(graph);

      const node = resolveTarget(graph, target);
      const dependents = graph.getDependents(node.id);

      if (opts.json) {
        const output = {
          target: {
            name: node.name,
            type: node.type,
            file: node.file_path,
            qualified_name: node.qualified_name,
          },
          dependents: dependents.map(d => ({
            name: d.name,
            type: d.type,
            file: d.file_path,
            qualified_name: d.qualified_name,
          })),
        };
        fmt.raw(output);
        return;
      }

      fmt.heading(`Dependents of ${node.name} (${node.type})`);

      if (dependents.length === 0) {
        fmt.warning('No dependents found.');
        return;
      }

      const headers = ['Name', 'Type', 'File'];
      const rows = dependents.map(d => [d.name, d.type, d.file_path]);
      fmt.table(headers, rows);

      if (!opts.quiet) {
        fmt.success(`\n${dependents.length} dependent${dependents.length !== 1 ? 's' : ''} found.`);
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
