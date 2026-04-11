/**
 * Convention detection — analyzes graph node metadata to detect
 * consistent coding conventions across the codebase.
 *
 * Only reports conventions with >= 80% consistency.
 */

import type { Graph, NodeRow } from '../core/graph.js';

// ── Types ──────────────────────────────────────────────────────────────

export interface Convention {
  name: string;        // e.g., "Function naming"
  pattern: string;     // e.g., "camelCase"
  consistency: number; // 0.0-1.0
  example: string;     // e.g., "requireAuth, createSession"
}

// ── Naming pattern matchers ────────────────────────────────────────────

const CAMEL_CASE_RE = /^[a-z][a-zA-Z0-9]*$/;
const PASCAL_CASE_RE = /^[A-Z][a-zA-Z0-9]*$/;
const UPPER_SNAKE_CASE_RE = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/;
const KEBAB_CASE_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

function isCamelCase(name: string): boolean {
  return CAMEL_CASE_RE.test(name);
}

function isPascalCase(name: string): boolean {
  return PASCAL_CASE_RE.test(name);
}

function isUpperSnakeCase(name: string): boolean {
  return UPPER_SNAKE_CASE_RE.test(name);
}

function isKebabCase(name: string): boolean {
  return KEBAB_CASE_RE.test(name);
}

// ── Threshold ──────────────────────────────────────────────────────────

const CONSISTENCY_THRESHOLD = 0.8;

// ── Main detection ─────────────────────────────────────────────────────

/**
 * Detect coding conventions by querying graph node metadata.
 * Returns only conventions with consistency >= 80%.
 */
export function detectConventions(graph: Graph): Convention[] {
  const conventions: Convention[] = [];

  conventions.push(...detectFunctionNaming(graph));
  conventions.push(...detectClassNaming(graph));
  conventions.push(...detectConstantNaming(graph));
  conventions.push(...detectExportStyle(graph));
  conventions.push(...detectAsyncUsage(graph));
  conventions.push(...detectVisibility(graph));
  conventions.push(...detectFileNaming(graph));

  return conventions;
}

// ── Individual detectors ───────────────────────────────────────────────

function detectFunctionNaming(graph: Graph): Convention[] {
  const functions = graph.getNodesByType('function');
  if (functions.length < 2) return [];

  const camelCount = functions.filter((f) => isCamelCase(f.name)).length;
  const consistency = camelCount / functions.length;

  if (consistency < CONSISTENCY_THRESHOLD) return [];

  const examples = functions
    .filter((f) => isCamelCase(f.name))
    .slice(0, 2)
    .map((f) => f.name)
    .join(', ');

  return [{
    name: 'Function naming',
    pattern: 'camelCase',
    consistency,
    example: examples,
  }];
}

function detectClassNaming(graph: Graph): Convention[] {
  const classes = graph.getNodesByType('class');
  if (classes.length < 2) return [];

  const pascalCount = classes.filter((c) => isPascalCase(c.name)).length;
  const consistency = pascalCount / classes.length;

  if (consistency < CONSISTENCY_THRESHOLD) return [];

  const examples = classes
    .filter((c) => isPascalCase(c.name))
    .slice(0, 2)
    .map((c) => c.name)
    .join(', ');

  return [{
    name: 'Class naming',
    pattern: 'PascalCase',
    consistency,
    example: examples,
  }];
}

function detectConstantNaming(graph: Graph): Convention[] {
  const constants = graph.getNodesByType('constant');
  if (constants.length < 2) return [];

  const upperSnakeCount = constants.filter((c) => isUpperSnakeCase(c.name)).length;
  const camelCount = constants.filter((c) => isCamelCase(c.name)).length;

  const upperSnakeConsistency = upperSnakeCount / constants.length;
  const camelConsistency = camelCount / constants.length;

  const results: Convention[] = [];

  if (upperSnakeConsistency >= CONSISTENCY_THRESHOLD) {
    const examples = constants
      .filter((c) => isUpperSnakeCase(c.name))
      .slice(0, 2)
      .map((c) => c.name)
      .join(', ');
    results.push({
      name: 'Constant naming',
      pattern: 'UPPER_SNAKE_CASE',
      consistency: upperSnakeConsistency,
      example: examples,
    });
  } else if (camelConsistency >= CONSISTENCY_THRESHOLD) {
    const examples = constants
      .filter((c) => isCamelCase(c.name))
      .slice(0, 2)
      .map((c) => c.name)
      .join(', ');
    results.push({
      name: 'Constant naming',
      pattern: 'camelCase',
      consistency: camelConsistency,
      example: examples,
    });
  }

  return results;
}

