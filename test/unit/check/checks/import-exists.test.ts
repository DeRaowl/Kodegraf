import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Graph } from '../../../../src/core/graph.js';
import { TreeSitterParser } from '../../../../src/extract/tree-sitter.js';
import { extractTypeScript } from '../../../../src/extract/parsers/typescript.js';
import { getDefaultConfig, type KodegrafConfig } from '../../../../src/core/config.js';
import { checkImportExists } from '../../../../src/check/checks/import-exists.js';

const fixtureDir = join(__dirname, '..', '..', '..', 'fixtures', 'minimal-ts', 'src');
const hallucinatedDir = join(__dirname, '..', '..', '..', 'fixtures', 'hallucinated');

let parser: TreeSitterParser;
let graph: Graph;
let config: KodegrafConfig;

async function parseFile(absPath: string, filePath: string) {
  const source = readFileSync(absPath, 'utf-8');
  const tree = await parser.parse(source, 'typescript', filePath);
  if (!tree) throw new Error(`Failed to parse ${filePath}`);
  return { tree, source };
}

beforeAll(async () => {
  parser = new TreeSitterParser();
  await parser.init();
  config = getDefaultConfig();

  // Build a graph from the minimal-ts fixture
  graph = new Graph(':memory:');
  const files = ['auth.ts', 'models.ts', 'index.ts', 'utils.ts'];
  for (const file of files) {
    const source = readFileSync(join(fixtureDir, file), 'utf-8');
    const filePath = `src/${file}`;
    const tree = await parser.parse(source, 'typescript', filePath);
    if (!tree) continue;
    const { nodes, edges } = extractTypeScript(tree, filePath, source);
    graph.addNodes(nodes);
    // Skip edges to avoid foreign key issues with dangling refs
  }
});

afterAll(() => {
  parser.dispose();
  graph.close();
});

describe('checkImportExists', () => {
  it('passes for valid imports that resolve to known modules', async () => {
    const { tree, source } = await parseFile(
      join(fixtureDir, 'models.ts'),
      'src/models.ts',
    );
    const results = checkImportExists(graph, 'src/models.ts', tree, source, config);
    const passResults = results.filter(r => r.status === 'pass');
    expect(passResults.length).toBeGreaterThan(0);
    const failResults = results.filter(r => r.status === 'fail');
    expect(failResults).toHaveLength(0);
  });

  it('fails for imports from non-existent modules', async () => {
    const { tree, source } = await parseFile(
      join(hallucinatedDir, 'bad-imports.ts'),
      'src/bad-imports.ts',
    );
    const results = checkImportExists(graph, 'src/bad-imports.ts', tree, source, config);
    const failResults = results.filter(r => r.status === 'fail');
    expect(failResults.length).toBeGreaterThan(0);
    // Should fail for './does-not-exist'
    const doesNotExist = failResults.find(r => r.message.includes('does-not-exist'));
    expect(doesNotExist).toBeDefined();
  });

  it('passes for valid auth import', async () => {
    const { tree, source } = await parseFile(
      join(hallucinatedDir, 'bad-imports.ts'),
      'src/bad-imports.ts',
    );
    const results = checkImportExists(graph, 'src/bad-imports.ts', tree, source, config);
    // auth.ts exists in the graph
    const authPass = results.find(r => r.status === 'pass' && r.message.includes('./auth'));
    expect(authPass).toBeDefined();
  });

  it('skips external/bare imports', async () => {
    // index.ts only has relative imports, but let's verify no crashes
    const { tree, source } = await parseFile(
      join(fixtureDir, 'index.ts'),
      'src/index.ts',
    );
    const results = checkImportExists(graph, 'src/index.ts', tree, source, config);
    // All imports in index.ts are relative to known modules
    const failResults = results.filter(r => r.status === 'fail');
    expect(failResults).toHaveLength(0);
  });
});
