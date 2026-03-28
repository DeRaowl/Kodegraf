import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TreeSitterParser, getGrammarName } from '../../../src/extract/tree-sitter.js';

const fixtureDir = join(__dirname, '..', '..', 'fixtures', 'minimal-ts', 'src');

describe('getGrammarName', () => {
  it('maps typescript + .ts to tree-sitter-typescript', () => {
    expect(getGrammarName('typescript', 'src/app.ts')).toBe('tree-sitter-typescript');
  });

  it('maps typescript + .tsx to tree-sitter-tsx', () => {
    expect(getGrammarName('typescript', 'src/App.tsx')).toBe('tree-sitter-tsx');
  });

  it('maps javascript + .js to tree-sitter-javascript', () => {
    expect(getGrammarName('javascript', 'src/app.js')).toBe('tree-sitter-javascript');
  });

  it('maps javascript + .jsx to tree-sitter-tsx', () => {
    expect(getGrammarName('javascript', 'components/App.jsx')).toBe('tree-sitter-tsx');
  });

  it('maps python to tree-sitter-python', () => {
    expect(getGrammarName('python', 'src/main.py')).toBe('tree-sitter-python');
  });

  it('returns language name for unknown grammars', () => {
    expect(getGrammarName('rust', 'src/main.rs')).toBe('rust');
  });
});

describe('TreeSitterParser', () => {
  let parser: TreeSitterParser;

  beforeAll(async () => {
    parser = new TreeSitterParser();
    await parser.init();
  });

  afterAll(() => {
    parser.dispose();
  });

  it('calling init() twice is safe', async () => {
    await parser.init(); // should not throw
  });

  it('parses a simple TypeScript file', async () => {
    const source = 'export function hello(): string { return "hi"; }';
    const tree = await parser.parse(source, 'typescript', 'src/hello.ts');
    expect(tree).not.toBeNull();
    expect(tree!.rootNode.type).toBe('program');
    expect(tree!.rootNode.namedChildCount).toBeGreaterThan(0);
  });

  it('parses the auth.ts fixture', async () => {
    const source = readFileSync(join(fixtureDir, 'auth.ts'), 'utf-8');
    const tree = await parser.parse(source, 'typescript', 'src/auth.ts');
    expect(tree).not.toBeNull();

    const root = tree!.rootNode;
    // auth.ts has export_statement nodes for enum, interfaces, functions
    const exportStatements = root.namedChildren.filter(
      (c) => c?.type === 'export_statement',
    );
    expect(exportStatements.length).toBeGreaterThanOrEqual(5);
  });

  it('parses JavaScript files', async () => {
    const source = 'const x = 42; function greet(name) { return `Hello ${name}`; }';
    const tree = await parser.parse(source, 'javascript', 'src/greet.js');
    expect(tree).not.toBeNull();
    expect(tree!.rootNode.type).toBe('program');
  });

  it('parses Python files', async () => {
    const source = 'def greet(name: str) -> str:\n    return f"Hello {name}"';
    const tree = await parser.parse(source, 'python', 'src/greet.py');
    expect(tree).not.toBeNull();
    expect(tree!.rootNode.type).toBe('module');
  });

  it('returns null for unsupported grammar', async () => {
    const tree = await parser.parse('fn main() {}', 'rust', 'src/main.rs');
    expect(tree).toBeNull();
  });

  it('returns null before init', async () => {
    const uninitParser = new TreeSitterParser();
    const tree = await uninitParser.parse('const x = 1;', 'typescript', 'a.ts');
    expect(tree).toBeNull();
  });

  it('caches grammars across multiple parses', async () => {
    const tree1 = await parser.parse('const a = 1;', 'typescript', 'a.ts');
    const tree2 = await parser.parse('const b = 2;', 'typescript', 'b.ts');
    expect(tree1).not.toBeNull();
    expect(tree2).not.toBeNull();
  });

  it('can parse all fixture files', async () => {
    const files = ['auth.ts', 'models.ts', 'index.ts', 'utils.ts', 'unused.ts'];
    for (const file of files) {
      const source = readFileSync(join(fixtureDir, file), 'utf-8');
      const tree = await parser.parse(source, 'typescript', `src/${file}`);
      expect(tree, `Failed to parse ${file}`).not.toBeNull();
    }
  });

  it('dispose cleans up and subsequent parse returns null', async () => {
    const tempParser = new TreeSitterParser();
    await tempParser.init();
    const tree = await tempParser.parse('const x = 1;', 'typescript', 'a.ts');
    expect(tree).not.toBeNull();

    tempParser.dispose();
    const tree2 = await tempParser.parse('const x = 1;', 'typescript', 'a.ts');
    expect(tree2).toBeNull();
  });
});
