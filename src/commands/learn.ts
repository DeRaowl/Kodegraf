/**
 * Learn command — manually record corrections for Claude's hallucinations.
 */

import { resolve, join } from 'node:path';
import { existsSync } from 'node:fs';
import { Graph } from '../core/graph.js';

/**
 * Store a manual correction: hallucinated value -> correct value.
 */
export function learnCorrection(projectRoot: string, hallucinatedValue: string, correctValue: string): void {
  const graph = openGraph(projectRoot);
  try {
    graph.addHallucination({
      hallucinatedValue,
      correctValue,
      source: 'manual',
    });
  } finally {
    graph.close();
  }
}

/**
 * List all stored corrections.
 */
export function learnList(projectRoot: string): { hallucinatedValue: string; correctValue: string; count: number; lastSeen: string; source: string }[] {
  const graph = openGraph(projectRoot);
  try {
    return graph.getTopHallucinations(100);
  } finally {
    graph.close();
  }
}

/**
 * Clear all stored corrections.
 */
export function learnClear(projectRoot: string): number {
  const graph = openGraph(projectRoot);
  try {
    const count = graph.getHallucinationCount();
    graph.clearHallucinations();
    return count;
  } finally {
    graph.close();
  }
}

/**
 * Expire corrections older than 30 days.
 */
export function learnExpire(projectRoot: string): { before: number; after: number } {
  const graph = openGraph(projectRoot);
  try {
    const before = graph.getHallucinationCount();
    graph.expireHallucinations(30);
    const after = graph.getHallucinationCount();
    return { before, after };
  } finally {
    graph.close();
  }
}

function openGraph(projectRoot: string): Graph {
  const dbPath = join(projectRoot, '.kodegraf', 'graph.db');
  if (!existsSync(dbPath)) {
    throw new Error('No graph database found. Run `kodegraf build` first.');
  }
  return new Graph(dbPath);
}

/**
 * CLI action handler for `kodegraf learn`.
 */
export async function learnAction(
  args: string[],
  opts: { list?: boolean; clear?: boolean; expire?: boolean },
): Promise<void> {
  const projectRoot = resolve(process.cwd());

  try {
    if (opts.list) {
      const corrections = learnList(projectRoot);
      if (corrections.length === 0) {
        console.log('No corrections stored yet.');
        return;
      }
      console.log('Stored corrections:');
      console.log('');
      console.log(
        'Count'.padEnd(8) +
        'Hallucinated'.padEnd(40) +
        'Correct'.padEnd(40) +
        'Source'.padEnd(10) +
        'Last seen'
      );
      console.log('-'.repeat(108));
      for (const row of corrections) {
        console.log(
          String(row.count).padEnd(8) +
          row.hallucinatedValue.slice(0, 38).padEnd(40) +
          row.correctValue.slice(0, 38).padEnd(40) +
          row.source.padEnd(10) +
          row.lastSeen.slice(0, 19)
        );
      }
      return;
    }

    if (opts.clear) {
      const removed = learnClear(projectRoot);
      console.log(`Cleared ${removed} correction(s).`);
      return;
    }

    if (opts.expire) {
      const { before, after } = learnExpire(projectRoot);
      const removed = before - after;
      console.log(`Expired ${removed} correction(s) older than 30 days. ${after} remaining.`);
      return;
    }

    // Positional args: learn <hallucinated> <correct>
    if (args.length < 2) {
      console.error('Usage: kodegraf learn <hallucinated_value> <correct_value>');
      console.error('       kodegraf learn --list');
      console.error('       kodegraf learn --clear');
      console.error('       kodegraf learn --expire');
      process.exitCode = 1;
      return;
    }

    const [hallucinatedValue, correctValue] = args;
    learnCorrection(projectRoot, hallucinatedValue, correctValue);
    console.log(`Learned: "${hallucinatedValue}" -> "${correctValue}"`);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Error: ${message}`);
    process.exitCode = 1;
  }
}
