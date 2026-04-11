import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  getDefaultConfig,
  loadConfig,
  validateConfig,
  deepMerge,
  CONFIG_DIR,
  CONFIG_FILE,
  type KodegrafConfig,
} from '../../../src/core/config.js';

function makeTmpDir(): string {
  const dir = join(tmpdir(), `kodegraf-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe('getDefaultConfig', () => {
  it('returns a valid config with all required fields', () => {
    const config = getDefaultConfig();
    expect(config.version).toBe('1.0');
    expect(config.project.root).toBe('.');
    expect(config.scan.include).toBeInstanceOf(Array);
    expect(config.scan.include.length).toBeGreaterThan(0);
    expect(config.scan.exclude).toBeInstanceOf(Array);
    expect(config.scan.max_file_size_kb).toBe(500);
    expect(config.check.severity['import-exists']).toBe('error');
    expect(config.check.severity['test-exists']).toBe('info');
    expect(config.vault.output_dir).toBe('.kodegraf/vault');
  });

  it('passes validation', () => {
    const errors = validateConfig(getDefaultConfig());
    expect(errors).toEqual([]);
  });
});

describe('deepMerge', () => {
  it('merges nested objects', () => {
    const defaults = { a: { b: 1, c: 2 }, d: 3 };
    const overrides = { a: { b: 10 } };
    const result = deepMerge(defaults, overrides);
    expect(result).toEqual({ a: { b: 10, c: 2 }, d: 3 });
  });

  it('overrides arrays entirely', () => {
    const defaults = { items: [1, 2, 3] };
    const overrides = { items: [4, 5] };
    const result = deepMerge(defaults, overrides);
    expect(result).toEqual({ items: [4, 5] });
  });

  it('adds new keys from overrides', () => {
    const defaults = { a: 1 };
    const overrides = { a: 1, b: 2 };
    const result = deepMerge(defaults, overrides);
    expect(result).toEqual({ a: 1, b: 2 });
  });

  it('handles empty overrides', () => {
    const defaults = { a: 1, b: { c: 2 } };
    const result = deepMerge(defaults, {});
    expect(result).toEqual({ a: 1, b: { c: 2 } });
  });
});

describe('validateConfig', () => {
  it('accepts a valid default config', () => {
    const errors = validateConfig(getDefaultConfig());
    expect(errors).toEqual([]);
  });

  it('rejects invalid severity values', () => {
    const config = getDefaultConfig();
    (config.check.severity as Record<string, string>)['import-exists'] = 'fatal';
    const errors = validateConfig(config);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].field).toBe('check.severity.import-exists');
    expect(errors[0].message).toContain('fatal');
  });

  it('rejects empty scan.include', () => {
    const config = getDefaultConfig();
    config.scan.include = [];
    const errors = validateConfig(config);
    expect(errors.some((e) => e.field === 'scan.include')).toBe(true);
  });

  it('rejects unknown languages', () => {
    const config = getDefaultConfig();
    config.scan.languages = ['typescript', 'cobol'];
    const errors = validateConfig(config);
    expect(errors.some((e) => e.field === 'scan.languages' && e.message.includes('cobol'))).toBe(true);
  });

  it('rejects negative max_file_size_kb', () => {
    const config = getDefaultConfig();
    config.scan.max_file_size_kb = -1;
    const errors = validateConfig(config);
    expect(errors.some((e) => e.field === 'scan.max_file_size_kb')).toBe(true);
  });
});

describe('loadConfig', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir();
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns defaults when no config file exists', () => {
    const config = loadConfig(tmpDir);
    expect(config.version).toBe('1.0');
    expect(config.scan.include).toEqual(getDefaultConfig().scan.include);
  });

  it('deep-merges user config with defaults', () => {
    const configDir = join(tmpDir, CONFIG_DIR);
    mkdirSync(configDir, { recursive: true });
    writeFileSync(
      join(configDir, CONFIG_FILE),
      JSON.stringify({
        version: '1.0',
        project: { name: 'my-project' },
        scan: { include: ['custom/**'], languages: ['python'] },
      }),
    );

    const config = loadConfig(tmpDir);
    expect(config.project.name).toBe('my-project');
    expect(config.project.root).toBe('.'); // preserved from defaults
    expect(config.scan.include).toEqual(['custom/**']); // overridden
    expect(config.scan.exclude).toEqual(getDefaultConfig().scan.exclude); // from defaults
    expect(config.scan.languages).toEqual(['python']); // overridden
  });

  it('throws on invalid JSON', () => {
    const configDir = join(tmpDir, CONFIG_DIR);
    mkdirSync(configDir, { recursive: true });
    writeFileSync(join(configDir, CONFIG_FILE), '{ broken json');
    expect(() => loadConfig(tmpDir)).toThrow('Invalid JSON');
  });

  it('throws on validation errors after merge', () => {
    const configDir = join(tmpDir, CONFIG_DIR);
    mkdirSync(configDir, { recursive: true });
    writeFileSync(
      join(configDir, CONFIG_FILE),
      JSON.stringify({
        version: '1.0',
        check: {
          severity: {
            'import-exists': 'fatal',
          },
        },
      }),
    );
    expect(() => loadConfig(tmpDir)).toThrow('Config validation errors');
  });
});
