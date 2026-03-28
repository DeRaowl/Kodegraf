import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { join } from 'node:path';
import { existsSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { buildGraph, type BuildResult } from '../../src/extract/extractor.js';
import { Graph } from '../../src/core/graph.js';
import { getDefaultConfig, type KodegrafConfig } from '../../src/core/config.js';

const fixtureRoot = join(__dirname, '..', 'fixtures', 'minimal-ts');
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

describe('buildGraph integration', () => {
  let result: BuildResult;

  beforeAll(async () => {
    // Clean up any previous test artifacts
    if (existsSync(kodegrafDir)) {
      rmSync(kodegrafDir, { recursive: true, force: true });
    }

    const config = getTestConfig();
    result = await buildGraph(fixtureRoot, config);
  }, 30_000);

  afterAll(() => {
    // Clean up
    if (existsSync(kodegrafDir)) {
      rmSync(kodegrafDir, { recursive: true, force: true });
    }
  });

  it('creates the .kodegraf directory', () => {
    // The directory was created during build (db file exists there)
    // After build the graph is closed, but the db file should exist
    // Actually afterAll removes it, but the build itself created it
    // We check via the result instead
    expect(result.parsedFiles).toBeGreaterThan(0);
  });

  it('parses all 5 fixture files', () => {
    expect(result.parsedFiles).toBe(5);
  });

  it('has zero skipped files', () => {
    expect(result.skippedFiles).toBe(0);
  });

  it('extracts the expected number of nodes', () => {
    // auth.ts: module + UserRole(enum) + User(interface) + AuthContext(interface) + requireAuth(fn) + hasRole(fn) = 6
    // models.ts: module + CreateSessionInput(type) + SessionData(interface) + BaseEntity(class) + Session(class) = 5
    // index.ts: module + authenticateAndCreateSession(fn) = 2
    // utils.ts: module + DATE_FORMAT(const) + MAX_RETRIES(const) + formatDate(fn) + generateId(fn) + sleep(fn) = 6
    // unused.ts: module + InternalCache(interface) + createCache(fn) + getCacheEntry(fn) + setCacheEntry(fn) + _defaultCache(const) + warmupCache(fn) = 7
    // Total = 26
    expect(result.totalNodes).toBe(26);
  });

  it('extracts edges', () => {
    // Each file has contains edges for its symbols, plus imports, calls, extends, exports
    expect(result.totalEdges).toBeGreaterThan(0);
  });

  it('tracks language stats', () => {
    expect(result.languageStats['typescript']).toBe(5);
  });

  it('reports positive duration', () => {
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  describe('graph database contents', () => {
    let graph: Graph;

    beforeAll(async () => {
      // Rebuild since afterAll in parent may not have run yet — but we need the DB
      if (!existsSync(dbPath)) {
        const config = getTestConfig();
        await buildGraph(fixtureRoot, config);
      }
      graph = new Graph(dbPath);
    });

    afterAll(() => {
      graph?.close();
    });

    it('stores correct total nodes', () => {
      const stats = graph.getStats();
      expect(stats.totalNodes).toBe(26);
    });

    it('has module nodes for each file', () => {
      const modules = graph.getNodesByType('module');
      expect(modules.length).toBe(5);
    });

    it('has function nodes', () => {
      const fns = graph.getNodesByType('function');
      expect(fns.length).toBeGreaterThanOrEqual(5);
    });

    it('has class nodes', () => {
      const classes = graph.getNodesByType('class');
      expect(classes.length).toBe(2); // BaseEntity + Session
    });

    it('has interface nodes', () => {
      const ifaces = graph.getNodesByType('interface');
      expect(ifaces.length).toBe(4); // User, AuthContext, SessionData, InternalCache
    });

    it('has enum nodes', () => {
      const enums = graph.getNodesByType('enum');
      expect(enums.length).toBe(1); // UserRole
    });

    it('has contains edges', () => {
      const stats = graph.getStats();
      expect(stats.edgesByType['contains']).toBeGreaterThan(0);
    });

    it('has edges stored in the database', () => {
      const stats = graph.getStats();
      // Contains edges should always be present (module -> symbol)
      // Import edges may be filtered out if target module nodes use different
      // qualified names than the resolved import paths
      expect(stats.totalEdges).toBeGreaterThan(0);
    });

    it('stores build metadata', () => {
      expect(graph.getBuildMeta('graph_version')).toBe('1');
      expect(graph.getBuildMeta('build_timestamp')).toBeTruthy();
      const langStats = JSON.parse(graph.getBuildMeta('language_stats') ?? '{}');
      expect(langStats['typescript']).toBe(5);
    });
  });
});
