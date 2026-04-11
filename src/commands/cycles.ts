/**
 * Cycles command — CLI wrapper around detectCircularDeps.
 * Reports circular dependency chains in the import graph.
 */

import { resolve } from 'node:path';
import { loadGraphForQuery, warnIfStale } from '../query/engine.js';
import { detectCircularDeps } from '../extract/boundaries.js';
import { Formatter, type FormatterOptions } from '../utils/formatter.js';

export interface CyclesOptions extends FormatterOptions {
  // No additional options for now
}

/**
 * CLI action handler for `kodegraf cycles`.
 */
export async function cyclesAction(opts: CyclesOptions): Promise<void> {
  const projectRoot = resolve(process.cwd());
  const fmt = new Formatter(opts);

  try {
    const graph = loadGraphForQuery(projectRoot);

    try {
      warnIfStale(graph);

      const cycles = detectCircularDeps(graph);

      if (opts.json) {
        // Resolve node IDs to names for readability
        const resolvedCycles = cycles.map(cycle => {
          return cycle.map(nodeId => {
            const node = graph.getNode(nodeId);
            return node ? { name: node.name, file: node.file_path, id: nodeId } : { name: nodeId, file: '', id: nodeId };
          });
        });
        fmt.raw({ cycles: resolvedCycles, total: cycles.length });
        return;
      }

      fmt.heading('Circular Dependencies');

      if (cycles.length === 0) {
        fmt.success('No circular dependencies found.');
        return;
      }

      // Format each cycle as a path: A -> B -> C -> A
      for (let i = 0; i < cycles.length; i++) {
        const cycle = cycles[i];
        const names = cycle.map(nodeId => {
          const node = graph.getNode(nodeId);
          return node ? node.name : nodeId;
        });
        // Close the cycle by repeating the first node
        names.push(names[0]);
        const cyclePath = names.join(' -> ');

        if (opts.quiet) {
          console.log(cyclePath);
        } else {
          fmt.list([`Cycle ${i + 1}: ${cyclePath}`]);
        }
      }

      if (!opts.quiet) {
        fmt.warning(`\n${cycles.length} circular dependenc${cycles.length !== 1 ? 'ies' : 'y'} found.`);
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
