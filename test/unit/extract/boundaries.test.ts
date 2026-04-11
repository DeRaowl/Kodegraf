import { describe, it, expect, beforeEach } from 'vitest';
import { Graph } from '../../../src/core/graph.js';
import { generateNodeId } from '../../../src/utils/hash.js';
import { detectCircularDeps, detectBoundaryViolations } from '../../../src/extract/boundaries.js';
import { getDefaultConfig } from '../../../src/core/config.js';
import type { ExtractedNode, ExtractedEdge } from '../../../src/extract/types.js';
import type { KodegrafConfig } from '../../../src/core/config.js';

function makeModule(filePath: string): ExtractedNode {
  return {
    type: 'module',
    name: filePath.split('/').pop()!,
    qualifiedName: filePath,
    filePath,
    language: 'typescript',
    metadata: {},
  };
}

function makeImportEdge(sourceFile: string, targetFile: string): ExtractedEdge {
  return {
    sourceType: 'module',
    sourceQualifiedName: sourceFile,
    targetType: 'module',
    targetQualifiedName: targetFile,
    edgeType: 'imports',
  };
}

describe('detectCircularDeps', () => {
  let graph: Graph;

  beforeEach(() => {
    graph = new Graph(':memory:');
  });

  it('returns empty array when no cycles', () => {
    const modules = [
      makeModule('src/a.ts'),
      makeModule('src/b.ts'),
      makeModule('src/c.ts'),
    ];
    graph.addNodes(modules);
    graph.addEdges([
      makeImportEdge('src/a.ts', 'src/b.ts'),
      makeImportEdge('src/b.ts', 'src/c.ts'),
    ]);

    const cycles = detectCircularDeps(graph);
    expect(cycles).toEqual([]);
  });

  it('detects a simple cycle A -> B -> A', () => {
    const modules = [
      makeModule('src/a.ts'),
      makeModule('src/b.ts'),
    ];
    graph.addNodes(modules);
    graph.addEdges([
      makeImportEdge('src/a.ts', 'src/b.ts'),
      makeImportEdge('src/b.ts', 'src/a.ts'),
    ]);

    const cycles = detectCircularDeps(graph);
    expect(cycles.length).toBeGreaterThan(0);

    // At least one cycle should contain both node IDs
    const aId = generateNodeId('module', 'src/a.ts');
    const bId = generateNodeId('module', 'src/b.ts');

    const hasCycle = cycles.some(
      (c) => c.includes(aId) && c.includes(bId),
    );
    expect(hasCycle).toBe(true);
  });

  it('detects a longer cycle A -> B -> C -> A', () => {
    const modules = [
      makeModule('src/a.ts'),
      makeModule('src/b.ts'),
      makeModule('src/c.ts'),
    ];
    graph.addNodes(modules);
    graph.addEdges([
      makeImportEdge('src/a.ts', 'src/b.ts'),
      makeImportEdge('src/b.ts', 'src/c.ts'),
      makeImportEdge('src/c.ts', 'src/a.ts'),
    ]);

    const cycles = detectCircularDeps(graph);
    expect(cycles.length).toBeGreaterThan(0);
  });

  it('returns empty for no import edges', () => {
    graph.addNodes([makeModule('src/a.ts')]);
    const cycles = detectCircularDeps(graph);
    expect(cycles).toEqual([]);
  });
});

describe('detectBoundaryViolations', () => {
  let graph: Graph;
  let config: KodegrafConfig;

  beforeEach(() => {
    graph = new Graph(':memory:');
    config = getDefaultConfig();
  });

  it('returns empty when all modules are in the same cluster', () => {
    const modules = [makeModule('src/a.ts'), makeModule('src/b.ts')];
    graph.addNodes(modules);
    graph.addEdges([makeImportEdge('src/a.ts', 'src/b.ts')]);

    // Assign same cluster
    const aId = generateNodeId('module', 'src/a.ts');
    const bId = generateNodeId('module', 'src/b.ts');
    graph.updateNodeMetadata(aId, { feature_cluster: 'core' });
    graph.updateNodeMetadata(bId, { feature_cluster: 'core' });

    const violations = detectBoundaryViolations(graph, config);
    expect(violations).toEqual([]);
  });

  it('detects cross-cluster violation', () => {
    const modules = [makeModule('src/a.ts'), makeModule('src/b.ts')];
    graph.addNodes(modules);
    graph.addEdges([makeImportEdge('src/a.ts', 'src/b.ts')]);

    const aId = generateNodeId('module', 'src/a.ts');
    const bId = generateNodeId('module', 'src/b.ts');
    graph.updateNodeMetadata(aId, { feature_cluster: 'api' });
    graph.updateNodeMetadata(bId, { feature_cluster: 'db' });

    const violations = detectBoundaryViolations(graph, config);
    expect(violations.length).toBe(1);
    expect(violations[0].sourceCluster).toBe('api');
    expect(violations[0].targetCluster).toBe('db');
  });

  it('allows cross-cluster import when configured', () => {
    const modules = [makeModule('src/a.ts'), makeModule('src/b.ts')];
    graph.addNodes(modules);
    graph.addEdges([makeImportEdge('src/a.ts', 'src/b.ts')]);

    const aId = generateNodeId('module', 'src/a.ts');
    const bId = generateNodeId('module', 'src/b.ts');
    graph.updateNodeMetadata(aId, { feature_cluster: 'api' });
    graph.updateNodeMetadata(bId, { feature_cluster: 'db' });

    config.boundaries.allowed_cross_imports = [
      { from: 'api', to: 'db', reason: 'API needs DB access' },
    ];

    const violations = detectBoundaryViolations(graph, config);
    expect(violations).toEqual([]);
  });

  it('skips modules without feature clusters', () => {
    const modules = [makeModule('src/a.ts'), makeModule('src/b.ts')];
    graph.addNodes(modules);
    graph.addEdges([makeImportEdge('src/a.ts', 'src/b.ts')]);

    // No clusters assigned
    const violations = detectBoundaryViolations(graph, config);
    expect(violations).toEqual([]);
  });
});
