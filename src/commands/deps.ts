/**
 * Deps command — show what a file or symbol depends on (outgoing edges).
 */

import { resolve } from 'node:path';
import { loadGraphForQuery, warnIfStale, resolveTarget } from '../query/engine.js';
import { Formatter, type FormatterOptions } from '../utils/formatter.js';

export interface DepsOptions extends FormatterOptions {
  tree?: boolean;
}

/**
 * CLI action handler for `kodegraf deps <target>`.
 */
export async function depsAction(target: string, opts: DepsOptions): Promise<void> {
  const projectRoot = resolve(process.cwd());
  const fmt = new Formatter(opts);

  try {
    const graph = loadGraphForQuery(projectRoot);

    try {
      warnIfStale(graph);

      const node = resolveTarget(graph, target);
      const deps = graph.getDependencies(node.id);

      if (opts.json) {
        const output = {
          target: {
            name: node.name,
            type: node.type,
            file: node.file_path,
            qualified_name: node.qualified_name,
          },
          dependencies: deps.map(d => ({
            name: d.name,
            type: d.type,
            file: d.file_path,
            qualified_name: d.qualified_name,
          })),
        };
        fmt.raw(output);
        return;
      }

      fmt.heading(`Dependencies of ${node.name} (${node.type})`);

      if (deps.length === 0) {
        fmt.warning('No dependencies found.');
        return;
      }

      if (opts.tree) {
        const children = deps.map(d => `${d.name} (${d.type}) - ${d.file_path}`);
        fmt.tree(node.name, children);
      } else {
        const headers = ['Name', 'Type', 'File'];
        const rows = deps.map(d => [d.name, d.type, d.file_path]);
        fmt.table(headers, rows);
      }

      if (!opts.quiet) {
        fmt.success(`\n${deps.length} dependenc${deps.length !== 1 ? 'ies' : 'y'} found.`);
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
