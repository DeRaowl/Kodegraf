/**
 * Layers command — group modules by architectural layer from config.
 * Matches file paths against config.layers glob patterns.
 */

import { resolve } from 'node:path';
import { loadGraphForQuery, warnIfStale } from '../query/engine.js';
import { loadConfig, type LayersConfig } from '../core/config.js';
import { Formatter, type FormatterOptions } from '../utils/formatter.js';

export interface LayersOptions extends FormatterOptions {
  // No additional options for now
}

/**
 * Simple glob pattern matching.
 * Supports:
 *   - `**` matches any path segments
 *   - `*` matches any characters within a single segment
 *   - `*.ext` matches files with that extension
 */
function matchesPattern(filePath: string, pattern: string): boolean {
  // Normalize path separators
  const normalized = filePath.replace(/\\/g, '/');

  // Convert glob to regex
  let regex = pattern
    .replace(/\./g, '\\.')        // escape dots
    .replace(/\*\*/g, '<<DBL>>') // placeholder for **
    .replace(/\*/g, '[^/]*')     // * matches within segment
    .replace(/<<DBL>>/g, '.*');  // ** matches across segments

  // Pattern should match anywhere in the path
  return new RegExp(`(^|/)${regex}$`).test(normalized);
}

/**
 * CLI action handler for `kodegraf layers`.
 */
export async function layersAction(opts: LayersOptions): Promise<void> {
  const projectRoot = resolve(process.cwd());
  const fmt = new Formatter(opts);

  try {
    const graph = loadGraphForQuery(projectRoot);

    try {
      warnIfStale(graph);

      const config = loadConfig(projectRoot);
      const modules = graph.getNodesByType('module');
      const layers = config.layers;

      const layerNames = Object.keys(layers) as (keyof LayersConfig)[];
      const grouped: Record<string, string[]> = {};
      const unassigned: string[] = [];

      for (const layerName of layerNames) {
        grouped[layerName] = [];
      }

      for (const mod of modules) {
        let assigned = false;
        for (const layerName of layerNames) {
          const patterns = layers[layerName];
          for (const pattern of patterns) {
            if (matchesPattern(mod.file_path, pattern)) {
              grouped[layerName].push(mod.file_path);
              assigned = true;
              break;
            }
          }
          if (assigned) break;
        }
        if (!assigned) {
          unassigned.push(mod.file_path);
        }
      }

      if (opts.json) {
        const output: Record<string, string[]> = { ...grouped };
        if (unassigned.length > 0) {
          output.unassigned = unassigned;
        }
        fmt.raw({ layers: output, total_modules: modules.length });
        return;
      }

      fmt.heading('Architecture Layers');

      for (const layerName of layerNames) {
        const files = grouped[layerName];
        if (files.length > 0) {
          fmt.tree(`${layerName} (${files.length})`, files);
        } else if (!opts.quiet) {
          fmt.tree(`${layerName} (0)`, ['(no modules)']);
        }
      }

      if (unassigned.length > 0) {
        fmt.tree(`unassigned (${unassigned.length})`, unassigned);
      }

      if (!opts.quiet) {
        fmt.success(`\n${modules.length} module${modules.length !== 1 ? 's' : ''} across ${layerNames.length} layers.`);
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
