/**
 * Architecture map generator — produces a compact codebase summary
 * from graph data, suitable for injection into CLAUDE.md.
 *
 * Output is plain text (not markdown), kept under 20 lines.
 */

import type { Graph, NodeRow, EdgeRow } from '../core/graph.js';

/**
 * Generate a compact architecture map from graph data.
 * Returns a multi-line plain text string (15-20 lines max).
 */
export function generateArchitectureMap(graph: Graph): string {
  const lines: string[] = [];

  // 1. Overview line
  const stats = graph.getStats();
  const features = graph.getFeatures();
  const moduleCount = stats.nodesByType['module'] ?? 0;
  const totalSymbols = stats.totalNodes - moduleCount; // symbols = non-module nodes

  lines.push(
    `Codebase: ${moduleCount} files, ${totalSymbols} symbols, ${features.length} features`,
  );

  // 2. Tech stack from build_meta or language distribution
  const techStack = buildTechStack(graph, stats.languageDistribution);
  if (techStack) {
    lines.push(`Tech: ${techStack}`);
  }

  // 3. Features with file counts
  if (features.length > 0) {
    const featureSummaries = features
      .sort((a, b) => b.module_count - a.module_count)
      .map((f) => `${f.name} (${f.module_count} files)`)
      .join(', ');
    lines.push(`Features: ${featureSummaries}`);
  }

  // 4. Hub files — top 5 modules by incoming edge count (dependents)
  const hubFiles = findHubFiles(graph, 5);
  if (hubFiles.length > 0) {
    const hubSummaries = hubFiles
      .map((h) => `${h.name} (${h.dependentCount} deps)`)
      .join(', ');
    lines.push(`Hub files (change carefully): ${hubSummaries}`);
  }

  // 5. Dependency flow between features
  const depFlow = buildFeatureDependencyFlow(graph, features);
  if (depFlow.length > 0) {
    lines.push(`Dependencies: ${depFlow.join(', ')}`);
  }

  return lines.join('\n');
}

// ── Internal helpers ───────────────────────────────────────────────────

interface HubFile {
  name: string;
  dependentCount: number;
}

function findHubFiles(graph: Graph, limit: number): HubFile[] {
  const modules = graph.getNodesByType('module');
  if (modules.length === 0) return [];

  // Count incoming edges (dependents) for each module
  const importEdges = graph.getEdges({ type: 'imports' });

  const incomingCounts = new Map<string, number>();
  for (const edge of importEdges) {
    const count = incomingCounts.get(edge.target_id) ?? 0;
    incomingCounts.set(edge.target_id, count + 1);
  }

  // Build a map from module id to short name
  const moduleMap = new Map<string, NodeRow>();
  for (const mod of modules) {
    moduleMap.set(mod.id, mod);
  }

  // Sort by incoming count descending, take top N
  const ranked = [...incomingCounts.entries()]
    .filter(([id]) => moduleMap.has(id))
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit);

  return ranked.map(([id, count]) => {
    const mod = moduleMap.get(id)!;
    const shortName = extractShortName(mod.file_path);
    return { name: shortName, dependentCount: count };
  });
}

function extractShortName(filePath: string): string {
  const parts = filePath.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1];
}

function buildTechStack(
  graph: Graph,
  languageDistribution: Record<string, number>,
): string | null {
  // Try build_meta first
  const langStats = graph.getBuildMeta('language_stats');
  if (langStats) {
    try {
      const parsed = JSON.parse(langStats) as Record<string, number>;
      const entries = Object.entries(parsed).sort((a, b) => b[1] - a[1]);
      if (entries.length > 0) {
        return entries.map(([lang, count]) => `${lang} (${count})`).join(', ');
      }
    } catch {
      // Fall through to languageDistribution
    }
  }

  // Fall back to language distribution from stats
  const entries = Object.entries(languageDistribution).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) return null;

  return entries.map(([lang, count]) => `${lang} (${count} nodes)`).join(', ');
}

function buildFeatureDependencyFlow(
  graph: Graph,
  features: { id: string; name: string; primary_modules: string }[],
): string[] {
  if (features.length < 2) return [];

  const importEdges = graph.getEdges({ type: 'imports' });
  const modules = graph.getNodesByType('module');

  // Build module id -> feature name map
  const moduleFeatureMap = new Map<string, string>();
  for (const mod of modules) {
    if (mod.feature_cluster) {
      moduleFeatureMap.set(mod.id, mod.feature_cluster);
    }
  }

  // For each feature, find which other features it depends on
  const featureDeps = new Map<string, Set<string>>();
  for (const edge of importEdges) {
    const sourceFeature = moduleFeatureMap.get(edge.source_id);
    const targetFeature = moduleFeatureMap.get(edge.target_id);

    if (sourceFeature && targetFeature && sourceFeature !== targetFeature) {
      if (!featureDeps.has(sourceFeature)) {
        featureDeps.set(sourceFeature, new Set());
      }
      featureDeps.get(sourceFeature)!.add(targetFeature);
    }
  }

  // Format as "billing -> auth, dashboard -> auth + billing"
  const results: string[] = [];
  for (const [feature, deps] of featureDeps) {
    if (deps.size === 0) continue;
    const depList = [...deps].sort().join(' + ');
    results.push(`${feature} -> ${depList}`);
  }

  return results.sort();
}
