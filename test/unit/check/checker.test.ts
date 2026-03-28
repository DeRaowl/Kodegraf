import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Graph } from '../../../src/core/graph.js';
import { TreeSitterParser } from '../../../src/extract/tree-sitter.js';
import { extractTypeScript } from '../../../src/extract/parsers/typescript.js';
import { getDefaultConfig } from '../../../src/core/config.js';
import { checkImportExists } from '../../../src/check/checks/import-exists.js';
import { checkExportExists } from '../../../src/check/checks/export-exists.js';
import { checkFnExists } from '../../../src/check/checks/fn-exists.js';
import { summarize, formatCI, formatJSON, formatTerminal } from '../../../src/check/reporter.js';
import type { CheckResult } from '../../../src/check/types.js';

const fixtureDir = join(__dirname, '..', '..', 'fixtures', 'minimal-ts', 'src');
const hallucinatedDir = join(__dirname, '..', '..', 'fixtures', 'hallucinated');

let parser: TreeSitterParser;
let graph: Graph;

beforeAll(async () => {
  parser = new TreeSitterParser();
  await parser.init();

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

describe('checker integration', () => {
  it('runs all checks on a hallucinated file and finds failures', async () => {
    const config = getDefaultConfig();
    const source = readFileSync(join(hallucinatedDir, 'bad-imports.ts'), 'utf-8');
    const filePath = 'src/bad-imports.ts';
    const tree = await parser.parse(source, 'typescript', filePath);
    if (!tree) throw new Error('Failed to parse');

    const results: CheckResult[] = [
      ...checkImportExists(graph, filePath, tree, source, config),
      ...checkExportExists(graph, filePath, tree, source, config),
      ...checkFnExists(graph, filePath, tree, source, config),
    ];

    const failures = results.filter(r => r.status === 'fail');
    expect(failures.length).toBeGreaterThan(0);

    // Should catch: bad import path, missing export, unknown function
    const importFail = failures.find(r => r.checkId === 'import-exists');
    const exportFail = failures.find(r => r.checkId === 'export-exists');
    const fnFail = failures.find(r => r.checkId === 'fn-exists');

    expect(importFail).toBeDefined();
    expect(exportFail).toBeDefined();
    expect(fnFail).toBeDefined();
  });

  it('runs all checks on valid auth.ts with zero failures', async () => {
    const config = getDefaultConfig();
    const source = readFileSync(join(fixtureDir, 'auth.ts'), 'utf-8');
    const filePath = 'src/auth.ts';
    const tree = await parser.parse(source, 'typescript', filePath);
    if (!tree) throw new Error('Failed to parse');

    const results: CheckResult[] = [
      ...checkImportExists(graph, filePath, tree, source, config),
      ...checkExportExists(graph, filePath, tree, source, config),
      ...checkFnExists(graph, filePath, tree, source, config),
    ];

    const failures = results.filter(r => r.status === 'fail');
    expect(failures).toHaveLength(0);
  });
});

describe('reporter', () => {
  const sampleResults: CheckResult[] = [
    {
      checkId: 'import-exists',
      severity: 'error',
      status: 'fail',
      file: 'src/billing.ts',
      line: 5,
      message: "Import path './nonexistent' does not resolve to a known module",
    },
    {
      checkId: 'export-exists',
      severity: 'error',
      status: 'pass',
      file: 'src/billing.ts',
      line: 3,
      message: "'UserRole' exists in './auth'",
    },
    {
      checkId: 'fn-exists',
      severity: 'warning',
      status: 'fail',
      file: 'src/billing.ts',
      line: 10,
      message: "Function 'unknownFn' does not exist in the codebase",
    },
  ];

  it('summarize counts passed, failed, and warnings', () => {
    const summary = summarize(sampleResults);
    expect(summary.passed).toBe(1);
    expect(summary.failed).toBe(1);
    expect(summary.warnings).toBe(1);
  });

  it('formatCI produces GitHub Actions annotation format', () => {
    const output = formatCI(sampleResults);
    expect(output).toContain('::error file=src/billing.ts,line=5::');
    expect(output).toContain('::warning file=src/billing.ts,line=10::');
    // Pass results should not appear in CI output
    expect(output).not.toContain('PASS');
  });

  it('formatJSON produces valid JSON output structure', () => {
    const output = formatJSON(sampleResults);
    expect(output.results).toHaveLength(3);
    expect(output.summary.passed).toBe(1);
    expect(output.summary.failed).toBe(1);
    expect(output.summary.warnings).toBe(1);
  });

  it('formatTerminal returns non-empty string for results', () => {
    const output = formatTerminal(sampleResults);
    expect(output).toBeTruthy();
    expect(output).toContain('FAIL');
    expect(output).toContain('WARN');
  });

  it('formatTerminal returns success message for empty results', () => {
    const output = formatTerminal([]);
    expect(output).toContain('passed');
  });
});
