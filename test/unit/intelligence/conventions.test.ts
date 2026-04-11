import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Graph } from '../../../src/core/graph.js';
import { detectConventions, formatConvention } from '../../../src/intelligence/conventions.js';
import type { Convention } from '../../../src/intelligence/conventions.js';
import type { ExtractedNode } from '../../../src/extract/types.js';

// ── Helpers ──────────────────────────────────────────────────────────

function makeFunction(name: string, opts: { async?: boolean; visibility?: string; filePath?: string } = {}): ExtractedNode {
  const filePath = opts.filePath ?? 'src/lib/utils.ts';
  return {
    type: 'function',
    name,
    qualifiedName: `${filePath}::${name}`,
    filePath,
    language: 'typescript',
    visibility: opts.visibility ?? 'export',
    metadata: {
      params: [],
      async: opts.async ?? false,
    },
  };
}

function makeClass(name: string, opts: { visibility?: string; filePath?: string } = {}): ExtractedNode {
  const filePath = opts.filePath ?? 'src/lib/models.ts';
  return {
    type: 'class',
    name,
    qualifiedName: `${filePath}::${name}`,
    filePath,
    language: 'typescript',
    visibility: opts.visibility ?? 'export',
    metadata: { methods: [] },
  };
}

function makeConstant(name: string, opts: { visibility?: string; filePath?: string } = {}): ExtractedNode {
  const filePath = opts.filePath ?? 'src/lib/config.ts';
  return {
    type: 'constant',
    name,
    qualifiedName: `${filePath}::${name}`,
    filePath,
    language: 'typescript',
    visibility: opts.visibility ?? 'export',
    metadata: {},
  };
}

function makeModule(filePath: string, opts: { visibility?: string } = {}): ExtractedNode {
  return {
    type: 'module',
    name: filePath,
    qualifiedName: filePath,
    filePath,
    language: 'typescript',
    visibility: opts.visibility ?? 'export',
    metadata: {},
  };
}

function findConvention(conventions: Convention[], name: string): Convention | undefined {
  return conventions.find((c) => c.name === name);
}

// ── Tests ────────────────────────────────────────────────────────────

