import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Graph } from '../../../src/core/graph.js';
import { resolveTarget, searchNodes, checkStaleness } from '../../../src/query/engine.js';
import type { ExtractedNode, ExtractedEdge } from '../../../src/extract/types.js';

function makeNode(overrides: Partial<ExtractedNode> = {}): ExtractedNode {
  return {
    type: 'function',
    name: 'requireAuth',
    qualifiedName: 'src/auth.ts::requireAuth',
    filePath: 'src/auth.ts',
    language: 'typescript',
    metadata: {},
    ...overrides,
  };
}

describe('Query Engine', () => {
  let graph: Graph;

  beforeEach(() => {
    graph = new Graph(':memory:');
    // Populate with test data
    graph.addNodes([
      makeNode({ type: 'module', name: 'src/auth.ts', qualifiedName: 'src/auth.ts', filePath: 'src/auth.ts' }),
      makeNode({ type: 'function', name: 'requireAuth', qualifiedName: 'src/auth.ts::requireAuth', filePath: 'src/auth.ts', visibility: 'export' }),
      makeNode({ type: 'function', name: 'hasRole', qualifiedName: 'src/auth.ts::hasRole', filePath: 'src/auth.ts', visibility: 'export' }),
      makeNode({ type: 'enum', name: 'UserRole', qualifiedName: 'src/auth.ts::UserRole', filePath: 'src/auth.ts', visibility: 'export' }),
      makeNode({ type: 'module', name: 'src/models.ts', qualifiedName: 'src/models.ts', filePath: 'src/models.ts' }),
      makeNode({ type: 'class', name: 'Session', qualifiedName: 'src/models.ts::Session', filePath: 'src/models.ts', visibility: 'export' }),
      makeNode({ type: 'module', name: 'src/index.ts', qualifiedName: 'src/index.ts', filePath: 'src/index.ts' }),
      makeNode({ type: 'function', name: 'authenticateAndCreateSession', qualifiedName: 'src/index.ts::authenticateAndCreateSession', filePath: 'src/index.ts', visibility: 'export' }),
    ]);

    // Add some edges
    graph.addEdges([
      {
        sourceQualifiedName: 'src/index.ts',
        sourceType: 'module',
        targetQualifiedName: 'src/auth.ts',
        targetType: 'module',
        edgeType: 'imports',
      },
      {
        sourceQualifiedName: 'src/index.ts',
        sourceType: 'module',
        targetQualifiedName: 'src/models.ts',
        targetType: 'module',
        edgeType: 'imports',
      },
    ]);
  });

  afterEach(() => {
    graph.close();
  });

  // ── resolveTarget ──────────────────────────────────────────────

  describe('resolveTarget', () => {
    it('resolves by exact qualified_name', () => {
      const node = resolveTarget(graph, 'src/auth.ts::requireAuth');
      expect(node.name).toBe('requireAuth');
      expect(node.type).toBe('function');
    });

    it('resolves by exact name', () => {
      const node = resolveTarget(graph, 'requireAuth');
      expect(node.name).toBe('requireAuth');
    });

    it('resolves by FTS5 search', () => {
      const node = resolveTarget(graph, 'Session');
      expect(node.name).toBe('Session');
    });

    it('resolves by fuzzy match', () => {
      // "requreAuth" is a typo for "requireAuth"
      const node = resolveTarget(graph, 'requreAuth');
      expect(node.name).toBe('requireAuth');
    });

    it('throws with suggestions when no match found', () => {
      expect(() => resolveTarget(graph, 'xyzzyplugh')).toThrow('No node found');
    });

    it('resolves close mismatches via fuzzy match', () => {
      // "requirAuth" is close enough to "requireAuth" (Levenshtein distance 1)
      const node = resolveTarget(graph, 'requirAuth');
      expect(node.name).toBe('requireAuth');
    });
  });

  // ── searchNodes ────────────────────────────────────────────────

  describe('searchNodes', () => {
    it('finds nodes by FTS5 search', () => {
      const results = searchNodes(graph, 'requireAuth');
      expect(results.length).toBeGreaterThan(0);
      expect(results[0].name).toBe('requireAuth');
    });

    it('finds nodes by fuzzy match', () => {
      const results = searchNodes(graph, 'auth');
      expect(results.length).toBeGreaterThan(0);
    });

    it('deduplicates results from FTS5 and fuzzy', () => {
      const results = searchNodes(graph, 'requireAuth');
      const ids = results.map(r => r.id);
      const uniqueIds = [...new Set(ids)];
      expect(ids.length).toBe(uniqueIds.length);
    });

    it('returns empty array for no matches', () => {
      const results = searchNodes(graph, 'xyzzyplugh');
      expect(results).toEqual([]);
    });
  });

  // ── checkStaleness ─────────────────────────────────────────────

  describe('checkStaleness', () => {
    it('returns null when no build timestamp exists', () => {
      expect(checkStaleness(graph)).toBeNull();
    });

    it('returns null for recent build', () => {
      graph.setBuildMeta('build_timestamp', new Date().toISOString());
      expect(checkStaleness(graph)).toBeNull();
    });

    it('returns warning for stale build (>1 hour)', () => {
      const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
      graph.setBuildMeta('build_timestamp', twoHoursAgo);
      const warning = checkStaleness(graph);
      expect(warning).not.toBeNull();
      expect(warning).toContain('hours old');
      expect(warning).toContain('kodegraf build');
    });
  });
});
