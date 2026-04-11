import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Graph } from '../../../src/core/graph.js';
import { generateNodeId } from '../../../src/utils/hash.js';
import type { ExtractedNode, ExtractedEdge } from '../../../src/extract/types.js';

// ── Helpers ──────────────────────────────────────────────────────────

function makeNode(overrides: Partial<ExtractedNode> = {}): ExtractedNode {
  return {
    type: 'function',
    name: 'requireAuth',
    qualifiedName: 'src/lib/auth.ts::requireAuth',
    filePath: 'src/lib/auth.ts',
    language: 'typescript',
    metadata: {},
    ...overrides,
  };
}

function makeEdge(overrides: Partial<ExtractedEdge> = {}): ExtractedEdge {
  return {
    sourceQualifiedName: 'src/routes/api.ts::handler',
    sourceType: 'function',
    targetQualifiedName: 'src/lib/auth.ts::requireAuth',
    targetType: 'function',
    edgeType: 'calls',
    ...overrides,
  };
}

// ── Tests ────────────────────────────────────────────────────────────

describe('Graph', () => {
  let graph: Graph;

  beforeEach(() => {
    graph = new Graph(':memory:');
  });

  afterEach(() => {
    graph.close();
  });

  // ── Schema & lifecycle ───────────────────────────────────────────

  describe('schema creation', () => {
    it('creates all tables on construction', () => {
      const db = graph.getDatabase();
      const tables = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
      ).all() as { name: string }[];
      const tableNames = tables.map(t => t.name);

      expect(tableNames).toContain('nodes');
      expect(tableNames).toContain('edges');
      expect(tableNames).toContain('features');
      expect(tableNames).toContain('build_meta');
      expect(tableNames).toContain('hallucinations');
    });

    it('creates FTS virtual table', () => {
      const db = graph.getDatabase();
      const tables = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='nodes_fts'"
      ).all();
      expect(tables).toHaveLength(1);
    });

    it('creates all indexes', () => {
      const db = graph.getDatabase();
      const indexes = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'"
      ).all() as { name: string }[];
      const indexNames = indexes.map(i => i.name);

      expect(indexNames).toContain('idx_nodes_type');
      expect(indexNames).toContain('idx_nodes_file_path');
      expect(indexNames).toContain('idx_nodes_name');
      expect(indexNames).toContain('idx_nodes_feature');
      expect(indexNames).toContain('idx_nodes_layer');
      expect(indexNames).toContain('idx_edges_source');
      expect(indexNames).toContain('idx_edges_target');
      expect(indexNames).toContain('idx_edges_type');
    });
  });

  // ── Node operations ──────────────────────────────────────────────

  describe('addNodes', () => {
    it('inserts a single node', () => {
      const node = makeNode();
      graph.addNodes([node]);

      const id = generateNodeId(node.type, node.qualifiedName);
      const row = graph.getNode(id);
      expect(row).toBeDefined();
      expect(row!.name).toBe('requireAuth');
      expect(row!.type).toBe('function');
      expect(row!.qualified_name).toBe('src/lib/auth.ts::requireAuth');
      expect(row!.file_path).toBe('src/lib/auth.ts');
      expect(row!.language).toBe('typescript');
    });

    it('inserts multiple nodes in a batch', () => {
      const nodes = [
        makeNode({ name: 'fn1', qualifiedName: 'a.ts::fn1' }),
        makeNode({ name: 'fn2', qualifiedName: 'a.ts::fn2' }),
        makeNode({ name: 'fn3', qualifiedName: 'b.ts::fn3' }),
      ];
      graph.addNodes(nodes);

      const stats = graph.getStats();
      expect(stats.totalNodes).toBe(3);
    });

    it('upserts nodes (INSERT OR REPLACE)', () => {
      const node1 = makeNode({ metadata: { version: 1 } });
      graph.addNodes([node1]);

      const node2 = makeNode({ metadata: { version: 2 } });
      graph.addNodes([node2]);

      const stats = graph.getStats();
      expect(stats.totalNodes).toBe(1);

      const id = generateNodeId(node1.type, node1.qualifiedName);
      const row = graph.getNode(id);
      expect(JSON.parse(row!.metadata)).toEqual({ version: 2 });
    });

    it('stores optional fields correctly', () => {
      const node = makeNode({
        startLine: 10,
        endLine: 25,
        layer: 'backend',
        visibility: 'export',
        metadata: { async: true, params: [{ name: 'req', type: 'Request' }] },
      });
      graph.addNodes([node]);

      const id = generateNodeId(node.type, node.qualifiedName);
      const row = graph.getNode(id);
      expect(row!.start_line).toBe(10);
      expect(row!.end_line).toBe(25);
      expect(row!.layer).toBe('backend');
      expect(row!.visibility).toBe('export');
      expect(JSON.parse(row!.metadata).async).toBe(true);
    });

    it('handles large batches (>1000 nodes)', () => {
      const nodes: ExtractedNode[] = [];
      for (let i = 0; i < 1500; i++) {
        nodes.push(makeNode({
          name: `fn${i}`,
          qualifiedName: `file${i}.ts::fn${i}`,
          filePath: `file${i}.ts`,
        }));
      }
      graph.addNodes(nodes);

      const stats = graph.getStats();
      expect(stats.totalNodes).toBe(1500);
    });
  });

  describe('getNode', () => {
    it('returns undefined for non-existent ID', () => {
      const row = graph.getNode('nonexistent');
      expect(row).toBeUndefined();
    });
  });

  describe('getNodeByName', () => {
    it('finds a node by type and qualified name', () => {
      graph.addNodes([makeNode()]);
      const row = graph.getNodeByName('function', 'src/lib/auth.ts::requireAuth');
      expect(row).toBeDefined();
      expect(row!.name).toBe('requireAuth');
    });

    it('returns undefined for non-existent name', () => {
      const row = graph.getNodeByName('function', 'does.not.exist');
      expect(row).toBeUndefined();
    });
  });

  describe('getNodesByFile', () => {
    it('returns all nodes in a given file', () => {
      graph.addNodes([
        makeNode({ name: 'fn1', qualifiedName: 'src/a.ts::fn1', filePath: 'src/a.ts' }),
        makeNode({ name: 'fn2', qualifiedName: 'src/a.ts::fn2', filePath: 'src/a.ts' }),
        makeNode({ name: 'fn3', qualifiedName: 'src/b.ts::fn3', filePath: 'src/b.ts' }),
      ]);

      const rows = graph.getNodesByFile('src/a.ts');
      expect(rows).toHaveLength(2);
      expect(rows.map(r => r.name).sort()).toEqual(['fn1', 'fn2']);
    });

    it('returns empty array for non-existent file', () => {
      const rows = graph.getNodesByFile('nonexistent.ts');
      expect(rows).toEqual([]);
    });
  });

  describe('getNodesByType', () => {
    it('returns all nodes of a given type', () => {
      graph.addNodes([
        makeNode({ type: 'function', name: 'fn1', qualifiedName: 'a.ts::fn1' }),
        makeNode({ type: 'function', name: 'fn2', qualifiedName: 'a.ts::fn2' }),
        makeNode({ type: 'module', name: 'mod1', qualifiedName: 'a.ts' }),
      ]);

      const functions = graph.getNodesByType('function');
      expect(functions).toHaveLength(2);

      const modules = graph.getNodesByType('module');
      expect(modules).toHaveLength(1);
    });
  });

  // ── Edge operations ──────────────────────────────────────────────

  describe('addEdges', () => {
    it('inserts edges between existing nodes', () => {
      // Add source and target nodes first
      graph.addNodes([
        makeNode({ name: 'handler', qualifiedName: 'src/routes/api.ts::handler', filePath: 'src/routes/api.ts' }),
        makeNode({ name: 'requireAuth', qualifiedName: 'src/lib/auth.ts::requireAuth' }),
      ]);

      graph.addEdges([makeEdge()]);

      const edges = graph.getEdges();
      expect(edges).toHaveLength(1);
      expect(edges[0].type).toBe('calls');
      expect(edges[0].confidence).toBe(1.0);
    });

    it('upserts edges (INSERT OR REPLACE)', () => {
      graph.addNodes([
        makeNode({ name: 'handler', qualifiedName: 'src/routes/api.ts::handler', filePath: 'src/routes/api.ts' }),
        makeNode({ name: 'requireAuth', qualifiedName: 'src/lib/auth.ts::requireAuth' }),
      ]);

      graph.addEdges([makeEdge({ confidence: 0.5 })]);
      graph.addEdges([makeEdge({ confidence: 0.9 })]);

      const edges = graph.getEdges();
      expect(edges).toHaveLength(1);
      expect(edges[0].confidence).toBe(0.9);
    });

    it('stores edge metadata as JSON', () => {
      graph.addNodes([
        makeNode({ name: 'handler', qualifiedName: 'src/routes/api.ts::handler', filePath: 'src/routes/api.ts' }),
        makeNode({ name: 'requireAuth', qualifiedName: 'src/lib/auth.ts::requireAuth' }),
      ]);

      graph.addEdges([makeEdge({ metadata: { line: 42 } })]);

      const edges = graph.getEdges();
      expect(JSON.parse(edges[0].metadata)).toEqual({ line: 42 });
    });
  });

  describe('getEdges', () => {
    beforeEach(() => {
      graph.addNodes([
        makeNode({ name: 'a', qualifiedName: 'f.ts::a', filePath: 'f.ts' }),
        makeNode({ name: 'b', qualifiedName: 'f.ts::b', filePath: 'f.ts' }),
        makeNode({ name: 'c', qualifiedName: 'f.ts::c', filePath: 'f.ts' }),
      ]);

      const idA = generateNodeId('function', 'f.ts::a');
      const idB = generateNodeId('function', 'f.ts::b');
      const idC = generateNodeId('function', 'f.ts::c');

      graph.addEdges([
        { sourceQualifiedName: 'f.ts::a', sourceType: 'function', targetQualifiedName: 'f.ts::b', targetType: 'function', edgeType: 'calls' },
        { sourceQualifiedName: 'f.ts::a', sourceType: 'function', targetQualifiedName: 'f.ts::c', targetType: 'function', edgeType: 'imports' },
        { sourceQualifiedName: 'f.ts::b', sourceType: 'function', targetQualifiedName: 'f.ts::c', targetType: 'function', edgeType: 'calls' },
      ]);
    });

    it('returns all edges with no filters', () => {
      const edges = graph.getEdges();
      expect(edges).toHaveLength(3);
    });

    it('filters by sourceId', () => {
      const idA = generateNodeId('function', 'f.ts::a');
      const edges = graph.getEdges({ sourceId: idA });
      expect(edges).toHaveLength(2);
    });

    it('filters by targetId', () => {
      const idC = generateNodeId('function', 'f.ts::c');
      const edges = graph.getEdges({ targetId: idC });
      expect(edges).toHaveLength(2);
    });

    it('filters by type', () => {
      const edges = graph.getEdges({ type: 'calls' });
      expect(edges).toHaveLength(2);
    });

    it('filters by multiple criteria', () => {
      const idA = generateNodeId('function', 'f.ts::a');
      const edges = graph.getEdges({ sourceId: idA, type: 'calls' });
      expect(edges).toHaveLength(1);
    });
  });

  describe('getDependents', () => {
    it('returns nodes that depend on the given node', () => {
      graph.addNodes([
        makeNode({ name: 'handler', qualifiedName: 'api.ts::handler', filePath: 'api.ts' }),
        makeNode({ name: 'auth', qualifiedName: 'auth.ts::auth', filePath: 'auth.ts' }),
      ]);
      graph.addEdges([{
        sourceQualifiedName: 'api.ts::handler',
        sourceType: 'function',
        targetQualifiedName: 'auth.ts::auth',
        targetType: 'function',
        edgeType: 'imports',
      }]);

      const authId = generateNodeId('function', 'auth.ts::auth');
      const dependents = graph.getDependents(authId);
      expect(dependents).toHaveLength(1);
      expect(dependents[0].name).toBe('handler');
    });
  });

  describe('getDependencies', () => {
    it('returns nodes that the given node depends on', () => {
      graph.addNodes([
        makeNode({ name: 'handler', qualifiedName: 'api.ts::handler', filePath: 'api.ts' }),
        makeNode({ name: 'auth', qualifiedName: 'auth.ts::auth', filePath: 'auth.ts' }),
      ]);
      graph.addEdges([{
        sourceQualifiedName: 'api.ts::handler',
        sourceType: 'function',
        targetQualifiedName: 'auth.ts::auth',
        targetType: 'function',
        edgeType: 'imports',
      }]);

      const handlerId = generateNodeId('function', 'api.ts::handler');
      const deps = graph.getDependencies(handlerId);
      expect(deps).toHaveLength(1);
      expect(deps[0].name).toBe('auth');
    });
  });

  // ── Node updates ─────────────────────────────────────────────────

  describe('updateNodeMetadata', () => {
    it('updates risk_score', () => {
      graph.addNodes([makeNode()]);
      const id = generateNodeId('function', 'src/lib/auth.ts::requireAuth');

      graph.updateNodeMetadata(id, { risk_score: 0.85 });

      const row = graph.getNode(id);
      expect(row!.risk_score).toBeCloseTo(0.85);
    });

    it('updates feature_cluster', () => {
      graph.addNodes([makeNode()]);
      const id = generateNodeId('function', 'src/lib/auth.ts::requireAuth');

      graph.updateNodeMetadata(id, { feature_cluster: 'auth' });

      const row = graph.getNode(id);
      expect(row!.feature_cluster).toBe('auth');
    });

    it('updates multiple fields at once', () => {
      graph.addNodes([makeNode()]);
      const id = generateNodeId('function', 'src/lib/auth.ts::requireAuth');

      graph.updateNodeMetadata(id, {
        risk_score: 0.5,
        feature_cluster: 'auth',
        layer: 'backend',
        change_count: 12,
      });

      const row = graph.getNode(id);
      expect(row!.risk_score).toBeCloseTo(0.5);
      expect(row!.feature_cluster).toBe('auth');
      expect(row!.layer).toBe('backend');
      expect(row!.change_count).toBe(12);
    });

    it('does nothing when no updates are provided', () => {
      graph.addNodes([makeNode()]);
      const id = generateNodeId('function', 'src/lib/auth.ts::requireAuth');
      // Should not throw
      graph.updateNodeMetadata(id, {});
    });
  });

  // ── FTS search ───────────────────────────────────────────────────

  describe('search', () => {
    it('finds nodes by name', () => {
      graph.addNodes([
        makeNode({ name: 'requireAuth', qualifiedName: 'auth.ts::requireAuth', filePath: 'auth.ts' }),
        makeNode({ name: 'validateToken', qualifiedName: 'auth.ts::validateToken', filePath: 'auth.ts' }),
        makeNode({ name: 'getUser', qualifiedName: 'user.ts::getUser', filePath: 'user.ts' }),
      ]);

      const results = graph.search('requireAuth');
      expect(results).toHaveLength(1);
      expect(results[0].name).toBe('requireAuth');
    });

    it('finds nodes by file path', () => {
      graph.addNodes([
        makeNode({ name: 'fn1', qualifiedName: 'src/auth/middleware.ts::fn1', filePath: 'src/auth/middleware.ts' }),
        makeNode({ name: 'fn2', qualifiedName: 'src/user/service.ts::fn2', filePath: 'src/user/service.ts' }),
      ]);

      const results = graph.search('middleware');
      expect(results).toHaveLength(1);
      expect(results[0].name).toBe('fn1');
    });

    it('returns empty array for no matches', () => {
      graph.addNodes([makeNode()]);
      const results = graph.search('zzzznonexistentzzzz');
      expect(results).toEqual([]);
    });
  });

  // ── Bulk operations ──────────────────────────────────────────────

  describe('clearAll', () => {
    it('removes all data from all tables', () => {
      graph.addNodes([makeNode()]);
      graph.addNodes([
        makeNode({ name: 'handler', qualifiedName: 'api.ts::handler', filePath: 'api.ts' }),
      ]);
      graph.addEdges([{
        sourceQualifiedName: 'api.ts::handler',
        sourceType: 'function',
        targetQualifiedName: 'src/lib/auth.ts::requireAuth',
        targetType: 'function',
        edgeType: 'calls',
      }]);
      graph.setBuildMeta('graph_version', '1');
      graph.addFeature({ id: 'auth', name: 'Authentication' });

      graph.clearAll();

      const stats = graph.getStats();
      expect(stats.totalNodes).toBe(0);
      expect(stats.totalEdges).toBe(0);
      expect(graph.getBuildMeta('graph_version')).toBeUndefined();
      expect(graph.getFeatures()).toEqual([]);
    });
  });

  // ── clearGraph ─────────────────────────────────────────────────

  describe('clearGraph', () => {
    it('removes graph data but preserves hallucinations', () => {
      graph.addNodes([makeNode()]);
      graph.addNodes([
        makeNode({ name: 'handler', qualifiedName: 'api.ts::handler', filePath: 'api.ts' }),
      ]);
      graph.addEdges([{
        sourceQualifiedName: 'api.ts::handler',
        sourceType: 'function',
        targetQualifiedName: 'src/lib/auth.ts::requireAuth',
        targetType: 'function',
        edgeType: 'calls',
      }]);
      graph.setBuildMeta('graph_version', '1');
      graph.addFeature({ id: 'auth', name: 'Authentication' });

      // Add a hallucination that should survive
      graph.addHallucination({
        nodeId: null,
        hallucinatedValue: 'wrong_import',
        correctValue: 'correct_import',
        provider: 'anthropic',
        model: 'claude-opus-4-6',
        source: 'hook',
      });

      graph.clearGraph();

      // Graph data should be gone
      const stats = graph.getStats();
      expect(stats.totalNodes).toBe(0);
      expect(stats.totalEdges).toBe(0);
      expect(graph.getBuildMeta('graph_version')).toBeUndefined();
      expect(graph.getFeatures()).toEqual([]);

      // Hallucinations should survive
      expect(graph.getHallucinationCount()).toBe(1);
    });

    it('clearAll still removes everything including hallucinations', () => {
      graph.addNodes([makeNode()]);
      graph.addHallucination({
        nodeId: null,
        hallucinatedValue: 'wrong',
        correctValue: 'right',
        provider: 'anthropic',
        model: 'claude-opus-4-6',
        source: 'manual',
      });

      graph.clearAll();

      expect(graph.getStats().totalNodes).toBe(0);
      expect(graph.getHallucinationCount()).toBe(0);
    });
  });

  // ── Stats ────────────────────────────────────────────────────────

  describe('getStats', () => {
    it('returns correct counts by type', () => {
      graph.addNodes([
        makeNode({ type: 'function', name: 'fn1', qualifiedName: 'a.ts::fn1', filePath: 'a.ts' }),
        makeNode({ type: 'function', name: 'fn2', qualifiedName: 'a.ts::fn2', filePath: 'a.ts' }),
        makeNode({ type: 'module', name: 'a', qualifiedName: 'a.ts', filePath: 'a.ts' }),
        makeNode({ type: 'function', name: 'fn3', qualifiedName: 'b.py::fn3', filePath: 'b.py', language: 'python' }),
      ]);

      const stats = graph.getStats();
      expect(stats.totalNodes).toBe(4);
      expect(stats.nodesByType.function).toBe(3);
      expect(stats.nodesByType.module).toBe(1);
      expect(stats.languageDistribution.typescript).toBe(3);
      expect(stats.languageDistribution.python).toBe(1);
    });

    it('returns zero counts for empty database', () => {
      const stats = graph.getStats();
      expect(stats.totalNodes).toBe(0);
      expect(stats.totalEdges).toBe(0);
      expect(stats.nodesByType).toEqual({});
      expect(stats.edgesByType).toEqual({});
      expect(stats.languageDistribution).toEqual({});
    });
  });

  // ── Build metadata ───────────────────────────────────────────────

  describe('build meta', () => {
    it('sets and gets a value', () => {
      graph.setBuildMeta('graph_version', '1');
      expect(graph.getBuildMeta('graph_version')).toBe('1');
    });

    it('upserts on set', () => {
      graph.setBuildMeta('graph_version', '1');
      graph.setBuildMeta('graph_version', '2');
      expect(graph.getBuildMeta('graph_version')).toBe('2');
    });

    it('returns undefined for non-existent key', () => {
      expect(graph.getBuildMeta('nonexistent')).toBeUndefined();
    });
  });

  // ── Feature operations ───────────────────────────────────────────

  describe('features', () => {
    it('adds and retrieves a feature', () => {
      graph.addFeature({
        id: 'auth',
        name: 'Authentication',
        description: 'Auth and session management',
        moduleCount: 3,
        primaryModules: ['src/lib/auth.ts', 'src/routes/auth.ts'],
        detectedVia: 'louvain',
      });

      const features = graph.getFeatures();
      expect(features).toHaveLength(1);
      expect(features[0].name).toBe('Authentication');
      expect(features[0].description).toBe('Auth and session management');
      expect(features[0].module_count).toBe(3);
      expect(JSON.parse(features[0].primary_modules)).toEqual(['src/lib/auth.ts', 'src/routes/auth.ts']);
      expect(features[0].detected_via).toBe('louvain');
    });
  });

  // ── File-based database ──────────────────────────────────────────

  describe('file-based database', () => {
    it('persists data to disk', () => {

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kodegraf-test-'));
      const dbPath = path.join(tmpDir, 'test-graph.db');

      try {
        // Write
        const g1 = new Graph(dbPath);
        g1.addNodes([makeNode()]);
        g1.setBuildMeta('graph_version', '1');
        g1.close();

        // Read back
        const g2 = new Graph(dbPath);
        const stats = g2.getStats();
        expect(stats.totalNodes).toBe(1);
        expect(g2.getBuildMeta('graph_version')).toBe('1');
        g2.close();
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });
});
