import { describe, it, expect } from 'vitest';
import {
  detectLanguage,
  isSupportedLanguage,
  extensionsForLanguage,
  getAllExtensionMappings,
} from '../../../src/core/language.js';

describe('detectLanguage', () => {
  it('maps .ts to typescript', () => {
    expect(detectLanguage('src/app.ts')).toBe('typescript');
  });

  it('maps .tsx to typescript', () => {
    expect(detectLanguage('components/Button.tsx')).toBe('typescript');
  });

  it('maps .js to javascript', () => {
    expect(detectLanguage('lib/helper.js')).toBe('javascript');
  });

  it('maps .jsx to javascript', () => {
    expect(detectLanguage('components/App.jsx')).toBe('javascript');
  });

  it('maps .mjs to javascript', () => {
    expect(detectLanguage('bin/cli.mjs')).toBe('javascript');
  });

  it('maps .cjs to javascript', () => {
    expect(detectLanguage('config.cjs')).toBe('javascript');
  });

  it('maps .py to python', () => {
    expect(detectLanguage('scripts/deploy.py')).toBe('python');
  });

  it('maps .prisma to prisma', () => {
    expect(detectLanguage('prisma/schema.prisma')).toBe('prisma');
  });

  it('returns null for unknown extensions', () => {
    expect(detectLanguage('readme.md')).toBeNull();
    expect(detectLanguage('image.png')).toBeNull();
    expect(detectLanguage('data.json')).toBeNull();
    expect(detectLanguage('styles.css')).toBeNull();
  });

  it('returns null for files with no extension', () => {
    expect(detectLanguage('Makefile')).toBeNull();
    expect(detectLanguage('Dockerfile')).toBeNull();
  });

  it('is case-insensitive for extensions', () => {
    expect(detectLanguage('file.TS')).toBe('typescript');
    expect(detectLanguage('file.Py')).toBe('python');
  });
});

describe('isSupportedLanguage', () => {
  it('returns true for supported languages', () => {
    expect(isSupportedLanguage('typescript')).toBe(true);
    expect(isSupportedLanguage('javascript')).toBe(true);
    expect(isSupportedLanguage('python')).toBe(true);
    expect(isSupportedLanguage('prisma')).toBe(true);
  });

  it('returns false for unsupported strings', () => {
    expect(isSupportedLanguage('go')).toBe(false);
    expect(isSupportedLanguage('rust')).toBe(false);
    expect(isSupportedLanguage('')).toBe(false);
    expect(isSupportedLanguage('TYPESCRIPT')).toBe(false);
  });
});

describe('extensionsForLanguage', () => {
  it('returns all TypeScript extensions', () => {
    const exts = extensionsForLanguage('typescript');
    expect(exts).toContain('.ts');
    expect(exts).toContain('.tsx');
    expect(exts.length).toBe(2);
  });

  it('returns all JavaScript extensions', () => {
    const exts = extensionsForLanguage('javascript');
    expect(exts).toContain('.js');
    expect(exts).toContain('.jsx');
    expect(exts).toContain('.mjs');
    expect(exts).toContain('.cjs');
    expect(exts.length).toBe(4);
  });

  it('returns Python extension', () => {
    const exts = extensionsForLanguage('python');
    expect(exts).toEqual(['.py']);
  });

  it('returns Prisma extension', () => {
    const exts = extensionsForLanguage('prisma');
    expect(exts).toEqual(['.prisma']);
  });
});

describe('getAllExtensionMappings', () => {
  it('returns a frozen-like map of all extensions', () => {
    const mappings = getAllExtensionMappings();
    expect(Object.keys(mappings).length).toBeGreaterThanOrEqual(8);
    expect(mappings['.ts']).toBe('typescript');
    expect(mappings['.py']).toBe('python');
  });
});
