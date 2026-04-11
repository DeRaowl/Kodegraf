import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Graph } from '../../../src/core/graph.js';
import {
  encodeProjectPath,
  getMemoryDir,
  writeToClaudeMemory,
} from '../../../src/intelligence/claude-memory.js';
import type { ExtractedNode } from '../../../src/extract/types.js';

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

// ── Tests ────────────────────────────────────────────────────────────

describe('encodeProjectPath', () => {
  it('encodes a Unix-style path correctly', () => {
    const encoded = encodeProjectPath('/Users/rahulm/Documents/workspace/myproject');
    expect(encoded).toBe('Users-rahulm-Documents-workspace-myproject');
  });

  it('handles root path', () => {
    const encoded = encodeProjectPath('/myproject');
    expect(encoded).toBe('myproject');
  });
});

describe('getMemoryDir', () => {
  it('returns the correct memory directory path', () => {
    const memDir = getMemoryDir('/Users/rahulm/Documents/workspace/myproject', '/home/test');
    expect(memDir).toBe(
      path.join('/home/test', '.claude', 'projects', '-Users-rahulm-Documents-workspace-myproject', 'memory'),
    );
  });

  it('uses real homedir when no override given', () => {
    const memDir = getMemoryDir('/myproject');
    const home = os.homedir();
    expect(memDir).toBe(
      path.join(home, '.claude', 'projects', '-myproject', 'memory'),
    );
  });
});

describe('writeToClaudeMemory', () => {
  let graph: Graph;
  let tmpDir: string;
  let fakeHome: string;

  beforeEach(() => {
    graph = new Graph(':memory:');
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kodegraf-memory-test-'));
    fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'kodegraf-fakehome-'));
  });

  afterEach(() => {
    graph.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  });

  it('creates memory directory and writes architecture file', () => {
    graph.addNodes([
      makeModule('src/core/graph.ts'),
      makeModule('src/core/config.ts'),
      makeFunction('createGraph', 'src/core/graph.ts'),
      makeFunction('loadConfig', 'src/core/config.ts'),
    ]);

    writeToClaudeMemory(tmpDir, graph, fakeHome);

    const memDir = getMemoryDir(tmpDir, fakeHome);
    expect(fs.existsSync(memDir)).toBe(true);

    const archFile = path.join(memDir, 'kodegraf_architecture.md');
    expect(fs.existsSync(archFile)).toBe(true);

    const archContent = fs.readFileSync(archFile, 'utf-8');
    expect(archContent).toContain('name: Codebase architecture (Kodegraf)');
    expect(archContent).toContain('type: project');
  });

  it('writes conventions file with frontmatter', () => {
    graph.addNodes([
      makeModule('src/core/graph.ts'),
      makeModule('src/core/config.ts'),
      makeFunction('createGraph', 'src/core/graph.ts'),
      makeFunction('loadConfig', 'src/core/config.ts'),
    ]);

    writeToClaudeMemory(tmpDir, graph, fakeHome);

    const memDir = getMemoryDir(tmpDir, fakeHome);
    const convFile = path.join(memDir, 'kodegraf_conventions.md');
    expect(fs.existsSync(convFile)).toBe(true);

    const convContent = fs.readFileSync(convFile, 'utf-8');
    expect(convContent).toContain('name: Coding conventions (Kodegraf)');
    expect(convContent).toContain('type: feedback');
  });

  it('creates MEMORY.md index with Kodegraf entries', () => {
    writeToClaudeMemory(tmpDir, graph, fakeHome);

    const memDir = getMemoryDir(tmpDir, fakeHome);
    const memoryIndex = path.join(memDir, 'MEMORY.md');
    expect(fs.existsSync(memoryIndex)).toBe(true);

    const content = fs.readFileSync(memoryIndex, 'utf-8');
    expect(content).toContain('kodegraf_architecture.md');
    expect(content).toContain('kodegraf_conventions.md');
  });

  it('preserves existing user entries in MEMORY.md', () => {
    const memDir = getMemoryDir(tmpDir, fakeHome);
    fs.mkdirSync(memDir, { recursive: true });

    const memoryIndex = path.join(memDir, 'MEMORY.md');
    fs.writeFileSync(memoryIndex, '- [My notes](my-notes.md) — personal dev notes\n');

    writeToClaudeMemory(tmpDir, graph, fakeHome);

    const content = fs.readFileSync(memoryIndex, 'utf-8');
    expect(content).toContain('my-notes.md');
    expect(content).toContain('kodegraf_architecture.md');
    expect(content).toContain('kodegraf_conventions.md');
  });

  it('is idempotent — does not duplicate entries on re-run', () => {
    writeToClaudeMemory(tmpDir, graph, fakeHome);
    writeToClaudeMemory(tmpDir, graph, fakeHome);

    const memDir = getMemoryDir(tmpDir, fakeHome);
    const memoryIndex = path.join(memDir, 'MEMORY.md');
    const content = fs.readFileSync(memoryIndex, 'utf-8');

    // Count occurrences of architecture entry
    const archCount = (content.match(/kodegraf_architecture\.md/g) || []).length;
    expect(archCount).toBe(1);
  });

  it('works with empty graph', () => {
    writeToClaudeMemory(tmpDir, graph, fakeHome);

    const memDir = getMemoryDir(tmpDir, fakeHome);
    expect(fs.existsSync(path.join(memDir, 'kodegraf_architecture.md'))).toBe(true);
    expect(fs.existsSync(path.join(memDir, 'kodegraf_conventions.md'))).toBe(true);
  });
});
