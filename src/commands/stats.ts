/**
 * Stats command — display knowledge graph health overview.
 */

import { resolve, join } from 'node:path';
import { existsSync } from 'node:fs';
import { Graph, type GraphStats } from '../core/graph.js';

export interface StatsOutput {
  stats: GraphStats;
  featureCount: number;
  buildTimestamp: string | null;
  commitHash: string | null;
  graphVersion: string | null;
}

export function getStats(projectRoot: string): StatsOutput {
  const dbPath = join(projectRoot, '.kodegraf', 'graph.db');
  if (!existsSync(dbPath)) {
    throw new Error('No graph database found. Run `kodegraf build` first.');
  }

  const graph = new Graph(dbPath);

  const stats = graph.getStats();
  const features = graph.getFeatures();
  const buildTimestamp = graph.getBuildMeta('build_timestamp') ?? null;
  const commitHash = graph.getBuildMeta('commit_hash') ?? null;
  const graphVersion = graph.getBuildMeta('graph_version') ?? null;

  graph.close();

  return {
    stats,
    featureCount: features.length,
    buildTimestamp,
    commitHash,
    graphVersion,
  };
}

/**
 * CLI action handler for `kodegraf stats`.
 */
export async function statsAction(opts: { json?: boolean }): Promise<void> {
  const projectRoot = resolve(process.cwd());

  try {
    const output = getStats(projectRoot);

    if (opts.json) {
      console.log(JSON.stringify(output, null, 2));
      return;
    }

    console.log('Kodegraf Graph Stats');
    console.log('====================');
    console.log('');

    console.log(`Total nodes:  ${output.stats.totalNodes}`);
    console.log(`Total edges:  ${output.stats.totalEdges}`);
    console.log(`Features:     ${output.featureCount}`);
    console.log('');

    if (Object.keys(output.stats.nodesByType).length > 0) {
      console.log('Nodes by type:');
      for (const [type, count] of Object.entries(output.stats.nodesByType)) {
        console.log(`  ${type.padEnd(15)} ${count}`);
      }
      console.log('');
    }

    if (Object.keys(output.stats.edgesByType).length > 0) {
      console.log('Edges by type:');
      for (const [type, count] of Object.entries(output.stats.edgesByType)) {
        console.log(`  ${type.padEnd(15)} ${count}`);
      }
      console.log('');
    }

    if (Object.keys(output.stats.languageDistribution).length > 0) {
      console.log('Language distribution:');
      for (const [lang, count] of Object.entries(output.stats.languageDistribution)) {
        console.log(`  ${lang.padEnd(15)} ${count} nodes`);
      }
      console.log('');
    }

    if (output.buildTimestamp) {
      console.log(`Last build:   ${output.buildTimestamp}`);
    }
    if (output.commitHash) {
      console.log(`Git commit:   ${output.commitHash.slice(0, 8)}`);
    }
    if (output.graphVersion) {
      console.log(`Graph version: ${output.graphVersion}`);
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Error: ${message}`);
    process.exitCode = 1;
  }
}
