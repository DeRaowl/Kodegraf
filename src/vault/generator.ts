/**
 * Obsidian Vault Generator — produces a browsable markdown vault from the graph.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Graph, NodeRow, EdgeRow, FeatureRow, GraphStats } from '../core/graph.js';
import { toSlug, toVaultLink } from './slug.js';
import { qualifyName, findAmbiguousNames } from './backlinks.js';
import { logger } from '../utils/logger.js';

// ── Template helpers ────────────────────────────────────────────────

function frontmatter(fields: Record<string, unknown>): string {
  const lines = ['---'];
  for (const [key, value] of Object.entries(fields)) {
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) {
      lines.push(`${key}: [${value.join(', ')}]`);
    } else {
      lines.push(`${key}: ${value}`);
    }
  }
  lines.push('---');
  return lines.join('\n');
}

function riskBadge(riskScore: number, dependentCount: number): string {
  if (riskScore >= 0.7) {
    return `> HIGH RISK — ${dependentCount} dependents. Test before changing.`;
  }
  if (riskScore >= 0.4) {
    return `> MEDIUM RISK — ${dependentCount} dependents.`;
  }
  return '';
}

// ── Module card template ────────────────────────────────────────────

function renderModuleCard(
  node: NodeRow,
  exports: NodeRow[],
  importedFrom: NodeRow[],
  importedBy: NodeRow[],
  featureName: string | null,
  ambiguousNames: Set<string>,
): string {
  const meta = safeJsonParse(node.metadata);
  const slug = toSlug(node.file_path);
  const fileName = node.file_path.split('/').pop() ?? node.name;

  const fm = frontmatter({
    type: 'module',
    path: node.file_path,
    language: node.language,
    layer: node.layer,
    exports: exports.length,
    dependents: importedBy.length,
    dependencies: importedFrom.length,
    risk_score: node.risk_score,
    feature: featureName,
    last_modified: node.last_modified?.split('T')[0] ?? null,
  });

  const badge = riskBadge(node.risk_score, importedBy.length);
  const badgeSection = badge ? `\n${badge}\n` : '';

  // Exports table
  let exportsSection = '';
  if (exports.length > 0) {
    const rows = exports.map((e) => {
      const eMeta = safeJsonParse(e.metadata);
      const sig = formatSignature(e, eMeta);
      const displayName = qualifyName(e.name, e.type, ambiguousNames);
      return `| \`${e.name}\` | ${sig} | ${e.type} |`;
    });
    exportsSection = `\n## Exports\n\n| Symbol | Signature | Type |\n|---|---|---|\n${rows.join('\n')}\n`;
  }

  // Imports from
  let importsFromSection = '';
  if (importedFrom.length > 0) {
    const items = importedFrom.map((dep) => {
      if (dep.type === 'module') {
        const depSlug = toSlug(dep.file_path);
        return `- ${toVaultLink(depSlug)}`;
      }
      const name = qualifyName(dep.name, dep.type, ambiguousNames);
      return `- ${toVaultLink(name)}`;
    });
    importsFromSection = `\n## Imports from\n${items.join('\n')}\n`;
  }

  // Imported by
  let importedBySection = '';
  if (importedBy.length > 0) {
    const items = importedBy.map((dep) => {
      if (dep.type === 'module') {
        const depSlug = toSlug(dep.file_path);
        return `- ${toVaultLink(depSlug)}`;
      }
      const name = qualifyName(dep.name, dep.type, ambiguousNames);
      return `- ${toVaultLink(name)}`;
    });
    importedBySection = `\n## Imported by (${importedBy.length} files)\n${items.join('\n')}\n`;
  }

  // Feature
  let featureSection = '';
  if (featureName) {
    featureSection = `\n## Features\n- ${toVaultLink(featureName)}\n`;
  }

  return `${fm}
${badgeSection}
# ${fileName}
${exportsSection}${importsFromSection}${importedBySection}${featureSection}`;
}

// ── Type/interface card template ────────────────────────────────────

function renderTypeCard(node: NodeRow, ambiguousNames: Set<string>): string {
  const meta = safeJsonParse(node.metadata);
  const displayName = qualifyName(node.name, node.type, ambiguousNames);

  const fm = frontmatter({
    type: node.type,
    name: node.name,
    source: node.file_path,
    language: node.language,
  });

  let fieldsSection = '';
  const fields = meta.fields as Array<{ name: string; type: string }> | undefined;
  if (fields && fields.length > 0) {
    const rows = fields.map((f) => `| \`${f.name}\` | \`${f.type ?? 'unknown'}\` |`);
    fieldsSection = `\n## Fields\n\n| Field | Type |\n|---|---|\n${rows.join('\n')}\n`;
  }

  return `${fm}

# ${displayName}
${fieldsSection}
## Source\n- ${toVaultLink(toSlug(node.file_path))}
`;
}

// ── Enum card template ──────────────────────────────────────────────

function renderEnumCard(node: NodeRow, ambiguousNames: Set<string>): string {
  const meta = safeJsonParse(node.metadata);
  const displayName = qualifyName(node.name, node.type, ambiguousNames);

  const members = meta.members as Array<{ name: string; value?: string }> | undefined;
  const values = members?.map((m) => m.name) ?? [];

  const fm = frontmatter({
    type: 'enum',
    name: node.name,
    source: node.file_path,
    values,
  });

  let valuesSection = '';
  if (members && members.length > 0) {
    const rows = members.map(
      (m) => `| \`${m.name}\` | ${m.value !== undefined ? `\`${m.value}\`` : ''} |`,
    );
    valuesSection = `\n## Valid values\n\n| Value | Initializer |\n|---|---|\n${rows.join('\n')}\n`;
  }

  return `${fm}

# ${displayName}
${valuesSection}
## Source\n- ${toVaultLink(toSlug(node.file_path))}
`;
}

// ── Feature card template ───────────────────────────────────────────

function renderFeatureCard(
  feature: FeatureRow,
  memberModules: NodeRow[],
  edges: EdgeRow[],
  allNodes: Map<string, NodeRow>,
  includeMermaid: boolean,
): string {
  const fm = frontmatter({
    type: 'feature',
    name: feature.name,
    module_count: feature.module_count,
    detected_via: feature.detected_via,
  });

  // Core modules list
  const modulesList = memberModules
    .map((m) => `1. ${toVaultLink(toSlug(m.file_path))}`)
    .join('\n');

  // Mermaid diagram
  let mermaidSection = '';
  if (includeMermaid && memberModules.length > 0) {
    const memberIds = new Set(memberModules.map((m) => m.id));
    const relevantEdges = edges.filter(
      (e) => memberIds.has(e.source_id) && memberIds.has(e.target_id),
    );

    if (relevantEdges.length > 0) {
      const mermaidLines = ['```mermaid', 'graph TD'];
      const seen = new Set<string>();
      for (const edge of relevantEdges) {
        const src = allNodes.get(edge.source_id);
        const tgt = allNodes.get(edge.target_id);
        if (!src || !tgt) continue;
        const srcLabel = sanitizeMermaidId(toSlug(src.file_path));
        const tgtLabel = sanitizeMermaidId(toSlug(tgt.file_path));
        const key = `${srcLabel}->${tgtLabel}`;
        if (seen.has(key)) continue;
        seen.add(key);
        mermaidLines.push(`  ${srcLabel}[${toSlug(src.file_path)}] --> ${tgtLabel}[${toSlug(tgt.file_path)}]`);
      }
      mermaidLines.push('```');
      if (seen.size > 0) {
        mermaidSection = `\n## Dependency diagram\n\n${mermaidLines.join('\n')}\n`;
      }
    }
  }

  return `${fm}

# ${feature.name}

${feature.description ?? ''}

## Core modules
${modulesList}
${mermaidSection}`;
}

// ── README template ─────────────────────────────────────────────────

function renderReadme(stats: GraphStats, featureCount: number): string {
  const langList = Object.entries(stats.languageDistribution)
    .map(([lang, count]) => `- **${lang}**: ${count} nodes`)
    .join('\n');

  const typeList = Object.entries(stats.nodesByType)
    .map(([type, count]) => `- **${type}**: ${count}`)
    .join('\n');

  return `# Project Knowledge Graph

> Auto-generated by Kodegraf. Browse in Obsidian for the best experience.

## Stats

| Metric | Value |
|---|---|
| Total nodes | ${stats.totalNodes} |
| Total edges | ${stats.totalEdges} |
| Features | ${featureCount} |

## Nodes by type
${typeList}

## Languages
${langList}

## Quick links
- [[architecture]] — Module boundaries and dependency diagram
- [[hub-files]] — High-coupling risk files
- [[tests/coverage-map]] — Test coverage mapping
- [[tests/gaps]] — Untested files
`;
}

// ── Architecture template ───────────────────────────────────────────

function renderArchitecture(
  modules: NodeRow[],
  edges: EdgeRow[],
  allNodes: Map<string, NodeRow>,
  includeMermaid: boolean,
): string {
  // Group modules by layer
  const byLayer = new Map<string, NodeRow[]>();
  for (const mod of modules) {
    const layer = mod.layer ?? 'unknown';
    const list = byLayer.get(layer) ?? [];
    list.push(mod);
    byLayer.set(layer, list);
  }

  let layersSection = '';
  for (const [layer, mods] of byLayer) {
    layersSection += `\n### ${layer}\n`;
    for (const mod of mods) {
      layersSection += `- ${toVaultLink(toSlug(mod.file_path))}\n`;
    }
  }

  let mermaidSection = '';
  if (includeMermaid && modules.length > 0) {
    const moduleIds = new Set(modules.map((m) => m.id));
    // Only show import edges between modules
    const importEdges = edges.filter(
      (e) =>
        e.type === 'imports' &&
        moduleIds.has(e.source_id) &&
        moduleIds.has(e.target_id),
    );

    if (importEdges.length > 0) {
      const mermaidLines = ['```mermaid', 'graph TD'];
      const seen = new Set<string>();
      // Limit to first 50 edges for readability
      for (const edge of importEdges.slice(0, 50)) {
        const src = allNodes.get(edge.source_id);
        const tgt = allNodes.get(edge.target_id);
        if (!src || !tgt) continue;
        const srcId = sanitizeMermaidId(toSlug(src.file_path));
        const tgtId = sanitizeMermaidId(toSlug(tgt.file_path));
        const key = `${srcId}->${tgtId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        mermaidLines.push(`  ${srcId}[${toSlug(src.file_path)}] --> ${tgtId}[${toSlug(tgt.file_path)}]`);
      }
      mermaidLines.push('```');
      mermaidSection = `\n## Dependency diagram\n\n${mermaidLines.join('\n')}\n`;
    }
  }

  return `# Architecture

## Module boundaries
${layersSection}
${mermaidSection}`;
}

// ── Hub files template ──────────────────────────────────────────────

function renderHubFiles(
  modules: NodeRow[],
  graph: Graph,
): string {
  // Compute dependent counts
  const hubData: Array<{ node: NodeRow; dependentCount: number }> = [];
  for (const mod of modules) {
    const dependents = graph.getDependents(mod.id);
    hubData.push({ node: mod, dependentCount: dependents.length });
  }

  // Sort by dependent count descending, take top 20
  hubData.sort((a, b) => b.dependentCount - a.dependentCount);
  const top = hubData.slice(0, 20).filter((h) => h.dependentCount > 0);

  const rows = top.map(
    (h) =>
      `| ${toVaultLink(toSlug(h.node.file_path))} | ${h.dependentCount} | ${h.node.risk_score.toFixed(2)} | ${h.node.layer ?? 'unknown'} |`,
  );

  return `# Hub Files

> Files with the most dependents — high coupling risk.

| File | Dependents | Risk Score | Layer |
|---|---|---|---|
${rows.join('\n')}
`;
}

// ── Test coverage templates ─────────────────────────────────────────

function renderCoverageMap(
  modules: NodeRow[],
  graph: Graph,
): string {
  const rows: string[] = [];
  for (const mod of modules) {
    // Find test edges targeting this module
    const testEdges = graph.getEdges({ targetId: mod.id, type: 'tests' });
    if (testEdges.length === 0) continue;
    for (const edge of testEdges) {
      const testNode = graph.getNode(edge.source_id);
      if (!testNode) continue;
      rows.push(
        `| ${toVaultLink(toSlug(mod.file_path))} | ${toVaultLink(toSlug(testNode.file_path))} |`,
      );
    }
  }

  return `# Test Coverage Map

| Source | Test |
|---|---|
${rows.join('\n')}
`;
}

function renderTestGaps(
  modules: NodeRow[],
  graph: Graph,
): string {
  const untested: NodeRow[] = [];
  for (const mod of modules) {
    const testEdges = graph.getEdges({ targetId: mod.id, type: 'tests' });
    if (testEdges.length === 0) {
      untested.push(mod);
    }
  }

  if (untested.length === 0) {
    return `# Test Gaps\n\nAll modules have test coverage.\n`;
  }

  const items = untested.map(
    (mod) => `- ${toVaultLink(toSlug(mod.file_path))} (${mod.layer ?? 'unknown'})`,
  );

  return `# Test Gaps

> ${untested.length} modules without test coverage.

${items.join('\n')}
`;
}

// ── Helper functions ────────────────────────────────────────────────

function safeJsonParse(json: string): Record<string, any> {
  try {
    return JSON.parse(json);
  } catch {
    return {};
  }
}

function formatSignature(node: NodeRow, meta: Record<string, any>): string {
  if (node.type === 'function') {
    const params = (meta.params as Array<{ name: string; type?: string }>) ?? [];
    const paramStr = params.map((p) => `${p.name}: ${p.type ?? 'any'}`).join(', ');
    const ret = meta.returnType ?? 'void';
    const asyncPrefix = meta.async ? 'async ' : '';
    return `\`${asyncPrefix}(${paramStr}) -> ${ret}\``;
  }
  if (node.type === 'variable') {
    return meta.variableType ? `\`${meta.variableType}\`` : '';
  }
  return '';
}

function sanitizeMermaidId(slug: string): string {
  // Mermaid IDs can't contain dots or hyphens well, replace with underscores
  return slug.replace(/[^a-zA-Z0-9_]/g, '_');
}

// ── Main generator ──────────────────────────────────────────────────

export interface VaultGeneratorOptions {
  includeMermaid?: boolean;
}

export function generateVault(
  graph: Graph,
  outputDir: string,
  options: VaultGeneratorOptions = {},
): void {
  const includeMermaid = options.includeMermaid ?? true;

  logger.info('Generating Obsidian vault', { outputDir });

  // Create directory structure
  const dirs = [
    outputDir,
    join(outputDir, 'modules'),
    join(outputDir, 'types'),
    join(outputDir, 'enums'),
    join(outputDir, 'features'),
    join(outputDir, 'tests'),
  ];
  for (const dir of dirs) {
    mkdirSync(dir, { recursive: true });
  }

  // Query all data from graph
  const stats = graph.getStats();
  const features = graph.getFeatures();
  const allEdges = graph.getEdges();

  // Build a map of all nodes by ID for quick lookup
  const allNodesMap = new Map<string, NodeRow>();
  const modules = graph.getNodesByType('module');
  const types = [
    ...graph.getNodesByType('type'),
    ...graph.getNodesByType('interface'),
  ];
  const enums = graph.getNodesByType('enum');
  const functions = graph.getNodesByType('function');
  const classes = graph.getNodesByType('class');
  const variables = graph.getNodesByType('variable');

  const allNodesList = [...modules, ...types, ...enums, ...functions, ...classes, ...variables];
  for (const node of allNodesList) {
    allNodesMap.set(node.id, node);
  }

  // Build ambiguous name set for qualification
  const nameEntries = allNodesList.map((n) => ({ name: n.name, type: n.type }));
  const ambiguousNames = findAmbiguousNames(nameEntries);

  // Build known slugs set for backlinks
  const knownSlugs = new Set<string>();
  for (const mod of modules) {
    knownSlugs.add(toSlug(mod.file_path));
  }
  for (const t of types) {
    const name = qualifyName(t.name, t.type, ambiguousNames);
    knownSlugs.add(name);
  }
  for (const e of enums) {
    const name = qualifyName(e.name, e.type, ambiguousNames);
    knownSlugs.add(name);
  }
  for (const f of features) {
    knownSlugs.add(f.name);
  }

  // Generate module cards
  for (const mod of modules) {
    const containedNodes = allNodesList.filter((n) => {
      if (n.type === 'module') return false;
      // Check if this node is contained by this module via edges
      return n.file_path === mod.file_path;
    });

    const importedFrom = graph.getDependencies(mod.id);
    const importedBy = graph.getDependents(mod.id);

    const slug = toSlug(mod.file_path);
    const content = renderModuleCard(
      mod,
      containedNodes,
      importedFrom,
      importedBy,
      mod.feature_cluster,
      ambiguousNames,
    );
    writeFileSync(join(outputDir, 'modules', `${slug}.md`), content, 'utf-8');
  }

  logger.info('Generated module cards', { count: modules.length });

  // Generate type/interface cards
  for (const t of types) {
    const name = qualifyName(t.name, t.type, ambiguousNames);
    const content = renderTypeCard(t, ambiguousNames);
    writeFileSync(join(outputDir, 'types', `${name}.md`), content, 'utf-8');
  }

  logger.info('Generated type cards', { count: types.length });

  // Generate enum cards
  for (const e of enums) {
    const name = qualifyName(e.name, e.type, ambiguousNames);
    const content = renderEnumCard(e, ambiguousNames);
    writeFileSync(join(outputDir, 'enums', `${name}.md`), content, 'utf-8');
  }

  logger.info('Generated enum cards', { count: enums.length });

  // Generate feature cards
  for (const feature of features) {
    const memberModules = modules.filter((m) => m.feature_cluster === feature.name);
    const content = renderFeatureCard(
      feature,
      memberModules,
      allEdges,
      allNodesMap,
      includeMermaid,
    );
    writeFileSync(join(outputDir, 'features', `${feature.name}.md`), content, 'utf-8');
  }

  logger.info('Generated feature cards', { count: features.length });

  // Generate README
  const readmeContent = renderReadme(stats, features.length);
  writeFileSync(join(outputDir, 'README.md'), readmeContent, 'utf-8');

  // Generate architecture
  const archContent = renderArchitecture(modules, allEdges, allNodesMap, includeMermaid);
  writeFileSync(join(outputDir, 'architecture.md'), archContent, 'utf-8');

  // Generate hub-files
  const hubContent = renderHubFiles(modules, graph);
  writeFileSync(join(outputDir, 'hub-files.md'), hubContent, 'utf-8');

  // Generate test coverage map and gaps
  const coverageContent = renderCoverageMap(modules, graph);
  writeFileSync(join(outputDir, 'tests', 'coverage-map.md'), coverageContent, 'utf-8');

  const gapsContent = renderTestGaps(modules, graph);
  writeFileSync(join(outputDir, 'tests', 'gaps.md'), gapsContent, 'utf-8');

  logger.info('Vault generation complete', {
    modules: modules.length,
    types: types.length,
    enums: enums.length,
    features: features.length,
  });
}
