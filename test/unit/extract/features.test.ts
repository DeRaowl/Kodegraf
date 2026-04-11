import { describe, it, expect, beforeEach } from 'vitest';
import { Graph } from '../../../src/core/graph.js';
import { generateNodeId } from '../../../src/utils/hash.js';
import { detectFeatures } from '../../../src/extract/features.js';
import type { ExtractedNode, ExtractedEdge } from '../../../src/extract/types.js';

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

describe('detectFeatures', () => {
  let graph: Graph;

  beforeEach(() => {
    graph = new Graph(':memory:');
  });

  it('does nothing on an empty graph', () => {
    detectFeatures(graph);
    expect(graph.getFeatures()).toEqual([]);
  });

  it('uses directory grouping for fewer than 10 modules', () => {
    const modules = [
      makeModule('src/core/graph.ts'),
      makeModule('src/core/config.ts'),
      makeModule('src/extract/parser.ts'),
      makeModule('src/extract/walker.ts'),
    ];

    graph.addNodes(modules);

    const edges = [
      makeImportEdge('src/core/graph.ts', 'src/core/config.ts'),
      makeImportEdge('src/extract/parser.ts', 'src/core/graph.ts'),
    ];
    graph.addEdges(edges);

    detectFeatures(graph);

    // Should have created features
    const features = graph.getFeatures();
    expect(features.length).toBeGreaterThan(0);

    // All features should use directory_grouping
    for (const feature of features) {
      expect(feature.detected_via).toBe('directory_grouping');
    }

    // Each module should have a feature_cluster assigned
    const allModules = graph.getNodesByType('module');
    for (const mod of allModules) {
      expect(mod.feature_cluster).not.toBeNull();
    }
  });

  it('groups modules by directory segment', () => {
    const modules = [
      makeModule('src/core/a.ts'),
      makeModule('src/core/b.ts'),
      makeModule('src/utils/c.ts'),
    ];

    graph.addNodes(modules);
    detectFeatures(graph);

    const coreNode = graph.getNode(generateNodeId('module', 'src/core/a.ts'));
    const utilsNode = graph.getNode(generateNodeId('module', 'src/utils/c.ts'));

    expect(coreNode!.feature_cluster).toBe('core');
    expect(utilsNode!.feature_cluster).toBe('utils');
  });

  it('uses louvain for 10+ modules', () => {
    // Create 12 modules in two clusters with cross-cluster imports
    const modules: ExtractedNode[] = [];
    const edges: ExtractedEdge[] = [];

    for (let i = 0; i < 6; i++) {
      modules.push(makeModule(`src/api/route${i}.ts`));
    }
    for (let i = 0; i < 6; i++) {
      modules.push(makeModule(`src/db/model${i}.ts`));
    }

    // Dense intra-cluster edges
    for (let i = 0; i < 5; i++) {
      edges.push(makeImportEdge(`src/api/route${i}.ts`, `src/api/route${i + 1}.ts`));
      edges.push(makeImportEdge(`src/db/model${i}.ts`, `src/db/model${i + 1}.ts`));
    }

    // One cross-cluster edge
    edges.push(makeImportEdge('src/api/route0.ts', 'src/db/model0.ts'));

    graph.addNodes(modules);
    graph.addEdges(edges);

    detectFeatures(graph);

    const features = graph.getFeatures();
    expect(features.length).toBeGreaterThan(0);

    // All features should use louvain
    for (const feature of features) {
      expect(feature.detected_via).toBe('louvain');
    }

    // All modules should have feature_cluster assigned
    const allModules = graph.getNodesByType('module');
    for (const mod of allModules) {
      expect(mod.feature_cluster).not.toBeNull();
    }
  });

  it('writes feature records with module counts', () => {
    const modules = [
      makeModule('src/core/a.ts'),
      makeModule('src/core/b.ts'),
    ];

    graph.addNodes(modules);
    detectFeatures(graph);

    const features = graph.getFeatures();
    expect(features.length).toBe(1);
    expect(features[0].module_count).toBe(2);
    expect(features[0].name).toBe('core');
  });
});
