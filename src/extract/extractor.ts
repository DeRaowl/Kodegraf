/**
 * Build pipeline orchestrator — wires walker → parser → extractor → graph store.
 *
 * Provides the `buildGraph` function that performs a full graph rebuild.
 */

import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { KodegrafConfig } from '../core/config.js';
import { walkFiles, filterByLanguages } from '../core/walker.js';
import { TreeSitterParser, getGrammarName } from './tree-sitter.js';
import { extractTypeScript } from './parsers/typescript.js';
import { Graph } from '../core/graph.js';
import { isGitRepo, getHeadCommit, getFileChangeCounts } from './git.js';
import { generateNodeId } from '../utils/hash.js';
import { detectFeatures } from './features.js';
import { mapTestCoverage } from './coverage.js';
import { computeRiskScores } from './risk.js';
import type { ExtractedNode, ExtractedEdge } from './types.js';
import { generateVault } from '../vault/generator.js';
import { generateRules, updateClaudemd } from '../intelligence/rules-generator.js';
import { writeToClaudeMemory } from '../intelligence/claude-memory.js';

// ── Build result type ───────────────────────────────────────────────

export interface BuildResult {
  totalFiles: number;
  parsedFiles: number;
  skippedFiles: number;
  totalNodes: number;
  totalEdges: number;
  languageStats: Record<string, number>;
  durationMs: number;
  commitHash: string | null;
}

// ── Supported extractor languages ───────────────────────────────────

/** Languages we can currently extract from. */
const EXTRACTABLE_LANGUAGES = new Set(['typescript', 'javascript']);

// ── Main build function ─────────────────────────────────────────────

/**
 * Perform a full graph build:
 * 1. Ensure .kodegraf/ directory exists
 * 2. Open graph database
 * 3. Clear existing data (full rebuild)
 * 4. Walk files matching config
 * 5. Parse and extract each file
 * 6. Batch write nodes + edges
 * 7. Enrich with git data (if available)
 * 8. Write build metadata
 */
