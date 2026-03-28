/**
 * Impact command — transitive impact analysis for a file or symbol.
 * Shows all files/symbols that would be affected if the target changes.
 */

import { resolve } from 'node:path';
import { loadGraphForQuery, warnIfStale, resolveTarget } from '../query/engine.js';
import { getTransitiveDependents } from '../query/traversal.js';
import { Formatter, type FormatterOptions } from '../utils/formatter.js';

export interface ImpactOptions extends FormatterOptions {
  depth?: number;
}

/**
 * CLI action handler for `kodegraf impact <target>`.
 */
export async function impactAction(target: string, opts: ImpactOptions): Promise<void> {
  const projectRoot = resolve(process.cwd());
  const fmt = new Formatter(opts);

  try {
    const graph = loadGraphForQuery(projectRoot);

    try {
      warnIfStale(graph);

      const node = resolveTarget(graph, target);
      const maxDepth = opts.depth ?? 10;
      const results = getTransitiveDependents(graph, node.id, maxDepth);

      if (opts.json) {
        const output = {
          target: {
            name: node.name,
            type: node.type,
            file: node.file_path,
            qualified_name: node.qualified_name,
          },
          impact: results.map(r => ({
            name: r.node.name,
            type: r.node.type,
            file: r.node.file_path,
            qualified_name: r.node.qualified_name,
            depth: r.depth,
          })),
          total_affected: results.length,
        };
        fmt.raw(output);
        return;
      }

      fmt.heading(`Impact analysis for ${node.name} (${node.type})`);

      if (results.length === 0) {
        fmt.warning('No transitive dependents found. This is a leaf node.');
        return;
      }

      // Build indented tree showing depth
      const children = results.map(r => {
        const indent = '  '.repeat(r.depth - 1);
        return `${indent}${r.node.name} (${r.node.type}) - ${r.node.file_path}`;
      });

      fmt.tree(node.name, children);

      if (!opts.quiet) {
        fmt.success(`\n${results.length} file${results.length !== 1 ? 's' : ''} affected.`);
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