function detectExportStyle(graph: Graph): Convention[] {
  const modules = graph.getNodesByType('module');
  if (modules.length < 2) return [];

  // Count modules that have named exports vs default exports
  // by looking at the edges — export edges with metadata
  const edges = graph.getEdges({ type: 'exports' });

  // Also count visibility='export' on non-module nodes as named exports
  const allNodes = [
    ...graph.getNodesByType('function'),
    ...graph.getNodesByType('class'),
    ...graph.getNodesByType('interface'),
    ...graph.getNodesByType('type'),
    ...graph.getNodesByType('enum'),
    ...graph.getNodesByType('constant'),
  ];

  const namedExportCount = allNodes.filter((n) => n.visibility === 'export').length;
  const privateCount = allNodes.filter((n) => n.visibility === 'private').length;
  const totalDeclarations = namedExportCount + privateCount;

  if (totalDeclarations < 2) return [];

  // Check for default export edges
  const defaultExportEdges = edges.filter((e) => {
    const meta = JSON.parse(e.metadata || '{}');
    return meta.name === 'default';
  });

  // Modules with at least one named export
  const modulesWithNamedExports = new Set(
    allNodes.filter((n) => n.visibility === 'export').map((n) => n.file_path),
  );
  const modulesWithDefaultExports = new Set<string>();
  for (const edge of defaultExportEdges) {
    // source_id is from the module doing the export
    const sourceNode = graph.getNode(edge.source_id);
    if (sourceNode) modulesWithDefaultExports.add(sourceNode.file_path);
  }

  const namedOnlyModules = [...modulesWithNamedExports].filter(
    (m) => !modulesWithDefaultExports.has(m),
  ).length;
  const totalModulesWithExports = new Set([
    ...modulesWithNamedExports,
    ...modulesWithDefaultExports,
  ]).size;

  if (totalModulesWithExports < 2) return [];

  const namedConsistency = namedOnlyModules / totalModulesWithExports;

  if (namedConsistency >= CONSISTENCY_THRESHOLD) {
    return [{
      name: 'Export style',
      pattern: 'named exports',
      consistency: namedConsistency,
      example: `${namedOnlyModules} of ${totalModulesWithExports} modules use named exports`,
    }];
  }

  return [];
}

function detectAsyncUsage(graph: Graph): Convention[] {
  const functions = graph.getNodesByType('function');
  if (functions.length < 2) return [];

  const asyncCount = functions.filter((f) => {
    const meta = JSON.parse(f.metadata || '{}');
    return meta.async === true;
  }).length;

  const asyncConsistency = asyncCount / functions.length;

  // Report if most functions are async or most are sync
  if (asyncConsistency >= CONSISTENCY_THRESHOLD) {
    const examples = functions
      .filter((f) => {
        const meta = JSON.parse(f.metadata || '{}');
        return meta.async === true;
      })
      .slice(0, 2)
      .map((f) => f.name)
      .join(', ');
    return [{
      name: 'Async usage',
      pattern: 'async functions',
      consistency: asyncConsistency,
      example: examples,
    }];
  }

  const syncConsistency = 1 - asyncConsistency;
  if (syncConsistency >= CONSISTENCY_THRESHOLD) {
    const examples = functions
      .filter((f) => {
        const meta = JSON.parse(f.metadata || '{}');
        return meta.async !== true;
      })
      .slice(0, 2)
      .map((f) => f.name)
      .join(', ');
    return [{
      name: 'Async usage',
      pattern: 'synchronous functions',
      consistency: syncConsistency,
      example: examples,
    }];
  }

  return [];
}

