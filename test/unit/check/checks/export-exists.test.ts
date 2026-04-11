import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Graph } from '../../../../src/core/graph.js';
import { TreeSitterParser } from '../../../../src/extract/tree-sitter.js';
import { extractTypeScript } from '../../../../src/extract/parsers/typescript.js';
import { getDefaultConfig, type KodegrafConfig } from '../../../../src/core/config.js';
import { checkExportExists } from '../../../../src/check/checks/export-exists.js';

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
    const { nodes } = extractTypeScript(tree, filePath, source);
    graph.addNodes(nodes);
  }
});

afterAll(() => {
  parser.dispose();
  graph.close();
});

describe('checkExportExists', () => {
  it('passes for valid named imports', async () => {
    const { tree, source } = await parseFile(
      join(fixtureDir, 'index.ts'),
      'src/index.ts',
    );
    const results = checkExportExists(graph, 'src/index.ts', tree, source, config);
    // index.ts imports requireAuth, Session which exist in auth.ts and models.ts
    const passResults = results.filter(r => r.status === 'pass');
    expect(passResults.length).toBeGreaterThan(0);
  });

  it('fails for non-existent named imports', async () => {
    const { tree, source } = await parseFile(
      join(hallucinatedDir, 'bad-imports.ts'),
      'src/bad-imports.ts',
    );
    const results = checkExportExists(graph, 'src/bad-imports.ts', tree, source, config);
    const failResults = results.filter(r => r.status === 'fail');
    // fakeFunction doesn't exist in auth.ts
    const fakeFn = failResults.find(r => r.message.includes('fakeFunction'));
    expect(fakeFn).toBeDefined();
    expect(fakeFn!.message).toContain('is not exported from');
  });

  it('passes for valid imports like UserRole and requireAuth', async () => {
    const { tree, source } = await parseFile(
      join(hallucinatedDir, 'bad-imports.ts'),
      'src/bad-imports.ts',
    );
    const results = checkExportExists(graph, 'src/bad-imports.ts', tree, source, config);
    const passResults = results.filter(r => r.status === 'pass');
    const userRolePass = passResults.find(r => r.message.includes('UserRole'));
    const requireAuthPass = passResults.find(r => r.message.includes('requireAuth'));
    expect(userRolePass).toBeDefined();
    expect(requireAuthPass).toBeDefined();
  });
});
