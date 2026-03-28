import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Graph } from '../../../../src/core/graph.js';
import { TreeSitterParser } from '../../../../src/extract/tree-sitter.js';
import { extractTypeScript } from '../../../../src/extract/parsers/typescript.js';
import { getDefaultConfig, type KodegrafConfig } from '../../../../src/core/config.js';
import { checkEnumValue } from '../../../../src/check/checks/enum-value.js';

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

describe('checkEnumValue', () => {
  it('passes for valid enum member access', async () => {
    const { tree, source } = await parseFile(
      join(hallucinatedDir, 'bad-enums.ts'),
      'src/bad-enums.ts',
    );
    const results = checkEnumValue(graph, 'src/bad-enums.ts', tree, source, config);
    const passResults = results.filter(r => r.status === 'pass');
    // ADMIN and MEMBER are valid
    expect(passResults.length).toBeGreaterThanOrEqual(2);
  });

  it('fails for invalid enum member access', async () => {
    const { tree, source } = await parseFile(
      join(hallucinatedDir, 'bad-enums.ts'),
      'src/bad-enums.ts',
    );
    const results = checkEnumValue(graph, 'src/bad-enums.ts', tree, source, config);
    const failResults = results.filter(r => r.status === 'fail');
    // USER, SUPER_ADMIN, and GUEST don't exist on UserRole
    expect(failResults.length).toBeGreaterThanOrEqual(3);

    // Check that USER is reported
    const userFail = failResults.find(r => r.message.includes('USER'));
    expect(userFail).toBeDefined();
    expect(userFail!.checkId).toBe('enum-value');
  });

  it('includes valid member names in failure message', async () => {
    const { tree, source } = await parseFile(
      join(hallucinatedDir, 'bad-enums.ts'),
      'src/bad-enums.ts',
    );
    const results = checkEnumValue(graph, 'src/bad-enums.ts', tree, source, config);
    const failResults = results.filter(r => r.status === 'fail');

    // All failures should list valid members in the message
    for (const fail of failResults) {
      expect(fail.message).toContain('Valid members:');
      expect(fail.message).toContain('ADMIN');
      expect(fail.message).toContain('MEMBER');
      expect(fail.message).toContain('VIEWER');
    }
  });

  it('returns empty for files with no enum references', async () => {
    const { tree, source } = await parseFile(
      join(fixtureDir, 'utils.ts'),
      'src/utils.ts',
    );
    const results = checkEnumValue(graph, 'src/utils.ts', tree, source, config);
    // utils.ts doesn't reference any enums
    const enumResults = results.filter(r => r.checkId === 'enum-value');
    expect(enumResults).toHaveLength(0);
  });
});
