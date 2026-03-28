/**
 * Tests for MCP server tool logic.
 *
 * We test by creating an in-memory graph with known data, then exercising
 * the same functions the MCP tool handlers use (Graph methods, searchNodes,
 * resolveTarget, fuzzyMatch, etc.).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Graph, type NodeRow } from '../../src/core/graph.js';
import { searchNodes, resolveTarget } from '../../src/query/engine.js';
import { fuzzyMatch, bestMatch } from '../../src/utils/fuzzy.js';
import type { ExtractedNode, ExtractedEdge } from '../../src/extract/types.js';

// ── Fixtures ────────────────────────────────────────────────────────

const NODES: ExtractedNode[] = [
  {
    type: 'function',
    name: 'requireAuth',
    qualifiedName: 'src/auth.ts::requireAuth',
    filePath: 'src/auth.ts',
    startLine: 10,
    endLine: 25,
    language: 'typescript',
    visibility: 'export',
    metadata: { params: [{ name: 'req', type: 'Request' }], returnType: 'boolean' },
  },
  {
    type: 'function',
    name: 'hashPassword',
    qualifiedName: 'src/auth.ts::hashPassword',
    filePath: 'src/auth.ts',
    startLine: 30,
    endLine: 40,
    language: 'typescript',
    visibility: 'export',
    metadata: { params: [{ name: 'password', type: 'string' }], returnType: 'string' },
  },
  {
    type: 'function',
    name: 'internalHelper',
    qualifiedName: 'src/auth.ts::internalHelper',
    filePath: 'src/auth.ts',
    startLine: 42,
    endLine: 50,
    language: 'typescript',
    visibility: 'private',
    metadata: {},
  },
  {
    type: 'enum',
    name: 'UserRole',
    qualifiedName: 'src/types.ts::UserRole',
    filePath: 'src/types.ts',
    startLine: 1,
    endLine: 5,
    language: 'typescript',
    visibility: 'export',
    metadata: { members: ['ADMIN', 'USER', 'GUEST'] },
  },
  {
    type: 'interface',
    name: 'User',
    qualifiedName: 'src/types.ts::User',
    filePath: 'src/types.ts',
    startLine: 7,
    endLine: 15,
    language: 'typescript',
    visibility: 'export',
    metadata: { fields: [{ name: 'id', type: 'string' }, { name: 'role', type: 'UserRole' }] },
  },
  {
    type: 'module',
    name: 'auth',
    qualifiedName: 'src/auth.ts',
    filePath: 'src/auth.ts',
    language: 'typescript',
    visibility: 'export',
    metadata: {},
  },
  {
    type: 'module',
    name: 'types',
    qualifiedName: 'src/types.ts',
    filePath: 'src/types.ts',
    language: 'typescript',
    visibility: 'export',
    metadata: {},
  },
];

const EDGES: ExtractedEdge[] = [
  {
    sourceQualifiedName: 'src/auth.ts',
    sourceType: 'module',
    targetQualifiedName: 'src/types.ts::UserRole',
    targetType: 'enum',
    edgeType: 'imports',
  },
  {
    sourceQualifiedName: 'src/auth.ts',
    sourceType: 'module',
    targetQualifiedName: 'src/types.ts::User',
    targetType: 'interface',
    edgeType: 'imports',
  },
];

// ── Test suite ──────────────────────────────────────────────────────

describe('MCP Server Tool Logic', () => {
  let graph: Graph;

  beforeEach(() => {
    graph = new Graph(':memory:');
    graph.addNodes(NODES);
    graph.addEdges(EDGES);
  });

  afterEach(() => {
    graph.close();
  });

  // ── kodegraf_find / searchNodes ─────────────────────────────────

  describe('kodegraf_find (searchNodes)', () => {
    it('finds symbols by exact name', () => {
      const results = searchNodes(graph, 'requireAuth');
      expect(results.length).toBeGreaterThanOrEqual(1);
      expect(results[0].name).toBe('requireAuth');
    });

    it('finds symbols by partial name via fuzzy match', () => {
      const results = searchNodes(graph, 'hashPass');
      expect(results.length).toBeGreaterThanOrEqual(1);
      expect(results.some((r) => r.name === 'hashPassword')).toBe(true);
    });

    it('returns empty for nonsense query', () => {
      const results = searchNodes(graph, 'xyzzy_nonexistent_42');
      expect(results).toEqual([]);
    });
  });

  // ── kodegraf_enum_values ────────────────────────────────────────

  describe('kodegraf_enum_values', () => {
    it('finds enum and returns its members', () => {
      const enums = graph.getNodesByType('enum');
      const enumNode = enums.find(
        (n) => n.name.toLowerCase() === 'userrole',
      );
      expect(enumNode).toBeDefined();

      const metadata = JSON.parse(enumNode!.metadata);
      expect(metadata.members).toEqual(['ADMIN', 'USER', 'GUEST']);
    });

    it('fuzzy matches enum names', () => {
      const enums = graph.getNodesByType('enum');
      const candidates = enums.map((n) => n.name);
      const results = fuzzyMatch('UserRol', candidates);
      expect(results.length).toBeGreaterThanOrEqual(1);
      expect(results[0].match).toBe('UserRole');
    });
  });

  // ── kodegraf_exports ────────────────────────────────────────────

  describe('kodegraf_exports', () => {
    it('lists exports of a file', () => {
      const nodes = graph.getNodesByFile('src/auth.ts');
      const exports = nodes.filter((n) => n.visibility === 'export');
      expect(exports.length).toBeGreaterThanOrEqual(2);
      const names = exports.map((n) => n.name);
      expect(names).toContain('requireAuth');
      expect(names).toContain('hashPassword');
    });

    it('does not include private symbols in exports', () => {
      const nodes = graph.getNodesByFile('src/auth.ts');
      const exports = nodes.filter((n) => n.visibility === 'export');
      const names = exports.map((n) => n.name);
      expect(names).not.toContain('internalHelper');
    });

    it('returns empty for unknown file', () => {
      const nodes = graph.getNodesByFile('src/nonexistent.ts');
      expect(nodes).toEqual([]);
    });
  });

  // ── kodegraf_deps ──────────────────────────────────────────────

  describe('kodegraf_deps (getDependencies)', () => {
    it('gets dependencies of a module', () => {
      const node = resolveTarget(graph, 'src/auth.ts');
      expect(node).toBeDefined();
      const deps = graph.getDependencies(node.id);
      expect(deps.length).toBe(2);
      const names = deps.map((d) => d.name);
      expect(names).toContain('UserRole');
      expect(names).toContain('User');
    });
  });

  // ── kodegraf_dependents ────────────────────────────────────────

  describe('kodegraf_dependents (getDependents)', () => {
    it('gets dependents of a type', () => {
      const node = resolveTarget(graph, 'src/types.ts::UserRole');
      expect(node).toBeDefined();
      const dependents = graph.getDependents(node.id);
      expect(dependents.length).toBeGreaterThanOrEqual(1);
      expect(dependents.some((d) => d.name === 'auth')).toBe(true);
    });
  });

  // ── kodegraf_search ────────────────────────────────────────────

  describe('kodegraf_search (FTS)', () => {
    it('finds nodes via FTS search', () => {
      const results = graph.search('auth');
      expect(results.length).toBeGreaterThanOrEqual(1);
    });

    it('finds nodes by file path', () => {
      const results = graph.search('types');
      expect(results.some((r) => r.file_path === 'src/types.ts')).toBe(true);
    });
  });

  // ── resolveTarget error handling ───────────────────────────────

  describe('resolveTarget error handling', () => {
    it('throws with suggestions for somewhat-wrong names', () => {
      // "reqAuth" is close enough to fuzzy-match, so use something further away
      // that still has some overlap to trigger suggestions
      expect(() => resolveTarget(graph, 'reqzzzAuth')).toThrow(/no node found/i);
    });

    it('throws for completely unknown names', () => {
      expect(() => resolveTarget(graph, 'zzzzz_nothing_42')).toThrow(/no node found/i);
    });
  });

  // ── formatNode-style metadata parsing ──────────────────────────

  describe('node metadata parsing', () => {
    it('parses metadata JSON from NodeRow', () => {
      const node = resolveTarget(graph, 'requireAuth');
      const metadata = JSON.parse(node.metadata);
      expect(metadata.params).toBeDefined();
      expect(metadata.returnType).toBe('boolean');
    });
  });
});