describe('detectConventions', () => {
  let graph: Graph;

  beforeEach(() => {
    graph = new Graph(':memory:');
  });

  afterEach(() => {
    graph.close();
  });

  it('returns empty array for empty graph', () => {
    const conventions = detectConventions(graph);
    expect(conventions).toEqual([]);
  });

  it('returns empty array when only one node of each type (below threshold)', () => {
    graph.addNodes([
      makeFunction('doSomething'),
    ]);
    const conventions = detectConventions(graph);
    // Only 1 function, needs at least 2
    expect(findConvention(conventions, 'Function naming')).toBeUndefined();
  });

  // ── Function naming ─────────────────────────────────────────────

  describe('function naming', () => {
    it('detects camelCase when 100% consistent', () => {
      graph.addNodes([
        makeFunction('requireAuth'),
        makeFunction('createSession'),
        makeFunction('validateToken'),
        makeFunction('handleRequest'),
      ]);

      const conventions = detectConventions(graph);
      const fn = findConvention(conventions, 'Function naming');
      expect(fn).toBeDefined();
      expect(fn!.pattern).toBe('camelCase');
      expect(fn!.consistency).toBe(1.0);
    });

    it('detects camelCase at 80% consistency', () => {
      graph.addNodes([
        makeFunction('requireAuth'),
        makeFunction('createSession'),
        makeFunction('validateToken'),
        makeFunction('handleRequest'),
        makeFunction('BadName'), // PascalCase — not camelCase
      ]);

      const conventions = detectConventions(graph);
      const fn = findConvention(conventions, 'Function naming');
      expect(fn).toBeDefined();
      expect(fn!.consistency).toBe(0.8);
    });

    it('does NOT report convention if below 80%', () => {
      graph.addNodes([
        makeFunction('requireAuth'),
        makeFunction('CreateSession'), // PascalCase
        makeFunction('VALIDATE_TOKEN'), // UPPER_SNAKE
        makeFunction('handle_request'), // snake_case
        makeFunction('doWork'),
      ]);

      const conventions = detectConventions(graph);
      const fn = findConvention(conventions, 'Function naming');
      // 2/5 = 40% — below threshold
      expect(fn).toBeUndefined();
    });
  });

  // ── Class naming ────────────────────────────────────────────────

  describe('class naming', () => {
    it('detects PascalCase when consistent', () => {
      graph.addNodes([
        makeClass('UserService'),
        makeClass('AuthController'),
        makeClass('DatabaseManager'),
      ]);

      const conventions = detectConventions(graph);
      const cls = findConvention(conventions, 'Class naming');
      expect(cls).toBeDefined();
      expect(cls!.pattern).toBe('PascalCase');
      expect(cls!.consistency).toBe(1.0);
    });
  });

  // ── Constant naming ─────────────────────────────────────────────

  describe('constant naming', () => {
    it('detects UPPER_SNAKE_CASE when consistent', () => {
      graph.addNodes([
        makeConstant('MAX_RETRIES'),
        makeConstant('API_BASE_URL'),
        makeConstant('DEFAULT_TIMEOUT'),
      ]);

      const conventions = detectConventions(graph);
      const c = findConvention(conventions, 'Constant naming');
      expect(c).toBeDefined();
      expect(c!.pattern).toBe('UPPER_SNAKE_CASE');
      expect(c!.consistency).toBe(1.0);
    });

    it('detects camelCase constants when consistent', () => {
      graph.addNodes([
        makeConstant('maxRetries'),
        makeConstant('apiBaseUrl'),
        makeConstant('defaultTimeout'),
      ]);

      const conventions = detectConventions(graph);
      const c = findConvention(conventions, 'Constant naming');
      expect(c).toBeDefined();
      expect(c!.pattern).toBe('camelCase');
    });
  });

  // ── Async usage ─────────────────────────────────────────────────

  describe('async usage', () => {
    it('detects async function pattern when most are async', () => {
      graph.addNodes([
        makeFunction('fetchUser', { async: true }),
        makeFunction('fetchPosts', { async: true }),
        makeFunction('fetchComments', { async: true }),
        makeFunction('fetchTags', { async: true }),
        makeFunction('formatDate', { async: false }),
      ]);

      const conventions = detectConventions(graph);
      const a = findConvention(conventions, 'Async usage');
      expect(a).toBeDefined();
      expect(a!.pattern).toBe('async functions');
      expect(a!.consistency).toBe(0.8);
    });

    it('detects synchronous pattern when most are sync', () => {
      graph.addNodes([
        makeFunction('parseUrl'),
        makeFunction('formatDate'),
        makeFunction('validateEmail'),
        makeFunction('hashPassword'),
        makeFunction('fetchData', { async: true }),
      ]);

      const conventions = detectConventions(graph);
      const a = findConvention(conventions, 'Async usage');
      expect(a).toBeDefined();
      expect(a!.pattern).toBe('synchronous functions');
      expect(a!.consistency).toBe(0.8);
    });
  });

  // ── Visibility ──────────────────────────────────────────────────

  describe('visibility', () => {
    it('detects mostly exported when 80%+', () => {
      graph.addNodes([
        makeFunction('doA', { visibility: 'export' }),
        makeFunction('doB', { visibility: 'export' }),
        makeFunction('doC', { visibility: 'export' }),
        makeFunction('doD', { visibility: 'export' }),
        makeFunction('helperE', { visibility: 'private' }),
      ]);

      const conventions = detectConventions(graph);
      const v = findConvention(conventions, 'Visibility');
      expect(v).toBeDefined();
      expect(v!.pattern).toBe('mostly exported');
      expect(v!.consistency).toBe(0.8);
    });

    it('detects mostly private when 80%+', () => {
      graph.addNodes([
        makeFunction('helperA', { visibility: 'private' }),
        makeFunction('helperB', { visibility: 'private' }),
        makeFunction('helperC', { visibility: 'private' }),
        makeFunction('helperD', { visibility: 'private' }),
        makeFunction('publicE', { visibility: 'export' }),
      ]);

      const conventions = detectConventions(graph);
      const v = findConvention(conventions, 'Visibility');
      expect(v).toBeDefined();
      expect(v!.pattern).toBe('mostly private');
    });
  });

  // ── File naming ─────────────────────────────────────────────────

  describe('file naming', () => {
    it('detects kebab-case file naming', () => {
      graph.addNodes([
        makeModule('src/core/graph-store.ts'),
        makeModule('src/core/config-loader.ts'),
        makeModule('src/utils/hash-util.ts'),
      ]);

      const conventions = detectConventions(graph);
      const f = findConvention(conventions, 'File naming');
      expect(f).toBeDefined();
      expect(f!.pattern).toBe('kebab-case');
      expect(f!.consistency).toBe(1.0);
    });

    it('detects camelCase file naming', () => {
      graph.addNodes([
        makeModule('src/core/graphStore.ts'),
        makeModule('src/core/configLoader.ts'),
        makeModule('src/utils/hashUtil.ts'),
      ]);

      const conventions = detectConventions(graph);
      const f = findConvention(conventions, 'File naming');
      expect(f).toBeDefined();
      expect(f!.pattern).toBe('camelCase');
    });
  });

  // ── Export style ────────────────────────────────────────────────

  describe('export style', () => {
    it('detects named export preference', () => {
      // Create modules and functions with export visibility
      graph.addNodes([
        makeModule('src/a.ts'),
        makeModule('src/b.ts'),
        makeModule('src/c.ts'),
        makeFunction('fnA', { visibility: 'export', filePath: 'src/a.ts' }),
        makeFunction('fnB', { visibility: 'export', filePath: 'src/b.ts' }),
        makeFunction('fnC', { visibility: 'export', filePath: 'src/c.ts' }),
      ]);

      const conventions = detectConventions(graph);
      const e = findConvention(conventions, 'Export style');
      expect(e).toBeDefined();
      expect(e!.pattern).toBe('named exports');
    });
  });

  // ── Combined scenario ───────────────────────────────────────────

  it('detects multiple conventions from a realistic codebase', () => {
    graph.addNodes([
      makeModule('src/core/graph.ts'),
      makeModule('src/core/config.ts'),
      makeModule('src/extract/parser.ts'),
      makeFunction('createGraph', { visibility: 'export', filePath: 'src/core/graph.ts' }),
      makeFunction('loadConfig', { visibility: 'export', filePath: 'src/core/config.ts' }),
      makeFunction('parseFile', { visibility: 'export', filePath: 'src/extract/parser.ts' }),
      makeClass('GraphStore', { visibility: 'export', filePath: 'src/core/graph.ts' }),
      makeClass('ConfigManager', { visibility: 'export', filePath: 'src/core/config.ts' }),
      makeConstant('MAX_NODES', { filePath: 'src/core/graph.ts' }),
      makeConstant('DEFAULT_CONFIG', { filePath: 'src/core/config.ts' }),
    ]);

    const conventions = detectConventions(graph);
    expect(conventions.length).toBeGreaterThan(0);

    // Should detect function naming as camelCase
    const fn = findConvention(conventions, 'Function naming');
    expect(fn).toBeDefined();
    expect(fn!.pattern).toBe('camelCase');

    // Should detect class naming as PascalCase
    const cls = findConvention(conventions, 'Class naming');
    expect(cls).toBeDefined();
    expect(cls!.pattern).toBe('PascalCase');
  });
});

// ── Format tests ──────────────────────────────────────────────────────

describe('formatConvention', () => {
  it('formats function naming convention', () => {
    const result = formatConvention({
      name: 'Function naming',
      pattern: 'camelCase',
      consistency: 0.98,
      example: 'requireAuth, createSession',
    });
    expect(result).toBe('Functions use camelCase naming (98%)');
  });

  it('formats export style convention', () => {
    const result = formatConvention({
      name: 'Export style',
      pattern: 'named exports',
      consistency: 0.92,
      example: '23 of 25 modules use named exports',
    });
    expect(result).toBe('Prefer named exports over default exports (92%)');
  });

  it('formats async usage convention', () => {
    const result = formatConvention({
      name: 'Async usage',
      pattern: 'synchronous functions',
      consistency: 0.85,
      example: 'parseUrl, formatDate',
    });
    expect(result).toBe('Prefer synchronous functions (85%)');
  });
});
