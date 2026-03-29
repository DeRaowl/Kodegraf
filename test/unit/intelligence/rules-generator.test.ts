import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Graph } from '../../../src/core/graph.js';
import { generateRules, updateClaudemd } from '../../../src/intelligence/rules-generator.js';
import type { ExtractedNode } from '../../../src/extract/types.js';

// ── Helpers ──────────────────────────────────────────────────────────

function makeFunction(name: string, opts: { visibility?: string; filePath?: string } = {}): ExtractedNode {
  const filePath = opts.filePath ?? 'src/lib/utils.ts';
  return {
    type: 'function',
    name,
    qualifiedName: `${filePath}::${name}`,
    filePath,
    language: 'typescript',
    visibility: opts.visibility ?? 'export',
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

// ── Tests ────────────────────────────────────────────────────────────

describe('generateRules', () => {
  let graph: Graph;
  let tmpDir: string;

  beforeEach(() => {
    graph = new Graph(':memory:');
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kodegraf-rules-test-'));
  });

  afterEach(() => {
    graph.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('generates content with all 3 sections from a populated graph', () => {
    // Add some hallucinations
    graph.addHallucination({
      hallucinatedValue: 'authenticate(req, res)',
      correctValue: 'requireAuth(request)',
      source: 'manual',
    });

    // Add nodes for convention detection
    graph.addNodes([
      makeModule('src/core/graph.ts'),
      makeModule('src/core/config.ts'),
      makeModule('src/utils/hash.ts'),
      makeFunction('createGraph', { filePath: 'src/core/graph.ts' }),
      makeFunction('loadConfig', { filePath: 'src/core/config.ts' }),
      makeFunction('hashValue', { filePath: 'src/utils/hash.ts' }),
    ]);

    const content = generateRules(tmpDir, graph);

    expect(content).toContain('## Common Mistakes');
    expect(content).toContain('authenticate(req, res)');
    expect(content).toContain('requireAuth(request)');
    expect(content).toContain('## Coding Conventions');
    expect(content).toContain('## Architecture');
  });

  it('shows placeholder message when no hallucinations', () => {
    const content = generateRules(tmpDir, graph);
    expect(content).toContain('No common mistakes recorded yet');
    expect(content).toContain('kodegraf learn');
  });

  it('shows placeholder when no conventions detected', () => {
    const content = generateRules(tmpDir, graph);
    expect(content).toContain('No strong conventions detected yet');
  });

  it('total generated content is under 60 lines', () => {
    // Populate with a realistic amount of data
    graph.addNodes([
      makeModule('src/core/graph.ts'),
      makeModule('src/core/config.ts'),
      makeModule('src/utils/hash.ts'),
      makeFunction('createGraph', { filePath: 'src/core/graph.ts' }),
      makeFunction('loadConfig', { filePath: 'src/core/config.ts' }),
      makeFunction('hashValue', { filePath: 'src/utils/hash.ts' }),
    ]);

    for (let i = 0; i < 10; i++) {
      graph.addHallucination({
        hallucinatedValue: `wrong_${i}`,
        correctValue: `right_${i}`,
        source: 'manual',
      });
    }

    const content = generateRules(tmpDir, graph);
    const lineCount = content.split('\n').length;
    expect(lineCount).toBeLessThan(60);
  });

  it('includes Deep Reference section with vault pointers', () => {
    const content = generateRules(tmpDir, graph);
    expect(content).toContain('## Deep Reference');
    expect(content).toContain('.kodegraf/vault/modules/');
    expect(content).toContain('.kodegraf/vault/types/');
    expect(content).toContain('.kodegraf/vault/enums/');
  });
});

describe('updateClaudemd', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kodegraf-claudemd-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('creates CLAUDE.md from scratch when none exists', () => {
    updateClaudemd(tmpDir, 'Generated content here');

    const claudeMdPath = path.join(tmpDir, 'CLAUDE.md');
    expect(fs.existsSync(claudeMdPath)).toBe(true);

    const content = fs.readFileSync(claudeMdPath, 'utf-8');
    expect(content).toContain('<!-- kodegraf:start -->');
    expect(content).toContain('Generated content here');
    expect(content).toContain('<!-- kodegraf:end -->');
  });

  it('updates existing CLAUDE.md preserving user content outside markers', () => {
    const claudeMdPath = path.join(tmpDir, 'CLAUDE.md');
    fs.writeFileSync(
      claudeMdPath,
      '# My Project\n\nUser notes here.\n\n<!-- kodegraf:start -->\nOld content\n<!-- kodegraf:end -->\n\nMore user notes.\n',
    );

    updateClaudemd(tmpDir, 'New generated content');

    const content = fs.readFileSync(claudeMdPath, 'utf-8');
    expect(content).toContain('# My Project');
    expect(content).toContain('User notes here.');
    expect(content).toContain('More user notes.');
    expect(content).toContain('New generated content');
    expect(content).not.toContain('Old content');
  });

  it('appends markers when CLAUDE.md exists without markers', () => {
    const claudeMdPath = path.join(tmpDir, 'CLAUDE.md');
    fs.writeFileSync(claudeMdPath, '# My Project\n\nExisting content.\n');

    updateClaudemd(tmpDir, 'Appended content');

    const content = fs.readFileSync(claudeMdPath, 'utf-8');
    expect(content).toContain('# My Project');
    expect(content).toContain('Existing content.');
    expect(content).toContain('<!-- kodegraf:start -->');
    expect(content).toContain('Appended content');
    expect(content).toContain('<!-- kodegraf:end -->');
  });

  it('is idempotent — re-running produces same result', () => {
    updateClaudemd(tmpDir, 'First run');
    const first = fs.readFileSync(path.join(tmpDir, 'CLAUDE.md'), 'utf-8');

    updateClaudemd(tmpDir, 'Second run');
    const second = fs.readFileSync(path.join(tmpDir, 'CLAUDE.md'), 'utf-8');

    // Structure should be the same, content replaced
    expect(second).toContain('<!-- kodegraf:start -->');
    expect(second).toContain('Second run');
    expect(second).not.toContain('First run');

    // Run again with same content — should be identical
    updateClaudemd(tmpDir, 'Second run');
    const third = fs.readFileSync(path.join(tmpDir, 'CLAUDE.md'), 'utf-8');
    expect(third).toBe(second);
  });
});
