import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TreeSitterParser } from '../../../../src/extract/tree-sitter.js';
import { extractTypeScript } from '../../../../src/extract/parsers/typescript.js';

const fixtureDir = join(__dirname, '..', '..', '..', 'fixtures', 'minimal-ts', 'src');

let parser: TreeSitterParser;

async function parseFixture(filename: string, filePath?: string) {
  const source = readFileSync(join(fixtureDir, filename), 'utf-8');
  const fp = filePath ?? `src/${filename}`;
  const tree = await parser.parse(source, 'typescript', fp);
  if (!tree) throw new Error(`Failed to parse ${filename}`);
  return extractTypeScript(tree, fp, source);
}

beforeAll(async () => {
  parser = new TreeSitterParser();
  await parser.init();
});

afterAll(() => {
  parser.dispose();
});

// ── auth.ts ──────────────────────────────────────────────────────────────

describe('extractTypeScript — auth.ts', () => {
  it('extracts the module node', async () => {
    const { nodes } = await parseFixture('auth.ts');
    const mod = nodes.find((n) => n.type === 'module');
    expect(mod).toBeDefined();
    expect(mod!.qualifiedName).toBe('src/auth.ts');
  });

  it('extracts the UserRole enum', async () => {
    const { nodes } = await parseFixture('auth.ts');
    const enumNode = nodes.find((n) => n.type === 'enum' && n.name === 'UserRole');
    expect(enumNode).toBeDefined();
    expect(enumNode!.qualifiedName).toBe('src/auth.ts::UserRole');
    expect(enumNode!.visibility).toBe('export');
    expect(enumNode!.metadata.members).toHaveLength(3);
    expect(enumNode!.metadata.members.map((m: any) => m.name)).toEqual([
      'ADMIN',
      'MEMBER',
      'VIEWER',
    ]);
  });

  it('extracts the User interface with fields', async () => {
    const { nodes } = await parseFixture('auth.ts');
    const iface = nodes.find((n) => n.type === 'interface' && n.name === 'User');
    expect(iface).toBeDefined();
    expect(iface!.visibility).toBe('export');
    expect(iface!.metadata.fields).toEqual([
      'id',
      'email',
      'role',
      'displayName',
      'createdAt',
    ]);
  });

  it('extracts the AuthContext interface', async () => {
    const { nodes } = await parseFixture('auth.ts');
    const iface = nodes.find((n) => n.type === 'interface' && n.name === 'AuthContext');
    expect(iface).toBeDefined();
    expect(iface!.metadata.fields).toEqual(['user', 'token', 'expiresAt']);
  });

  it('extracts the requireAuth async function', async () => {
    const { nodes } = await parseFixture('auth.ts');
    const func = nodes.find((n) => n.type === 'function' && n.name === 'requireAuth');
    expect(func).toBeDefined();
    expect(func!.qualifiedName).toBe('src/auth.ts::requireAuth');
    expect(func!.visibility).toBe('export');
    expect(func!.metadata.async).toBe(true);
    expect(func!.metadata.params).toEqual(['token', 'requiredRole']);
    expect(func!.metadata.returnType).toBe('Promise<AuthContext>');
  });

  it('extracts the hasRole function', async () => {
    const { nodes } = await parseFixture('auth.ts');
    const func = nodes.find((n) => n.type === 'function' && n.name === 'hasRole');
    expect(func).toBeDefined();
    expect(func!.metadata.async).toBe(false);
    expect(func!.metadata.params).toEqual(['user', 'role']);
    expect(func!.metadata.returnType).toBe('boolean');
  });

  it('creates contains edges for all symbols', async () => {
    const { edges } = await parseFixture('auth.ts');
    const containsEdges = edges.filter((e) => e.edgeType === 'contains');
    // 1 enum + 2 interfaces + 2 functions = 5 contains edges
    expect(containsEdges.length).toBe(5);
    expect(containsEdges.every((e) => e.sourceQualifiedName === 'src/auth.ts')).toBe(true);
  });

  it('total node count: 1 module + 1 enum + 2 interfaces + 2 functions = 6', async () => {
    const { nodes } = await parseFixture('auth.ts');
    expect(nodes.length).toBe(6);
  });
});

