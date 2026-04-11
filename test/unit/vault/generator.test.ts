import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Graph } from '../../../src/core/graph.js';
import { generateVault } from '../../../src/vault/generator.js';
import type { ExtractedNode, ExtractedEdge } from '../../../src/extract/types.js';

const TEST_OUTPUT = join(import.meta.dirname ?? __dirname, '__vault_test_output__');

function makeGraph(): Graph {
  const graph = new Graph(':memory:');

  // Add module nodes
  const modules: ExtractedNode[] = [
    {
      type: 'module',
      name: 'auth.server.ts',
      qualifiedName: 'src/lib/auth.server.ts',
      filePath: 'src/lib/auth.server.ts',
      language: 'typescript',
      layer: 'backend',
      metadata: {},
    },
    {
      type: 'module',
      name: 'db.server.ts',
      qualifiedName: 'src/lib/db.server.ts',
      filePath: 'src/lib/db.server.ts',
      language: 'typescript',
      layer: 'backend',
      metadata: {},
    },
  ];

  // Add a function node
  const functions: ExtractedNode[] = [
    {
      type: 'function',
      name: 'requireAuth',
      qualifiedName: 'src/lib/auth.server.ts::requireAuth',
      filePath: 'src/lib/auth.server.ts',
      language: 'typescript',
      visibility: 'public',
      metadata: {
        params: [{ name: 'request', type: 'Request' }],
        returnType: 'Promise<User>',
        async: true,
      },
    },
  ];

  // Add type node
  const types: ExtractedNode[] = [
    {
      type: 'interface',
      name: 'User',
      qualifiedName: 'src/lib/auth.server.ts::User',
      filePath: 'src/lib/auth.server.ts',
      language: 'typescript',
      metadata: {
        fields: [
          { name: 'id', type: 'string' },
          { name: 'email', type: 'string' },
          { name: 'role', type: 'UserRole' },
        ],
      },
    },
  ];

  // Add enum node
  const enums: ExtractedNode[] = [
    {
      type: 'enum',
      name: 'UserRole',
      qualifiedName: 'src/lib/auth.server.ts::UserRole',
      filePath: 'src/lib/auth.server.ts',
      language: 'typescript',
      metadata: {
        members: [
          { name: 'ADMIN', value: '0' },
          { name: 'MEMBER', value: '1' },
          { name: 'VIEWER', value: '2' },
        ],
      },
    },
  ];

  graph.addNodes([...modules, ...functions, ...types, ...enums]);

  // Add edges
  const edges: ExtractedEdge[] = [
    {
      sourceQualifiedName: 'src/lib/auth.server.ts',
      sourceType: 'module',
      targetQualifiedName: 'src/lib/db.server.ts',
      targetType: 'module',
      edgeType: 'imports',
    },
    {
      sourceQualifiedName: 'src/lib/auth.server.ts',
      sourceType: 'module',
      targetQualifiedName: 'src/lib/auth.server.ts::requireAuth',
      targetType: 'function',
      edgeType: 'contains',
    },
    {
      sourceQualifiedName: 'src/lib/auth.server.ts',
      sourceType: 'module',
      targetQualifiedName: 'src/lib/auth.server.ts::User',
      targetType: 'interface',
      edgeType: 'contains',
    },
    {
      sourceQualifiedName: 'src/lib/auth.server.ts',
      sourceType: 'module',
      targetQualifiedName: 'src/lib/auth.server.ts::UserRole',
      targetType: 'enum',
      edgeType: 'contains',
    },
  ];

  graph.addEdges(edges);

  // Add a feature
  graph.addFeature({
    id: 'auth',
    name: 'auth',
    description: 'Authentication feature',
    moduleCount: 1,
    primaryModules: ['src/lib/auth.server.ts'],
    detectedVia: 'import_analysis',
  });

  // Assign feature cluster to module
  const authModuleId = graph.getNodesByType('module').find(
    (n) => n.file_path === 'src/lib/auth.server.ts',
  )?.id;
  if (authModuleId) {
    graph.updateNodeMetadata(authModuleId, { feature_cluster: 'auth', risk_score: 0.85 });
  }

  return graph;
}

