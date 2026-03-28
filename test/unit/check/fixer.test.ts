import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Graph } from '../../../src/core/graph.js';
import { TreeSitterParser } from '../../../src/extract/tree-sitter.js';
import { extractTypeScript } from '../../../src/extract/parsers/typescript.js';
import { suggestFix } from '../../../src/check/fixer.js';
import type { CheckResult } from '../../../src/check/types.js';

const fixtureDir = join(__dirname, '..', '..', 'fixtures', 'minimal-ts', 'src');

let parser: TreeSitterParser;
let graph: Graph;

beforeAll(async () => {
  parser = new TreeSitterParser();
  await parser.init();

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

describe('suggestFix', () => {
  it('suggests closest enum member for enum-value failure', () => {
    const result: CheckResult = {
      checkId: 'enum-value',
      severity: 'error',
      status: 'fail',
      file: 'src/test.ts',
      line: 5,
      message: "Enum 'UserRole' does not have member 'ADMN'. Valid members: ADMIN, MEMBER, VIEWER",
    };
    const suggestion = suggestFix(result, graph);
    expect(suggestion).toBe("Did you mean 'UserRole.ADMIN'?");
  });

  it('suggests closest function name for fn-exists failure', () => {
    const result: CheckResult = {
      checkId: 'fn-exists',
      severity: 'warning',
      status: 'fail',
      file: 'src/test.ts',
      line: 10,
      message: "Function 'requierAuth' does not exist in the codebase",
    };
    const suggestion = suggestFix(result, graph);
    expect(suggestion).toBe("Did you mean 'requireAuth'?");
  });

  it('suggests closest module path for import-exists failure', () => {
    const result: CheckResult = {
      checkId: 'import-exists',
      severity: 'error',
      status: 'fail',
      file: 'src/test.ts',
      line: 1,
      message: "Import path 'src/auths.ts' does not resolve to a known module",
    };
    const suggestion = suggestFix(result, graph);
    // Should suggest src/auth.ts (distance 1 — just an extra 's')
    expect(suggestion).not.toBeNull();
    expect(suggestion).toContain('auth');
  });

  it('returns existing suggestion if already present', () => {
    const result: CheckResult = {
      checkId: 'enum-value',
      severity: 'error',
      status: 'fail',
      file: 'src/test.ts',
      line: 5,
      message: "Enum 'UserRole' does not have member 'USER'",
      suggestion: "Did you mean 'UserRole.MEMBER'?",
    };
    const suggestion = suggestFix(result, graph);
    expect(suggestion).toBe("Did you mean 'UserRole.MEMBER'?");
  });

  it('returns null for passed checks', () => {
    const result: CheckResult = {
      checkId: 'import-exists',
      severity: 'error',
      status: 'pass',
      file: 'src/test.ts',
      line: 1,
      message: "Import './auth' resolves to known module",
    };
    const suggestion = suggestFix(result, graph);
    expect(suggestion).toBeNull();
  });

  it('returns null for unrecognized check types', () => {
    const result: CheckResult = {
      checkId: 'unknown-check',
      severity: 'warning',
      status: 'fail',
      file: 'src/test.ts',
      message: 'Something failed',
    };
    const suggestion = suggestFix(result, graph);
    expect(suggestion).toBeNull();
  });
});