// ── models.ts ────────────────────────────────────────────────────────────

describe('extractTypeScript — models.ts', () => {
  it('extracts import edge from ./auth', async () => {
    const { edges } = await parseFixture('models.ts');
    const importEdges = edges.filter((e) => e.edgeType === 'imports');
    expect(importEdges.length).toBe(1);
    expect(importEdges[0].targetQualifiedName).toBe('src/auth');
    expect(importEdges[0].metadata?.names).toContain('User');
  });

  it('extracts CreateSessionInput type alias with fields', async () => {
    const { nodes } = await parseFixture('models.ts');
    const typeNode = nodes.find((n) => n.type === 'type' && n.name === 'CreateSessionInput');
    expect(typeNode).toBeDefined();
    expect(typeNode!.visibility).toBe('export');
    expect(typeNode!.metadata.fields).toEqual(['userId', 'deviceInfo', 'ipAddress']);
  });

  it('extracts SessionData interface', async () => {
    const { nodes } = await parseFixture('models.ts');
    const iface = nodes.find((n) => n.type === 'interface' && n.name === 'SessionData');
    expect(iface).toBeDefined();
    expect(iface!.metadata.fields).toHaveLength(7);
  });

  it('extracts BaseEntity class', async () => {
    const { nodes } = await parseFixture('models.ts');
    const cls = nodes.find((n) => n.type === 'class' && n.name === 'BaseEntity');
    expect(cls).toBeDefined();
    expect(cls!.visibility).toBe('export');
    expect(cls!.metadata.methods).toContain('constructor');
  });

  it('extracts Session class with extends edge', async () => {
    const { nodes, edges } = await parseFixture('models.ts');
    const cls = nodes.find((n) => n.type === 'class' && n.name === 'Session');
    expect(cls).toBeDefined();
    expect(cls!.metadata.extends).toEqual(['BaseEntity']);
    expect(cls!.metadata.methods).toContain('revoke');
    expect(cls!.metadata.methods).toContain('isExpired');
    expect(cls!.metadata.methods).toContain('toData');

    const extendsEdge = edges.find(
      (e) => e.edgeType === 'extends' && e.sourceQualifiedName === 'src/models.ts::Session',
    );
    expect(extendsEdge).toBeDefined();
    expect(extendsEdge!.targetQualifiedName).toBe('BaseEntity');
  });

  it('total nodes: 1 module + 1 type + 1 interface + 2 classes = 5', async () => {
    const { nodes } = await parseFixture('models.ts');
    expect(nodes.length).toBe(5);
  });
});

// ── index.ts ─────────────────────────────────────────────────────────────

describe('extractTypeScript — index.ts', () => {
  it('extracts re-export edges', async () => {
    const { edges } = await parseFixture('index.ts');
    const exportEdges = edges.filter((e) => e.edgeType === 'exports');
    // 4 re-export statements with multiple specifiers
    expect(exportEdges.length).toBeGreaterThanOrEqual(5);

    // Check some re-exports point to auth
    const authExports = exportEdges.filter((e) =>
      e.targetQualifiedName.startsWith('src/auth::'),
    );
    expect(authExports.length).toBeGreaterThanOrEqual(3);
  });

  it('extracts import edges', async () => {
    const { edges } = await parseFixture('index.ts');
    const importEdges = edges.filter((e) => e.edgeType === 'imports');
    expect(importEdges.length).toBe(2); // import from ./auth and ./models
  });

  it('extracts authenticateAndCreateSession function', async () => {
    const { nodes } = await parseFixture('index.ts');
    const func = nodes.find(
      (n) => n.type === 'function' && n.name === 'authenticateAndCreateSession',
    );
    expect(func).toBeDefined();
    expect(func!.metadata.async).toBe(true);
    expect(func!.visibility).toBe('export');
  });

  it('creates call edges for requireAuth and Session', async () => {
    const { edges } = await parseFixture('index.ts');
    const callEdges = edges.filter((e) => e.edgeType === 'calls');
    const callTargets = callEdges.map((e) => e.targetQualifiedName);
    expect(callTargets).toContain('requireAuth');
    expect(callTargets).toContain('Session');
  });
});