export async function buildGraph(
  projectRoot: string,
  config: KodegrafConfig,
): Promise<BuildResult> {
  const startTime = Date.now();

  // 1. Ensure .kodegraf/ directory exists
  const kodegrafDir = join(projectRoot, '.kodegraf');
  if (!existsSync(kodegrafDir)) {
    mkdirSync(kodegrafDir, { recursive: true });
  }

  // 2. Open graph database
  const dbPath = join(kodegrafDir, 'graph.db');
  const graph = new Graph(dbPath);

  // 3. Clear graph tables only (preserves hallucinations and signal data)
  graph.clearGraph();

  // 4. Walk files using walker with config
  const allFiles = await walkFiles({
    projectRoot,
    scanConfig: config.scan,
  });

  // Filter to extractable languages
  const files = filterByLanguages(
    allFiles,
    allFiles
      .map((f) => f.language)
      .filter((l): l is string => l !== null && EXTRACTABLE_LANGUAGES.has(l)),
  );

  // 5. Initialize tree-sitter parser
  const tsParser = new TreeSitterParser();
  await tsParser.init();

  const allNodes: ExtractedNode[] = [];
  const allEdges: ExtractedEdge[] = [];
  const languageStats: Record<string, number> = {};
  let parsedFiles = 0;
  let skippedFiles = 0;

  // 6. For each file: parse and extract
  for (const file of files) {
    if (!file.language || !EXTRACTABLE_LANGUAGES.has(file.language)) {
      skippedFiles++;
      continue;
    }

    let source: string;
    try {
      source = readFileSync(file.filePath, 'utf-8');
    } catch {
      skippedFiles++;
      continue;
    }

    const tree = await tsParser.parse(source, file.language, file.filePath);
    if (!tree) {
      skippedFiles++;
      continue;
    }

    // Run the appropriate extractor
    let result: { nodes: ExtractedNode[]; edges: ExtractedEdge[] };
    if (file.language === 'typescript' || file.language === 'javascript') {
      result = extractTypeScript(tree, file.relativePath, source);
    } else {
      // Future: python extractor etc.
      skippedFiles++;
      continue;
    }

    allNodes.push(...result.nodes);
    allEdges.push(...result.edges);
    parsedFiles++;

    // Track language stats
    languageStats[file.language] = (languageStats[file.language] ?? 0) + 1;
  }

  // 7. Batch write all nodes + edges to graph
  graph.addNodes(allNodes);

  // Build a set of known node IDs so we can filter edges with dangling references
  const knownNodeIds = new Set<string>();
  for (const node of allNodes) {
    knownNodeIds.add(generateNodeId(node.type, node.qualifiedName));
  }

  // Filter edges: only keep those where both source and target exist
  const validEdges = allEdges.filter((edge) => {
    const sourceId = generateNodeId(edge.sourceType, edge.sourceQualifiedName);
    const targetId = generateNodeId(edge.targetType, edge.targetQualifiedName);
    return knownNodeIds.has(sourceId) && knownNodeIds.has(targetId);
  });

  graph.addEdges(validEdges);

  // 8. Run git analysis (if git available)
  let commitHash: string | null = null;
  if (isGitRepo(projectRoot)) {
    commitHash = getHeadCommit(projectRoot);

    // Get change counts for all parsed files
    const relativePaths = files.map((f) => f.relativePath);
    const changeCounts = getFileChangeCounts(projectRoot, relativePaths);

    // Update module nodes with change counts
    for (const [filePath, count] of changeCounts) {
      const moduleNodes = graph.getNodesByFile(filePath);
      for (const node of moduleNodes) {
        if (node.type === 'module') {
          graph.updateNodeMetadata(node.id, { change_count: count });
        }
      }
    }
  }

  // 9. Post-processing: feature detection, coverage mapping, risk scores
  detectFeatures(graph);
  mapTestCoverage(graph, config, projectRoot);
  computeRiskScores(graph);

  // 10. Write build_meta
  const now = new Date().toISOString();
  graph.setBuildMeta('build_timestamp', now);
  graph.setBuildMeta('graph_version', '1');
  graph.setBuildMeta('language_stats', JSON.stringify(languageStats));
  if (commitHash) {
    graph.setBuildMeta('commit_hash', commitHash);
  }

  // 11. Generate Obsidian vault
  const vaultOutputDir = join(projectRoot, config.vault?.output_dir ?? '.kodegraf/vault');
  generateVault(graph, vaultOutputDir, {
    includeMermaid: config.vault?.include_mermaid ?? true,
  });

  // 12. Generate CLAUDE.md rules (signal-aware) and Claude memory
  try {
    const { SignalStore } = await import('../signals/store.js');
    const { refreshRules } = await import('../signals/rule-engine.js');
    const signalStore = new SignalStore(graph.getDatabase());

    // Prune old signals (90 days)
    signalStore.pruneOldSignals(90);

    // refreshRules: expires stale rules, syncs with patterns, regenerates CLAUDE.md
    refreshRules(projectRoot, graph, signalStore);
  } catch {
    // Fall back to basic rules generation if signal modules fail
    try {
      const rulesContent = generateRules(projectRoot, graph);
      updateClaudemd(projectRoot, rulesContent);
    } catch {
      // Non-fatal: don't fail the build if rules generation fails
    }
  }

  try {
    writeToClaudeMemory(projectRoot, graph);
  } catch {
    // Non-fatal: don't fail the build if memory writing fails
  }

  // 13. Dispose parser, close graph, return stats
  tsParser.dispose();
  graph.close();

  const durationMs = Date.now() - startTime;

  return {
    totalFiles: allFiles.length,
    parsedFiles,
    skippedFiles,
    totalNodes: allNodes.length,
    totalEdges: validEdges.length,
    languageStats,
    durationMs,
    commitHash,
  };
}
