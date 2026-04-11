import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Graph } from '../../../src/core/graph.js';
import { generateArchitectureMap } from '../../../src/intelligence/architecture.js';
import { generateNodeId } from '../../../src/utils/hash.js';
import type { ExtractedNode, ExtractedEdge } from '../../../src/extract/types.js';

// ── Helpers ──────────────────────────────────────────────────────────

function makeModule(filePath: string): ExtractedNode {
  return {
    type: 'module',
    name: filePath,
    qualifiedName: filePath,
    filePath,
    language: 'typescript',
    visibility: 'export',
    metadata: {},
  };
}

function makeFunction(name: string, filePath: string): ExtractedNode {
  return {
    type: 'function',
    name,
    qualifiedName: `${filePath}::${name}`,
    filePath,
    language: 'typescript',
    visibility: 'export',
    metadata: { params: [], async: false },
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

// ── Tests ────────────────────────────────────────────────────────────

describe('generateArchitectureMap', () => {
  let graph: Graph;

  beforeEach(() => {
    graph = new Graph(':memory:');
  });

  afterEach(() => {
    graph.close();
  });

  it('generates summary for empty graph', () => {
    const result = generateArchitectureMap(graph);
    expect(result).toContain('Codebase: 0 files');
    expect(result).toContain('0 features');
  });

  it('generates overview line with correct counts', () => {
    graph.addNodes([
      makeModule('src/core/graph.ts'),
      makeModule('src/core/config.ts'),
      makeFunction('createGraph', 'src/core/graph.ts'),
      makeFunction('loadConfig', 'src/core/config.ts'),
      makeFunction('saveConfig', 'src/core/config.ts'),
    ]);

    const result = generateArchitectureMap(graph);
    // 2 modules, 3 functions = 3 symbols
    expect(result).toContain('Codebase: 2 files, 3 symbols');
  });

  it('includes tech stack from language distribution', () => {
    graph.addNodes([
      makeModule('src/core/graph.ts'),
      makeModule('src/core/config.ts'),
    ]);

    const result = generateArchitectureMap(graph);
    expect(result).toContain('Tech: typescript');
  });

  it('prefers build_meta language_stats when available', () => {
    graph.addNodes([
      makeModule('src/core/graph.ts'),
    ]);
    graph.setBuildMeta('language_stats', JSON.stringify({ TypeScript: 50, JavaScript: 10 }));

    const result = generateArchitectureMap(graph);
    expect(result).toContain('Tech: TypeScript (50), JavaScript (10)');
  });

  it('includes features with file counts', () => {
    graph.addNodes([
      makeModule('src/core/graph.ts'),
      makeModule('src/core/config.ts'),
    ]);

    graph.addFeature({
      id: 'auth',
      name: 'auth',
      moduleCount: 8,
      primaryModules: [],
    });
    graph.addFeature({
      id: 'billing',
      name: 'billing',
      moduleCount: 6,
      primaryModules: [],
    });

    const result = generateArchitectureMap(graph);
    expect(result).toContain('Features:');
    expect(result).toContain('auth (8 files)');
    expect(result).toContain('billing (6 files)');
  });

  it('sorts features by module count descending', () => {
    graph.addNodes([makeModule('src/a.ts')]);

    graph.addFeature({ id: 'small', name: 'small', moduleCount: 2 });
    graph.addFeature({ id: 'large', name: 'large', moduleCount: 10 });
    graph.addFeature({ id: 'medium', name: 'medium', moduleCount: 5 });

    const result = generateArchitectureMap(graph);
    const featuresLine = result.split('\n').find((l) => l.startsWith('Features:'));
    expect(featuresLine).toBeDefined();
    // large should come before medium, medium before small
    const largeIdx = featuresLine!.indexOf('large');
    const mediumIdx = featuresLine!.indexOf('medium');
    const smallIdx = featuresLine!.indexOf('small');
    expect(largeIdx).toBeLessThan(mediumIdx);
    expect(mediumIdx).toBeLessThan(smallIdx);
  });

  it('identifies hub files sorted by dependent count', () => {
    // Create a hub module that many others import
    const modules = [
      makeModule('src/core/db.ts'),
      makeModule('src/routes/users.ts'),
      makeModule('src/routes/posts.ts'),
      makeModule('src/routes/comments.ts'),
      makeModule('src/routes/tags.ts'),
    ];
    graph.addNodes(modules);

    const edges = [
      makeImportEdge('src/routes/users.ts', 'src/core/db.ts'),
      makeImportEdge('src/routes/posts.ts', 'src/core/db.ts'),
      makeImportEdge('src/routes/comments.ts', 'src/core/db.ts'),
      makeImportEdge('src/routes/tags.ts', 'src/core/db.ts'),
    ];
    graph.addEdges(edges);

    const result = generateArchitectureMap(graph);
    expect(result).toContain('Hub files (change carefully):');
    expect(result).toContain('db.ts (4 deps)');
  });

  it('includes feature dependency flow', () => {
    // Two features: api depends on core
    const modules = [
      makeModule('src/core/graph.ts'),
      makeModule('src/core/config.ts'),
      makeModule('src/api/routes.ts'),
      makeModule('src/api/handler.ts'),
    ];
    graph.addNodes(modules);

    // Assign feature clusters
    graph.updateNodeMetadata(generateNodeId('module', 'src/core/graph.ts'), { feature_cluster: 'core' });
    graph.updateNodeMetadata(generateNodeId('module', 'src/core/config.ts'), { feature_cluster: 'core' });
    graph.updateNodeMetadata(generateNodeId('module', 'src/api/routes.ts'), { feature_cluster: 'api' });
    graph.updateNodeMetadata(generateNodeId('module', 'src/api/handler.ts'), { feature_cluster: 'api' });

    // api imports core
    graph.addEdges([
      makeImportEdge('src/api/routes.ts', 'src/core/graph.ts'),
      makeImportEdge('src/api/handler.ts', 'src/core/config.ts'),
    ]);

    graph.addFeature({ id: 'core', name: 'core', moduleCount: 2 });
    graph.addFeature({ id: 'api', name: 'api', moduleCount: 2 });

    const result = generateArchitectureMap(graph);
    expect(result).toContain('Dependencies:');
    expect(result).toContain('api -> core');
  });

  it('output is under 20 lines', () => {
    // Create a moderately sized graph
    const modules: ExtractedNode[] = [];
    const edges: ExtractedEdge[] = [];

    for (let i = 0; i < 20; i++) {
      modules.push(makeModule(`src/mod/file${i}.ts`));
      modules.push(makeFunction(`fn${i}`, `src/mod/file${i}.ts`));
    }
    graph.addNodes(modules);

    // Some import edges
    for (let i = 1; i < 20; i++) {
      edges.push(makeImportEdge(`src/mod/file${i}.ts`, 'src/mod/file0.ts'));
    }
    graph.addEdges(edges);

    graph.addFeature({ id: 'mod', name: 'mod', moduleCount: 20 });
    graph.setBuildMeta('language_stats', JSON.stringify({ TypeScript: 40 }));

    const result = generateArchitectureMap(graph);
    const lineCount = result.split('\n').length;
    expect(lineCount).toBeLessThanOrEqual(20);
  });

  it('generates complete summary from a populated graph', () => {
    // Build a realistic small graph
    graph.addNodes([
      makeModule('src/core/graph.ts'),
      makeModule('src/core/config.ts'),
      makeModule('src/extract/parser.ts'),
      makeModule('src/extract/walker.ts'),
      makeFunction('createGraph', 'src/core/graph.ts'),
      makeFunction('loadConfig', 'src/core/config.ts'),
      makeFunction('parseFile', 'src/extract/parser.ts'),
    ]);

    graph.addEdges([
      makeImportEdge('src/extract/parser.ts', 'src/core/graph.ts'),
      makeImportEdge('src/extract/walker.ts', 'src/core/graph.ts'),
      makeImportEdge('src/extract/parser.ts', 'src/core/config.ts'),
    ]);

    graph.addFeature({ id: 'core', name: 'core', moduleCount: 2 });
    graph.addFeature({ id: 'extract', name: 'extract', moduleCount: 2 });

    const result = generateArchitectureMap(graph);
    const lines = result.split('\n');

    // Verify structure
    expect(lines[0]).toMatch(/^Codebase: \d+ files/);
    expect(result).toContain('Features:');
    expect(result).toContain('Hub files');
    expect(result).toContain('graph.ts');
  });
});
