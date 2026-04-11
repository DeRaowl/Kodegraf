/**
 * Find command — search for symbols by name using FTS5 + fuzzy matching.
 */

import { resolve } from 'node:path';
import { loadGraphForQuery, warnIfStale, searchNodes } from '../query/engine.js';
import { Formatter, type FormatterOptions } from '../utils/formatter.js';

export interface FindOptions extends FormatterOptions {
  // No additional options for now
}

/**
 * CLI action handler for `kodegraf find <name>`.
 */
export async function findAction(name: string, opts: FindOptions): Promise<void> {
  const projectRoot = resolve(process.cwd());
  const fmt = new Formatter(opts);

  try {
    const graph = loadGraphForQuery(projectRoot);

    try {
      warnIfStale(graph);

      const results = searchNodes(graph, name);

      if (opts.json) {
        const output = results.map(node => ({
          name: node.name,
          type: node.type,
          file: node.file_path,
          visibility: node.visibility ?? 'internal',
          qualified_name: node.qualified_name,
        }));
        fmt.raw({ results: output });
        return;
      }

      if (results.length === 0) {
        fmt.warning(`No results found for "${name}".`);
        return;
      }

      fmt.heading(`Search results for "${name}"`);

      const headers = ['Name', 'Type', 'File', 'Visibility'];
      const rows = results.map(node => [
        node.name,
        node.type,
        node.file_path,
        node.visibility ?? 'internal',
      ]);

      fmt.table(headers, rows);

      if (!opts.quiet) {
        fmt.success(`\n${results.length} result${results.length !== 1 ? 's' : ''} found.`);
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
