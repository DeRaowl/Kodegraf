import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Graph } from '../../../../src/core/graph.js';
import { TreeSitterParser } from '../../../../src/extract/tree-sitter.js';
import { extractTypeScript } from '../../../../src/extract/parsers/typescript.js';
import { getDefaultConfig, type KodegrafConfig } from '../../../../src/core/config.js';
import { checkFnExists } from '../../../../src/check/checks/fn-exists.js';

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

describe('checkFnExists', () => {
  it('does not flag imported function calls', async () => {
    // index.ts calls requireAuth which is imported
    const { tree, source } = await parseFile(
      join(fixtureDir, 'index.ts'),
      'src/index.ts',
    );
    const results = checkFnExists(graph, 'src/index.ts', tree, source, config);
    const failResults = results.filter(r => r.status === 'fail');
    // requireAuth is imported, so it shouldn't be flagged
    const requireAuthFail = failResults.find(r => r.message.includes('requireAuth'));
    expect(requireAuthFail).toBeUndefined();
  });

  it('flags calls to unknown functions', async () => {
    const { tree, source } = await parseFile(
      join(hallucinatedDir, 'bad-imports.ts'),
      'src/bad-imports.ts',
    );
    const results = checkFnExists(graph, 'src/bad-imports.ts', tree, source, config);
    const failResults = results.filter(r => r.status === 'fail');
    // unknownGlobalFunction is not imported, not local, and not in the graph
    const unknownFn = failResults.find(r => r.message.includes('unknownGlobalFunction'));
    expect(unknownFn).toBeDefined();
    expect(unknownFn!.message).toContain('does not exist in the codebase');
  });

  it('does not flag calls to locally declared functions', async () => {
    const { tree, source } = await parseFile(
      join(fixtureDir, 'utils.ts'),
      'src/utils.ts',
    );
    const results = checkFnExists(graph, 'src/utils.ts', tree, source, config);
    const failResults = results.filter(r => r.status === 'fail');
    // utils.ts uses setTimeout in sleep() — should not be flagged (builtin)
    expect(failResults).toHaveLength(0);
  });
});