function detectVisibility(graph: Graph): Convention[] {
  const allNodes = [
    ...graph.getNodesByType('function'),
    ...graph.getNodesByType('class'),
    ...graph.getNodesByType('interface'),
    ...graph.getNodesByType('type'),
    ...graph.getNodesByType('enum'),
    ...graph.getNodesByType('constant'),
  ];

  if (allNodes.length < 2) return [];

  const exportedCount = allNodes.filter((n) => n.visibility === 'export').length;
  const exportConsistency = exportedCount / allNodes.length;

  if (exportConsistency >= CONSISTENCY_THRESHOLD) {
    return [{
      name: 'Visibility',
      pattern: 'mostly exported',
      consistency: exportConsistency,
      example: `${exportedCount} of ${allNodes.length} declarations are exported`,
    }];
  }

  const privateConsistency = 1 - exportConsistency;
  if (privateConsistency >= CONSISTENCY_THRESHOLD) {
    const privateCount = allNodes.length - exportedCount;
    return [{
      name: 'Visibility',
      pattern: 'mostly private',
      consistency: privateConsistency,
      example: `${privateCount} of ${allNodes.length} declarations are private`,
    }];
  }

  return [];
}

function detectFileNaming(graph: Graph): Convention[] {
  const modules = graph.getNodesByType('module');
  if (modules.length < 2) return [];

  // Extract just the file name (without extension and path)
  const fileNames = modules.map((m) => {
    const parts = m.file_path.replace(/\\/g, '/').split('/');
    const fileName = parts[parts.length - 1];
    // Remove extension
    return fileName.replace(/\.[^.]+$/, '');
  });

  const kebabCount = fileNames.filter((n) => isKebabCase(n)).length;
  const camelCount = fileNames.filter((n) => isCamelCase(n)).length;
  const pascalCount = fileNames.filter((n) => isPascalCase(n)).length;

  const kebabConsistency = kebabCount / fileNames.length;
  const camelConsistency = camelCount / fileNames.length;
  const pascalConsistency = pascalCount / fileNames.length;

  if (kebabConsistency >= CONSISTENCY_THRESHOLD) {
    const examples = fileNames.filter(isKebabCase).slice(0, 2).join(', ');
    return [{
      name: 'File naming',
      pattern: 'kebab-case',
      consistency: kebabConsistency,
      example: examples,
    }];
  }

  if (camelConsistency >= CONSISTENCY_THRESHOLD) {
    const examples = fileNames.filter(isCamelCase).slice(0, 2).join(', ');
    return [{
      name: 'File naming',
      pattern: 'camelCase',
      consistency: camelConsistency,
      example: examples,
    }];
  }

  if (pascalConsistency >= CONSISTENCY_THRESHOLD) {
    const examples = fileNames.filter(isPascalCase).slice(0, 2).join(', ');
    return [{
      name: 'File naming',
      pattern: 'PascalCase',
      consistency: pascalConsistency,
      example: examples,
    }];
  }

  return [];
}

// ── Format helper ──────────────────────────────────────────────────────

/**
 * Format a convention as a concise human-readable line.
 */
export function formatConvention(convention: Convention): string {
  const pct = Math.round(convention.consistency * 100);
  switch (convention.name) {
    case 'Function naming':
      return `Functions use ${convention.pattern} naming (${pct}%)`;
    case 'Class naming':
      return `Classes use ${convention.pattern} naming (${pct}%)`;
    case 'Constant naming':
      return `Constants use ${convention.pattern} naming (${pct}%)`;
    case 'Export style':
      return `Prefer ${convention.pattern} over default exports (${pct}%)`;
    case 'Async usage':
      return `Prefer ${convention.pattern} (${pct}%)`;
    case 'Visibility':
      return `Declarations are ${convention.pattern} (${pct}%)`;
    case 'File naming':
      return `Files use ${convention.pattern} naming (${pct}%)`;
    default:
      return `${convention.name}: ${convention.pattern} (${pct}%)`;
  }
}