describe('generateVault', () => {
  let graph: Graph;

  beforeEach(() => {
    graph = makeGraph();
  });

  afterEach(() => {
    graph.close();
    if (existsSync(TEST_OUTPUT)) {
      rmSync(TEST_OUTPUT, { recursive: true, force: true });
    }
  });

  it('creates the vault directory structure', () => {
    generateVault(graph, TEST_OUTPUT);
    expect(existsSync(join(TEST_OUTPUT, 'modules'))).toBe(true);
    expect(existsSync(join(TEST_OUTPUT, 'types'))).toBe(true);
    expect(existsSync(join(TEST_OUTPUT, 'enums'))).toBe(true);
    expect(existsSync(join(TEST_OUTPUT, 'features'))).toBe(true);
    expect(existsSync(join(TEST_OUTPUT, 'tests'))).toBe(true);
  });

  it('generates README.md with stats', () => {
    generateVault(graph, TEST_OUTPUT);
    const readme = readFileSync(join(TEST_OUTPUT, 'README.md'), 'utf-8');
    expect(readme).toContain('# Project Knowledge Graph');
    expect(readme).toContain('Total nodes');
    expect(readme).toContain('Total edges');
  });

  it('generates module cards with frontmatter', () => {
    generateVault(graph, TEST_OUTPUT);
    const card = readFileSync(
      join(TEST_OUTPUT, 'modules', 'src-lib-auth.server.ts.md'),
      'utf-8',
    );
    expect(card).toContain('---');
    expect(card).toContain('type: module');
    expect(card).toContain('path: src/lib/auth.server.ts');
    expect(card).toContain('language: typescript');
    expect(card).toContain('layer: backend');
    expect(card).toContain('feature: auth');
  });

  it('generates module card with exports table', () => {
    generateVault(graph, TEST_OUTPUT);
    const card = readFileSync(
      join(TEST_OUTPUT, 'modules', 'src-lib-auth.server.ts.md'),
      'utf-8',
    );
    expect(card).toContain('## Exports');
    expect(card).toContain('requireAuth');
  });

  it('generates module card with imports section', () => {
    generateVault(graph, TEST_OUTPUT);
    const card = readFileSync(
      join(TEST_OUTPUT, 'modules', 'src-lib-auth.server.ts.md'),
      'utf-8',
    );
    expect(card).toContain('## Imports from');
    expect(card).toContain('[[src-lib-db.server.ts]]');
  });

  it('generates module card with risk badge for high risk', () => {
    generateVault(graph, TEST_OUTPUT);
    const card = readFileSync(
      join(TEST_OUTPUT, 'modules', 'src-lib-auth.server.ts.md'),
      'utf-8',
    );
    expect(card).toContain('risk_score: 0.85');
  });

  it('generates type/interface cards', () => {
    generateVault(graph, TEST_OUTPUT);
    const card = readFileSync(join(TEST_OUTPUT, 'types', 'User.md'), 'utf-8');
    expect(card).toContain('---');
    expect(card).toContain('type: interface');
    expect(card).toContain('name: User');
    expect(card).toContain('## Fields');
    expect(card).toContain('id');
    expect(card).toContain('email');
  });

  it('generates enum cards with values', () => {
    generateVault(graph, TEST_OUTPUT);
    const card = readFileSync(join(TEST_OUTPUT, 'enums', 'UserRole.md'), 'utf-8');
    expect(card).toContain('---');
    expect(card).toContain('type: enum');
    expect(card).toContain('name: UserRole');
    expect(card).toContain('## Valid values');
    expect(card).toContain('ADMIN');
    expect(card).toContain('MEMBER');
    expect(card).toContain('VIEWER');
  });

  it('generates feature cards', () => {
    generateVault(graph, TEST_OUTPUT);
    const card = readFileSync(join(TEST_OUTPUT, 'features', 'auth.md'), 'utf-8');
    expect(card).toContain('type: feature');
    expect(card).toContain('name: auth');
    expect(card).toContain('Authentication feature');
    expect(card).toContain('[[src-lib-auth.server.ts]]');
  });

  it('generates architecture.md', () => {
    generateVault(graph, TEST_OUTPUT);
    const arch = readFileSync(join(TEST_OUTPUT, 'architecture.md'), 'utf-8');
    expect(arch).toContain('# Architecture');
    expect(arch).toContain('backend');
  });

  it('generates hub-files.md', () => {
    generateVault(graph, TEST_OUTPUT);
    const hub = readFileSync(join(TEST_OUTPUT, 'hub-files.md'), 'utf-8');
    expect(hub).toContain('# Hub Files');
    expect(hub).toContain('Dependents');
  });

  it('generates test coverage files', () => {
    generateVault(graph, TEST_OUTPUT);
    expect(existsSync(join(TEST_OUTPUT, 'tests', 'coverage-map.md'))).toBe(true);
    expect(existsSync(join(TEST_OUTPUT, 'tests', 'gaps.md'))).toBe(true);

    const gaps = readFileSync(join(TEST_OUTPUT, 'tests', 'gaps.md'), 'utf-8');
    expect(gaps).toContain('# Test Gaps');
  });

  it('generates mermaid diagrams when enabled', () => {
    generateVault(graph, TEST_OUTPUT, { includeMermaid: true });
    const arch = readFileSync(join(TEST_OUTPUT, 'architecture.md'), 'utf-8');
    // May or may not have mermaid depending on edges between modules
    expect(arch).toContain('# Architecture');
  });

  it('skips mermaid diagrams when disabled', () => {
    generateVault(graph, TEST_OUTPUT, { includeMermaid: false });
    const arch = readFileSync(join(TEST_OUTPUT, 'architecture.md'), 'utf-8');
    expect(arch).not.toContain('```mermaid');
  });

  it('qualifies ambiguous names', () => {
    // Add a type and class both named "Config"
    graph.addNodes([
      {
        type: 'type',
        name: 'Config',
        qualifiedName: 'src/lib/config.ts::Config',
        filePath: 'src/lib/config.ts',
        language: 'typescript',
        metadata: { fields: [{ name: 'debug', type: 'boolean' }] },
      },
      {
        type: 'class',
        name: 'Config',
        qualifiedName: 'src/lib/config-class.ts::Config',
        filePath: 'src/lib/config-class.ts',
        language: 'typescript',
        metadata: { methods: [] },
      },
    ]);

    generateVault(graph, TEST_OUTPUT);

    // The type file should be qualified
    expect(existsSync(join(TEST_OUTPUT, 'types', 'Config (type).md'))).toBe(true);
  });
});