// ── utils.ts ─────────────────────────────────────────────────────────────

describe('extractTypeScript — utils.ts', () => {
  it('extracts DATE_FORMAT constant', async () => {
    const { nodes } = await parseFixture('utils.ts');
    const constant = nodes.find((n) => n.type === 'constant' && n.name === 'DATE_FORMAT');
    expect(constant).toBeDefined();
    expect(constant!.visibility).toBe('export');
    expect(constant!.metadata.value).toContain('YYYY-MM-DD');
  });

  it('extracts MAX_RETRIES constant', async () => {
    const { nodes } = await parseFixture('utils.ts');
    const constant = nodes.find((n) => n.type === 'constant' && n.name === 'MAX_RETRIES');
    expect(constant).toBeDefined();
    expect(constant!.metadata.value).toBe('3');
  });

  it('extracts all 3 functions', async () => {
    const { nodes } = await parseFixture('utils.ts');
    const funcs = nodes.filter((n) => n.type === 'function');
    expect(funcs.length).toBe(3);
    const names = funcs.map((f) => f.name).sort();
    expect(names).toEqual(['formatDate', 'generateId', 'sleep']);
  });

  it('sleep function returns Promise<void>', async () => {
    const { nodes } = await parseFixture('utils.ts');
    const sleep = nodes.find((n) => n.name === 'sleep');
    expect(sleep).toBeDefined();
    expect(sleep!.metadata.returnType).toBe('Promise<void>');
  });

  it('total nodes: 1 module + 2 constants + 3 functions = 6', async () => {
    const { nodes } = await parseFixture('utils.ts');
    expect(nodes.length).toBe(6);
  });
});

// ── unused.ts ────────────────────────────────────────────────────────────

describe('extractTypeScript — unused.ts', () => {
  it('all symbols are private (no exports)', async () => {
    const { nodes } = await parseFixture('unused.ts');
    const nonModule = nodes.filter((n) => n.type !== 'module');
    expect(nonModule.length).toBeGreaterThan(0);
    expect(nonModule.every((n) => n.visibility === 'private')).toBe(true);
  });

  it('extracts InternalCache interface', async () => {
    const { nodes } = await parseFixture('unused.ts');
    const iface = nodes.find((n) => n.type === 'interface' && n.name === 'InternalCache');
    expect(iface).toBeDefined();
    expect(iface!.visibility).toBe('private');
    expect(iface!.metadata.fields).toEqual(['entries', 'maxSize']);
  });

  it('extracts 4 private functions', async () => {
    const { nodes } = await parseFixture('unused.ts');
    const funcs = nodes.filter((n) => n.type === 'function');
    expect(funcs.length).toBe(4);
    expect(funcs.every((f) => f.visibility === 'private')).toBe(true);
  });

  it('extracts _defaultCache constant', async () => {
    const { nodes } = await parseFixture('unused.ts');
    const constant = nodes.find((n) => n.type === 'constant' && n.name === '_defaultCache');
    expect(constant).toBeDefined();
    expect(constant!.visibility).toBe('private');
  });

  it('has no import edges', async () => {
    const { edges } = await parseFixture('unused.ts');
    const importEdges = edges.filter((e) => e.edgeType === 'imports');
    expect(importEdges.length).toBe(0);
  });

  it('has call edges for internal function calls', async () => {
    const { edges } = await parseFixture('unused.ts');
    const callEdges = edges.filter((e) => e.edgeType === 'calls');
    // warmupCache() calls setCacheEntry, createCache is called at module level
    expect(callEdges.length).toBeGreaterThanOrEqual(2);
  });
});
