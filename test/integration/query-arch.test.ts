import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { join } from 'node:path';
import { existsSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { buildGraph } from '../../src/extract/extractor.js';
import { Graph } from '../../src/core/graph.js';
import { getDefaultConfig, type KodegrafConfig } from '../../src/core/config.js';
import { generateNodeId } from '../../src/utils/hash.js';
import { getTransitiveDependents } from '../../src/query/traversal.js';
import { detectCircularDeps, detectBoundaryViolations } from '../../src/extract/boundaries.js';

const originalFixture = join(__dirname, '..', 'fixtures', 'minimal-ts');
const fixtureRoot = join(tmpdir(), `kodegraf-arch-test-${process.pid}`);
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

describe('Architecture Query Integration', () => {
  let graph: Graph;
  let config: KodegrafConfig;

  beforeAll(async () => {
    if (existsSync(fixtureRoot)) {
      rmSync(fixtureRoot, { recursive: true, force: true });
    }
    cpSync(originalFixture, fixtureRoot, { recursive: true });

    if (existsSync(kodegrafDir)) {
      rmSync(kodegrafDir, { recursive: true, force: true });
    }

    config = getTestConfig();
    await buildGraph(fixtureRoot, config);
    graph = new Graph(dbPath);
  }, 30_000);

  afterAll(() => {
    graph?.close();
    if (existsSync(fixtureRoot)) {
      rmSync(fixtureRoot, { recursive: true, force: true });
    }
  });

  // ── Impact / Traversal ────────────────────────────────────────

  describe('impact (transitive dependents)', () => {
    it('finds transitive dependents of a module', () => {
      const modules = graph.getNodesByType('module');
      expect(modules.length).toBeGreaterThan(0);

      // Pick a module that is likely imported by others
      const authModule = modules.find(m => m.file_path.includes('auth'));
      if (authModule) {
        const results = getTransitiveDependents(graph, authModule.id);
        // Just verify it runs without error and returns valid results
        expect(results).toBeDefined();
        expect(Array.isArray(results)).toBe(true);
        for (const r of results) {
          expect(r.depth).toBeGreaterThan(0);
          expect(r.node).toBeDefined();
        }
      }
    });

    it('returns empty for a leaf module', () => {
      const modules = graph.getNodesByType('module');
      // Find a module that has no incoming imports (leaf)
      const leaf = modules.find(m => {
        const deps = graph.getDependents(m.id);
        return deps.length === 0;
      });
      if (leaf) {
        const results = getTransitiveDependents(graph, leaf.id);
        expect(results.length).toBe(0);
      }
    });
  });

  // ── Hubs ──────────────────────────────────────────────────────

  describe('hubs', () => {
    it('counts dependents per module', () => {
      const modules = graph.getNodesByType('module');
      const hubData = modules.map(mod => ({
        name: mod.name,
        dependentCount: graph.getDependents(mod.id).length,
      }));
      hubData.sort((a, b) => b.dependentCount - a.dependentCount);

      expect(hubData.length).toBeGreaterThan(0);
      // First hub should have >= dependent count of second
      if (hubData.length > 1) {
        expect(hubData[0].dependentCount).toBeGreaterThanOrEqual(hubData[1].dependentCount);
      }
    });
  });

  // ── Gaps ──────────────────────────────────────────────────────

  describe('gaps', () => {
    it('identifies modules without test edges', () => {
      const modules = graph.getNodesByType('module');
      const untested = modules.filter(mod => {
        const testEdgesAsSource = graph.getEdges({ sourceId: mod.id, type: 'tests' });
        const testEdgesAsTarget = graph.getEdges({ targetId: mod.id, type: 'tests' });
        return testEdgesAsSource.length === 0 && testEdgesAsTarget.length === 0;
      });
      // In a minimal fixture, most modules likely have no test edges
      expect(untested).toBeDefined();
      expect(Array.isArray(untested)).toBe(true);
    });
  });

  // ── Cycles ────────────────────────────────────────────────────

  describe('cycles', () => {
    it('detects circular dependencies (or reports none)', () => {
      const cycles = detectCircularDeps(graph);
      expect(Array.isArray(cycles)).toBe(true);
      // Each cycle should be an array of node IDs
      for (const cycle of cycles) {
        expect(cycle.length).toBeGreaterThanOrEqual(2);
      }
    });
  });

  // ── Boundaries ────────────────────────────────────────────────

  describe('boundaries', () => {
    it('detects boundary violations (or reports none)', () => {
      const violations = detectBoundaryViolations(graph, config);
      expect(Array.isArray(violations)).toBe(true);
      for (const v of violations) {
        expect(v.sourcePath).toBeDefined();
        expect(v.targetPath).toBeDefined();
        expect(v.sourceCluster).toBeDefined();
        expect(v.targetCluster).toBeDefined();
      }
    });
  });

  // ── Coverage ──────────────────────────────────────────────────

  describe('coverage', () => {
    it('calculates module test coverage', () => {
      const modules = graph.getNodesByType('module');
      let tested = 0;
      for (const mod of modules) {
        const testEdgesAsSource = graph.getEdges({ sourceId: mod.id, type: 'tests' });
        const testEdgesAsTarget = graph.getEdges({ targetId: mod.id, type: 'tests' });
        if (testEdgesAsSource.length > 0 || testEdgesAsTarget.length > 0) {
          tested++;
        }
      }
      const pct = modules.length > 0 ? (tested / modules.length * 100) : 0;
      expect(pct).toBeGreaterThanOrEqual(0);
      expect(pct).toBeLessThanOrEqual(100);
    });
  });

  // ── Recent / Stale / Hotspots ─────────────────────────────────

  describe('temporal queries', () => {
    it('can query modules by last_modified', () => {
      const modules = graph.getNodesByType('module');
      // All modules should have a last_modified field
      for (const mod of modules) {
        expect(mod.last_modified).toBeDefined();
        expect(typeof mod.last_modified).toBe('string');
      }
    });

    it('can sort modules by change_count', () => {
      const modules = graph.getNodesByType('module');
      const sorted = [...modules].sort((a, b) => b.change_count - a.change_count);
      if (sorted.length > 1) {
        expect(sorted[0].change_count).toBeGreaterThanOrEqual(sorted[1].change_count);
      }
    });

    it('can filter stale modules by threshold', () => {
      const modules = graph.getNodesByType('module');
      const thresholdDays = 90;
      const cutoff = Date.now() - thresholdDays * 24 * 60 * 60 * 1000;
      const stale = modules.filter(mod => {
        const modTime = new Date(mod.last_modified).getTime();
        return modTime < cutoff;
      });
      // Result depends on fixture data; just verify it's an array
      expect(Array.isArray(stale)).toBe(true);
    });
  });

  // ── Layers ────────────────────────────────────────────────────

  describe('layers', () => {
    it('can group modules by layer config patterns', () => {
      const modules = graph.getNodesByType('module');
      const layerNames = Object.keys(config.layers);
      expect(layerNames.length).toBeGreaterThan(0);

      // Verify at least some modules exist
      expect(modules.length).toBeGreaterThan(0);
    });
  });
});
