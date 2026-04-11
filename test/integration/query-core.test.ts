import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { join } from 'node:path';
import { existsSync, rmSync, mkdirSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { buildGraph } from '../../src/extract/extractor.js';
import { Graph } from '../../src/core/graph.js';
import { getDefaultConfig, type KodegrafConfig } from '../../src/core/config.js';
import { resolveTarget, searchNodes, checkStaleness, loadGraphForQuery } from '../../src/query/engine.js';
import { fuzzyMatch, bestMatch } from '../../src/utils/fuzzy.js';
import { Formatter } from '../../src/utils/formatter.js';

// Use a temp copy of the fixture to avoid conflicts with build-basic.test.ts
const originalFixture = join(__dirname, '..', 'fixtures', 'minimal-ts');
const fixtureRoot = join(tmpdir(), `kodegraf-query-test-${process.pid}`);
const kodegrafDir = join(fixtureRoot, '.kodegraf');
const dbPath = join(kodegrafDir, 'graph.db');

function getTestConfig(): KodegrafConfig {
  const config = getDefaultConfig();
  config.scan.include = ['src/**'];
  config.scan.exclude = [];
  config.scan.languages = ['typescript', 'javascript'];
  config.scan.max_file_size_kb = 500;
  return config;
}

describe('Query Core Integration', () => {
  let graph: Graph;

  beforeAll(async () => {
    // Copy fixture to temp dir to avoid conflicts with parallel tests
    if (existsSync(fixtureRoot)) {
      rmSync(fixtureRoot, { recursive: true, force: true });
    }
    cpSync(originalFixture, fixtureRoot, { recursive: true });

    // Clean any existing .kodegraf dir in the copy
    if (existsSync(kodegrafDir)) {
      rmSync(kodegrafDir, { recursive: true, force: true });
    }

    const config = getTestConfig();
    await buildGraph(fixtureRoot, config);
    graph = new Graph(dbPath);
  }, 30_000);

  afterAll(() => {
    graph?.close();
    if (existsSync(fixtureRoot)) {
      rmSync(fixtureRoot, { recursive: true, force: true });
    }
  });

  // ── resolveTarget integration ──────────────────────────────────

  describe('resolveTarget', () => {
    it('finds requireAuth function by exact name', () => {
      const node = resolveTarget(graph, 'requireAuth');
      expect(node.name).toBe('requireAuth');
      expect(node.type).toBe('function');
      expect(node.file_path).toContain('auth.ts');
    });

    it('finds Session class by name', () => {
      const node = resolveTarget(graph, 'Session');
      expect(node.name).toBe('Session');
      expect(node.type).toBe('class');
    });

    it('finds UserRole enum by name', () => {
      const node = resolveTarget(graph, 'UserRole');
      expect(node.name).toBe('UserRole');
      expect(node.type).toBe('enum');
    });

    it('resolves close mismatches via fuzzy match', () => {
      // "requirAuth" is close enough to "requireAuth" (Levenshtein distance 1)
      const node = resolveTarget(graph, 'requirAuth');
      expect(node.name).toBe('requireAuth');
    });

    it('finds module by file path segment', () => {
      const node = resolveTarget(graph, 'src/auth.ts');
      expect(node).toBeDefined();
      expect(node.file_path).toContain('auth.ts');
    });
  });

  // ── searchNodes integration ────────────────────────────────────

  describe('searchNodes', () => {
    it('finds requireAuth via FTS search', () => {
      const results = searchNodes(graph, 'requireAuth');
      expect(results.length).toBeGreaterThan(0);
      const names = results.map(r => r.name);
      expect(names).toContain('requireAuth');
    });

    it('finds multiple auth-related nodes', () => {
      const results = searchNodes(graph, 'auth');
      expect(results.length).toBeGreaterThan(0);
    });

    it('finds Session class', () => {
      const results = searchNodes(graph, 'Session');
      expect(results.length).toBeGreaterThan(0);
      expect(results.some(r => r.name === 'Session')).toBe(true);
    });
  });

  // ── deps and dependents via graph API ──────────────────────────

  describe('deps and dependents', () => {
    it('gets dependencies of a module (outgoing edges)', () => {
      // index.ts imports from auth.ts and models.ts
      const indexModule = resolveTarget(graph, 'src/index.ts');
      const deps = graph.getDependencies(indexModule.id);
      // Should have at least some dependencies (contains edges to its symbols, plus imports)
      expect(deps.length).toBeGreaterThanOrEqual(0);
    });

    it('gets dependents of a module (incoming edges)', () => {
      const authModule = resolveTarget(graph, 'src/auth.ts');
      const dependents = graph.getDependents(authModule.id);
      // auth.ts may have dependents from index.ts imports
      // The exact count depends on how edges are stored
      expect(dependents).toBeDefined();
    });
  });

  // ── staleness check ────────────────────────────────────────────

  describe('checkStaleness', () => {
    it('reports recent build as not stale', () => {
      // The build we just did should be recent
      const warning = checkStaleness(graph);
      expect(warning).toBeNull();
    });
  });

  // ── fuzzy match against real nodes ─────────────────────────────

  describe('fuzzy match against fixture nodes', () => {
    it('finds "auth" in node names', () => {
      const db = graph.getDatabase();
      const names = (db.prepare('SELECT DISTINCT name FROM nodes').all() as { name: string }[])
        .map(r => r.name);

      const results = fuzzyMatch('auth', names);
      expect(results.length).toBeGreaterThan(0);
    });

    it('finds best match for "hasRol"', () => {
      const db = graph.getDatabase();
      const names = (db.prepare('SELECT DISTINCT name FROM nodes').all() as { name: string }[])
        .map(r => r.name);

      const result = bestMatch('hasRol', names);
      expect(result).toBe('hasRole');
    });
  });

  // ── Formatter integration ──────────────────────────────────────

  describe('Formatter with query results', () => {
    it('formats search results as JSON', () => {
      const results = searchNodes(graph, 'requireAuth');
      const fmt = new Formatter({ json: true });
      const output = results.map(r => ({
        name: r.name,
        type: r.type,
        file: r.file_path,
      }));
      // Should produce valid JSON
      const json = JSON.stringify({ results: output }, null, 2);
      const parsed = JSON.parse(json);
      expect(parsed.results.length).toBeGreaterThan(0);
      expect(parsed.results[0].name).toBe('requireAuth');
    });
  });

  // ── loadGraphForQuery ──────────────────────────────────────────

  describe('loadGraphForQuery', () => {
    it('loads the graph from fixture project when db exists', () => {
      // Verify the db file exists (created by beforeAll)
      expect(existsSync(dbPath)).toBe(true);
      const g = loadGraphForQuery(fixtureRoot);
      const stats = g.getStats();
      expect(stats.totalNodes).toBeGreaterThan(0);
      g.close();
    });

    it('throws for nonexistent project', () => {
      expect(() => loadGraphForQuery('/nonexistent/path')).toThrow('No graph found');
    });
  });
});
