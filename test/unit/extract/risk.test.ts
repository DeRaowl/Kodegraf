import { describe, it, expect, beforeEach } from 'vitest';
import { Graph } from '../../../src/core/graph.js';
import { generateNodeId } from '../../../src/utils/hash.js';
import { computeRiskScores } from '../../../src/extract/risk.js';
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

describe('computeRiskScores', () => {
  let graph: Graph;

  beforeEach(() => {
    graph = new Graph(':memory:');
  });

  it('does nothing on empty graph', () => {
    computeRiskScores(graph);
    // No error thrown
  });

  it('assigns zero risk when no dependents and no changes', () => {
    graph.addNodes([makeModule('src/a.ts')]);
    computeRiskScores(graph);

    const node = graph.getNode(generateNodeId('module', 'src/a.ts'));
    expect(node!.risk_score).toBe(0);
  });

  it('assigns higher risk to modules with more dependents and changes', () => {
    const modules = [
      makeModule('src/a.ts'),
      makeModule('src/b.ts'),
      makeModule('src/c.ts'),
    ];

    graph.addNodes(modules);

    // b and c both import a — a has 2 dependents
    graph.addEdges([
      makeImportEdge('src/b.ts', 'src/a.ts'),
      makeImportEdge('src/c.ts', 'src/a.ts'),
    ]);

    // Give a some change count
    const aId = generateNodeId('module', 'src/a.ts');
    graph.updateNodeMetadata(aId, { change_count: 10 });

    const bId = generateNodeId('module', 'src/b.ts');
    graph.updateNodeMetadata(bId, { change_count: 1 });

    computeRiskScores(graph);

    const aNode = graph.getNode(aId)!;
    const bNode = graph.getNode(bId)!;

    // a has max dependents (2) and max changes (10), no test => risk = 1.0
    expect(aNode.risk_score).toBe(1.0);

    // b has 0 dependents => risk = 0
    expect(bNode.risk_score).toBe(0);
  });

  it('assigns zero risk when module has test coverage', () => {
    const modules = [
      makeModule('src/a.ts'),
      makeModule('src/b.ts'),
      makeModule('test/a.test.ts'),
    ];

    graph.addNodes(modules);

    // b imports a
    graph.addEdges([makeImportEdge('src/b.ts', 'src/a.ts')]);

    // Give a some changes
    const aId = generateNodeId('module', 'src/a.ts');
    graph.updateNodeMetadata(aId, { change_count: 5 });

    // Create a test edge: test -> a
    const testId = generateNodeId('module', 'test/a.test.ts');
    graph.getDatabase().prepare(`
      INSERT OR IGNORE INTO edges (source_id, target_id, type, metadata, confidence)
      VALUES (?, ?, 'tests', '{}', 1.0)
    `).run(testId, aId);

    computeRiskScores(graph);

    const aNode = graph.getNode(aId)!;
    // has_test = true => testFactor = 0 => risk = 0
    expect(aNode.risk_score).toBe(0);
  });
});
