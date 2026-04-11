/**
 * Check command — validate code against the knowledge graph.
 */

import { resolve, isAbsolute } from 'node:path';
import { loadGraphForQuery, warnIfStale } from '../query/engine.js';
import { loadConfig } from '../core/config.js';
import { runChecks } from '../check/checker.js';
import { formatTerminal, formatCI, formatJSON, summarize } from '../check/reporter.js';

export interface CheckActionOptions {
  diff?: string;
  ci?: boolean;
  fix?: boolean;
  json?: boolean;
  quiet?: boolean;
}

/**
 * CLI action handler for `kodegraf check [file]`.
 */
export async function checkAction(
  file: string | undefined,
  opts: CheckActionOptions,
): Promise<void> {
  const projectRoot = resolve(process.cwd());

  let graph;
  try {
    graph = loadGraphForQuery(projectRoot);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Error: ${message}`);
    process.exitCode = 1;
    return;
  }

  try {
    warnIfStale(graph);

    const config = loadConfig(projectRoot);

    const files: string[] = [];
    if (file) {
      files.push(isAbsolute(file) ? file : resolve(projectRoot, file));
    }

    const results = await runChecks(graph, config, {
      diff: opts.diff,
      fix: opts.fix,
      files,
      projectRoot,
    });

    // Output results
    if (opts.json) {
      const output = formatJSON(results);
      console.log(JSON.stringify(output, null, 2));
    } else if (opts.ci) {
      const ciOutput = formatCI(results);
      if (ciOutput) console.log(ciOutput);
    } else {
      const terminalOutput = formatTerminal(results, opts.quiet);
      if (terminalOutput) console.log(terminalOutput);
    }

    // Exit code: 1 if any error-severity checks failed
    const summary = summarize(results);
    if (summary.failed > 0) {
      process.exitCode = 1;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Error: ${message}`);
    process.exitCode = 1;
  } finally {
    graph.close();
  }
}
