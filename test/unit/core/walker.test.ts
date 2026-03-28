import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { walkFiles, filterByLanguage, filterByLanguages } from '../../../src/core/walker.js';
import type { ScanConfig } from '../../../src/core/config.js';

function makeTmpDir(): string {
  const dir = join(tmpdir(), `kodegraf-walk-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function writeFixtureFile(base: string, relPath: string, content: string = '// file'): void {
  const full = join(base, relPath);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content);
}

const defaultScan: ScanConfig = {
  include: ['src/**'],
  exclude: ['node_modules', 'dist'],
  languages: ['typescript', 'javascript'],
  max_file_size_kb: 500,
  follow_symlinks: false,
};

describe('walkFiles', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir();
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('finds all .ts files in the fixture directory', async () => {
    writeFixtureFile(tmpDir, 'src/app.ts');
    writeFixtureFile(tmpDir, 'src/utils.ts');
    writeFixtureFile(tmpDir, 'src/deep/nested.ts');

    const files = await walkFiles({ projectRoot: tmpDir, scanConfig: defaultScan });
    expect(files.length).toBe(3);
    expect(files.map((f) => f.relativePath).sort()).toEqual([
      'src/app.ts',
      'src/deep/nested.ts',
      'src/utils.ts',
    ]);
    expect(files.every((f) => f.language === 'typescript')).toBe(true);
  });

  it('finds files matching multiple include patterns', async () => {
    writeFixtureFile(tmpDir, 'src/app.ts');
    writeFixtureFile(tmpDir, 'lib/helper.js');

    const scan = { ...defaultScan, include: ['src/**', 'lib/**'] };
    const files = await walkFiles({ projectRoot: tmpDir, scanConfig: scan });
    expect(files.length).toBe(2);
  });

  it('excludes node_modules and dist', async () => {
    writeFixtureFile(tmpDir, 'src/app.ts');
    writeFixtureFile(tmpDir, 'node_modules/foo/index.js');
    writeFixtureFile(tmpDir, 'dist/app.js');

    const scan = { ...defaultScan, include: ['**/*'] };
    const files = await walkFiles({ projectRoot: tmpDir, scanConfig: scan });
    const paths = files.map((f) => f.relativePath);
    expect(paths).toContain('src/app.ts');
    expect(paths).not.toContain('node_modules/foo/index.js');
    expect(paths).not.toContain('dist/app.js');
  });

  it('respects config exclude patterns', async () => {
    writeFixtureFile(tmpDir, 'src/app.ts');
    writeFixtureFile(tmpDir, 'src/app.test.ts');

    const scan = { ...defaultScan, exclude: ['**/*.test.*'] };
    const files = await walkFiles({ projectRoot: tmpDir, scanConfig: scan });
    expect(files.length).toBe(1);
    expect(files[0].relativePath).toBe('src/app.ts');
  });

  it('respects .gitignore entries', async () => {
    writeFixtureFile(tmpDir, 'src/app.ts');
    writeFixtureFile(tmpDir, 'src/secret.ts');
    writeFileSync(join(tmpDir, '.gitignore'), 'src/secret.ts\n');

    const files = await walkFiles({ projectRoot: tmpDir, scanConfig: defaultScan });
    const paths = files.map((f) => f.relativePath);
    expect(paths).toContain('src/app.ts');
    expect(paths).not.toContain('src/secret.ts');
  });

  it('skips files over max_file_size_kb', async () => {
    writeFixtureFile(tmpDir, 'src/small.ts', '// small');
    // Create a file larger than 1KB
    writeFixtureFile(tmpDir, 'src/large.ts', 'x'.repeat(2048));

    const scan = { ...defaultScan, max_file_size_kb: 1 };
    const files = await walkFiles({ projectRoot: tmpDir, scanConfig: scan });
    expect(files.length).toBe(1);
    expect(files[0].relativePath).toBe('src/small.ts');
  });

  it('detects correct language for each file', async () => {
    writeFixtureFile(tmpDir, 'src/app.ts');
    writeFixtureFile(tmpDir, 'src/helpers.js');
    writeFixtureFile(tmpDir, 'src/readme.md');

    const files = await walkFiles({ projectRoot: tmpDir, scanConfig: defaultScan });
    const tsFile = files.find((f) => f.relativePath === 'src/app.ts');
    const jsFile = files.find((f) => f.relativePath === 'src/helpers.js');
    const mdFile = files.find((f) => f.relativePath === 'src/readme.md');

    expect(tsFile?.language).toBe('typescript');
    expect(jsFile?.language).toBe('javascript');
    expect(mdFile?.language).toBeNull();
  });

  it('includes sizeBytes for each file', async () => {
    const content = 'export const x = 42;';
    writeFixtureFile(tmpDir, 'src/app.ts', content);

    const files = await walkFiles({ projectRoot: tmpDir, scanConfig: defaultScan });
    expect(files[0].sizeBytes).toBe(Buffer.byteLength(content));
  });

  it('returns results sorted by relative path', async () => {
    writeFixtureFile(tmpDir, 'src/z.ts');
    writeFixtureFile(tmpDir, 'src/a.ts');
    writeFixtureFile(tmpDir, 'src/m.ts');

    const files = await walkFiles({ projectRoot: tmpDir, scanConfig: defaultScan });
    expect(files.map((f) => f.relativePath)).toEqual([
      'src/a.ts',
      'src/m.ts',
      'src/z.ts',
    ]);
  });

  it('returns empty array for empty directory', async () => {
    const files = await walkFiles({ projectRoot: tmpDir, scanConfig: defaultScan });
    expect(files).toEqual([]);
  });
});

describe('walkFiles on minimal-ts fixture', () => {
  const fixtureRoot = join(__dirname, '..', '..', 'fixtures', 'minimal-ts');

  it('finds exactly 5 TypeScript files', async () => {
    const files = await walkFiles({
      projectRoot: fixtureRoot,
      scanConfig: { ...defaultScan, include: ['src/**'] },
    });

    const tsFiles = files.filter((f) => f.language === 'typescript');
    expect(tsFiles.length).toBe(5);

    const names = tsFiles.map((f) => f.relativePath).sort();
    expect(names).toEqual([
      'src/auth.ts',
      'src/index.ts',
      'src/models.ts',
      'src/unused.ts',
      'src/utils.ts',
    ]);
  });
});

describe('filterByLanguage', () => {
  it('removes files with null language', () => {
    const files = [
      { filePath: '/a.ts', relativePath: 'a.ts', language: 'typescript' as const, sizeBytes: 100 },
      { filePath: '/b.md', relativePath: 'b.md', language: null, sizeBytes: 50 },
      { filePath: '/c.py', relativePath: 'c.py', language: 'python' as const, sizeBytes: 200 },
    ];
    const result = filterByLanguage(files);
    expect(result.length).toBe(2);
    expect(result.map((f) => f.relativePath)).toEqual(['a.ts', 'c.py']);
  });
});

describe('filterByLanguages', () => {
  it('keeps only files matching specified languages', () => {
    const files = [
      { filePath: '/a.ts', relativePath: 'a.ts', language: 'typescript' as const, sizeBytes: 100 },
      { filePath: '/b.py', relativePath: 'b.py', language: 'python' as const, sizeBytes: 200 },
      { filePath: '/c.js', relativePath: 'c.js', language: 'javascript' as const, sizeBytes: 150 },
    ];
    const result = filterByLanguages(files, ['typescript']);
    expect(result.length).toBe(1);
    expect(result[0].relativePath).toBe('a.ts');
  });
});
