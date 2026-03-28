import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Graph } from '../../../src/core/graph.js';
import { getTransitiveDependents } from '../../../src/query/traversal.js';
import { generateNodeId } from '../../../src/utils/hash.js';
import type { ExtractedNode, ExtractedEdge } from '../../../src/extract/types.js';

function makeNode(overrides: Partial<ExtractedNode> = {}): ExtractedNode {
  return {
    type: 'module',
    name: 'test',
    qualifiedName: 'test',
    filePath: 'test.ts',
    language: 'typescript',
    metadata: {},
    ...overrides,
  };
}

describe('Traversal — getTransitiveDependents', () => {
  let graph: Graph;

  beforeEach(() => {
    graph = new Graph(':memory:');
  });

  afterEach(() => {
    graph.close();
  });

  it('returns empty array for a leaf node with no dependents', () => {
    graph.addNodes([
      makeNode({ name: 'leaf.ts', qualifiedName: 'leaf.ts', filePath: 'leaf.ts' }),
    ]);

    const nodeId = generateNodeId('module', 'leaf.ts');
    const results = getTransitiveDependents(graph, nodeId);
    expect(results).toEqual([]);
  });

  it('returns direct dependents at depth 1', () => {
    graph.addNodes([
      makeNode({ name: 'auth.ts', qualifiedName: 'src/auth.ts', filePath: 'src/auth.ts' }),
      makeNode({ name: 'billing.ts', qualifiedName: 'src/billing.ts', filePath: 'src/billing.ts' }),
    ]);

    graph.addEdges([
      {
        sourceQualifiedName: 'src/billing.ts',
        sourceType: 'module',
        targetQualifiedName: 'src/auth.ts',
        targetType: 'module',
        edgeType: 'imports',
      },
    ]);

    const authId = generateNodeId('module', 'src/auth.ts');
    const results = getTransitiveDependents(graph, authId);
    expect(results.length).toBe(1);
    expect(results[0].node.name).toBe('billing.ts');
    expect(results[0].depth).toBe(1);
  });

  it('returns transitive dependents with correct depths', () => {
    // auth <- billing <- dashboard
    graph.addNodes([
      makeNode({ name: 'auth.ts', qualifiedName: 'src/auth.ts', filePath: 'src/auth.ts' }),
      makeNode({ name: 'billing.ts', qualifiedName: 'src/billing.ts', filePath: 'src/billing.ts' }),
      makeNode({ name: 'dashboard.ts', qualifiedName: 'src/dashboard.ts', filePath: 'src/dashboard.ts' }),
    ]);

    graph.addEdges([
      {
        sourceQualifiedName: 'src/billing.ts',
        sourceType: 'module',
        targetQualifiedName: 'src/auth.ts',
        targetType: 'module',
        edgeType: 'imports',
      },
      {
        sourceQualifiedName: 'src/dashboard.ts',
        sourceType: 'module',
        targetQualifiedName: 'src/billing.ts',
        targetType: 'module',
        edgeType: 'imports',
      },
    ]);

    const authId = generateNodeId('module', 'src/auth.ts');
    const results = getTransitiveDependents(graph, authId);

    expect(results.length).toBe(2);
    // Should be sorted by depth
    expect(results[0].depth).toBe(1);
    expect(results[0].node.name).toBe('billing.ts');
    expect(results[1].depth).toBe(2);
    expect(results[1].node.name).toBe('dashboard.ts');
  });

  it('respects maxDepth', () => {
    // auth <- billing <- dashboard (depth 2 should be cut off when maxDepth=1)
    graph.addNodes([
      makeNode({ name: 'auth.ts', qualifiedName: 'src/auth.ts', filePath: 'src/auth.ts' }),
      makeNode({ name: 'billing.ts', qualifiedName: 'src/billing.ts', filePath: 'src/billing.ts' }),
      makeNode({ name: 'dashboard.ts', qualifiedName: 'src/dashboard.ts', filePath: 'src/dashboard.ts' }),
    ]);

    graph.addEdges([
      {
        sourceQualifiedName: 'src/billing.ts',
        sourceType: 'module',
        targetQualifiedName: 'src/auth.ts',
        targetType: 'module',
        edgeType: 'imports',
      },
      {
        sourceQualifiedName: 'src/dashboard.ts',
        sourceType: 'module',
        targetQualifiedName: 'src/billing.ts',
        targetType: 'module',
        edgeType: 'imports',
      },
    ]);

    const authId = generateNodeId('module', 'src/auth.ts');
    const results = getTransitiveDependents(graph, authId, 1);

    expect(results.length).toBe(1);
    expect(results[0].node.name).toBe('billing.ts');
  });

  it('handles diamond dependencies without duplicates', () => {
    // auth <- billing, auth <- dashboard, billing <- app, dashboard <- app
    graph.addNodes([
      makeNode({ name: 'auth.ts', qualifiedName: 'src/auth.ts', filePath: 'src/auth.ts' }),
      makeNode({ name: 'billing.ts', qualifiedName: 'src/billing.ts', filePath: 'src/billing.ts' }),
      makeNode({ name: 'dashboard.ts', qualifiedName: 'src/dashboard.ts', filePath: 'src/dashboard.ts' }),
      makeNode({ name: 'app.ts', qualifiedName: 'src/app.ts', filePath: 'src/app.ts' }),
    ]);

    graph.addEdges([
      {
        sourceQualifiedName: 'src/billing.ts',
        sourceType: 'module',
        targetQualifiedName: 'src/auth.ts',
        targetType: 'module',
        edgeType: 'imports',
      },
      {
        sourceQualifiedName: 'src/dashboard.ts',
        sourceType: 'module',
        targetQualifiedName: 'src/auth.ts',
        targetType: 'module',
        edgeType: 'imports',
      },
      {
        sourceQualifiedName: 'src/app.ts',
        sourceType: 'module',
        targetQualifiedName: 'src/billing.ts',
        targetType: 'module',
        edgeType: 'imports',
      },
      {
        sourceQualifiedName: 'src/app.ts',
        sourceType: 'module',
        targetQualifiedName: 'src/dashboard.ts',
        targetType: 'module',
        edgeType: 'imports',
      },
    ]);

    const authId = generateNodeId('module', 'src/auth.ts');
    const results = getTransitiveDependents(graph, authId);

    // Should find billing, dashboard, and app — but app only once
    const names = results.map(r => r.node.name);
    expect(names).toContain('billing.ts');
    expect(names).toContain('dashboard.ts');
    expect(names).toContain('app.ts');
    expect(names.length).toBe(3); // No duplicates
  });

  it('handles cycles without infinite loop', () => {
    // a <- b <- a (cycle)
    graph.addNodes([
      makeNode({ name: 'a.ts', qualifiedName: 'src/a.ts', filePath: 'src/a.ts' }),
      makeNode({ name: 'b.ts', qualifiedName: 'src/b.ts', filePath: 'src/b.ts' }),
    ]);

    graph.addEdges([
      {
        sourceQualifiedName: 'src/b.ts',
        sourceType: 'module',
        targetQualifiedName: 'src/a.ts',
        targetType: 'module',
        edgeType: 'imports',
      },
      {
        sourceQualifiedName: 'src/a.ts',
        sourceType: 'module',
        targetQualifiedName: 'src/b.ts',
        targetType: 'module',
        edgeType: 'imports',
      },
    ]);

    const aId = generateNodeId('module', 'src/a.ts');
    const results = getTransitiveDependents(graph, aId);

    // Should find b at depth 1, but not loop back to a
    expect(results.length).toBe(1);
    expect(results[0].node.name).toBe('b.ts');
  });
});
