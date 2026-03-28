import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Graph } from '../../src/core/graph.js';
import { generateRules, updateClaudemd } from '../../src/intelligence/rules-generator.js';
import type { ExtractedNode } from '../../src/extract/types.js';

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

describe('generate-rules integration', () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kodegraf-genrules-int-'));
    const kodegrafDir = path.join(tmpDir, '.kodegraf');
    fs.mkdirSync(kodegrafDir, { recursive: true });
    dbPath = path.join(kodegrafDir, 'graph.db');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('full flow: generate rules then update CLAUDE.md from populated graph', () => {
    const graph = new Graph(dbPath);

    // Populate graph with realistic data
    graph.addNodes([
      makeModule('src/core/graph.ts'),
      makeModule('src/core/config.ts'),
      makeModule('src/utils/hash.ts'),
      makeFunction('createGraph', 'src/core/graph.ts'),
      makeFunction('loadConfig', 'src/core/config.ts'),
      makeFunction('hashValue', 'src/utils/hash.ts'),
    ]);

    graph.addHallucination({
      hallucinatedValue: 'authenticate(req, res)',
      correctValue: 'requireAuth(request)',
      source: 'manual',
    });

    graph.addFeature({
      id: 'core',
      name: 'core',
      description: 'Core modules',
      moduleCount: 2,
      primaryModules: ['src/core/graph.ts', 'src/core/config.ts'],
    });

    const content = generateRules(tmpDir, graph);
    updateClaudemd(tmpDir, content);

    graph.close();

    // Verify CLAUDE.md was created
    const claudeMdPath = path.join(tmpDir, 'CLAUDE.md');
    expect(fs.existsSync(claudeMdPath)).toBe(true);

    const claudeContent = fs.readFileSync(claudeMdPath, 'utf-8');
    expect(claudeContent).toContain('<!-- kodegraf:start -->');
    expect(claudeContent).toContain('<!-- kodegraf:end -->');
    expect(claudeContent).toContain('Common Mistakes');
    expect(claudeContent).toContain('authenticate(req, res)');
    expect(claudeContent).toContain('Architecture');

    // Content should be under 50 lines
    const lineCount = content.split('\n').length;
    expect(lineCount).toBeLessThan(50);
  });

  it('preserves user content on re-run', () => {
    // Create CLAUDE.md with user content
    const claudeMdPath = path.join(tmpDir, 'CLAUDE.md');
    fs.writeFileSync(claudeMdPath, '# My Project Rules\n\nDo not touch this.\n');

    const graph = new Graph(dbPath);

    // First run — appends markers
    const content1 = generateRules(tmpDir, graph);
    updateClaudemd(tmpDir, content1);

    const after1 = fs.readFileSync(claudeMdPath, 'utf-8');
    expect(after1).toContain('# My Project Rules');
    expect(after1).toContain('Do not touch this.');
    expect(after1).toContain('<!-- kodegraf:start -->');

    // Add some data
    graph.addHallucination({
      hallucinatedValue: 'badFunc()',
      correctValue: 'goodFunc()',
      source: 'hook',
    });

    // Second run — replaces markers, preserves user content
    const content2 = generateRules(tmpDir, graph);
    updateClaudemd(tmpDir, content2);

    const after2 = fs.readFileSync(claudeMdPath, 'utf-8');
    expect(after2).toContain('# My Project Rules');
    expect(after2).toContain('Do not touch this.');
    expect(after2).toContain('badFunc()');
    expect(after2).toContain('goodFunc()');

    graph.close();
  });
});
