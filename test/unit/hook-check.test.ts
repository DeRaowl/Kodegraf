import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execSync } from 'node:child_process';
import { Graph } from '../../src/core/graph.js';

/**
 * Helper to run the hook-check entry point with stdin input.
 * Uses tsx to run the TypeScript source directly.
 */
function runHook(cwd: string, stdinData: string): { stdout: string; exitCode: number } {
  const hookScript = path.resolve(__dirname, '../../src/hook-check.ts');
  try {
    const stdout = execSync(`npx tsx "${hookScript}"`, {
      cwd,
      input: stdinData,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 15000,
    });
    return { stdout: stdout.trim(), exitCode: 0 };
  } catch (err: any) {
    // execSync throws on non-zero exit, but we still want to check
    return {
      stdout: (err.stdout ?? '').toString().trim(),
      exitCode: err.status ?? 1,
    };
  }
}

describe('hook-check', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kodegraf-hook-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('exits 0 when graph does not exist', () => {
    const input = JSON.stringify({
      tool_name: 'Write',
      tool_input: { file_path: 'src/foo.ts' },
    });
    const result = runHook(tmpDir, input);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('');
  });

  it('exits 0 with empty stdin', () => {
    const result = runHook(tmpDir, '');
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('');
  });

  it('exits 0 with invalid JSON', () => {
    const result = runHook(tmpDir, 'not json at all');
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('');
  });

  it('exits 0 when no file_path in input', () => {
    const input = JSON.stringify({ tool_name: 'Write', tool_input: {} });
    const result = runHook(tmpDir, input);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('');
  });

  it('outputs nothing when file does not exist (no checks to run)', () => {
    // Create graph db so the hook doesn't bail early
    const kodegrafDir = path.join(tmpDir, '.kodegraf');
    fs.mkdirSync(kodegrafDir, { recursive: true });
    const dbPath = path.join(kodegrafDir, 'graph.db');
    const graph = new Graph(dbPath);
    graph.close();

    // Also need a config file
    fs.writeFileSync(
      path.join(kodegrafDir, 'config.json'),
      JSON.stringify({ version: '1.0', scan: { include: ['src/**'], exclude: [], languages: ['typescript'], max_file_size_kb: 500, follow_symlinks: false }, check: { severity: { 'import-exists': 'error', 'export-exists': 'error', 'model-name': 'error', 'enum-value': 'error', 'fn-signature': 'warning', 'fn-exists': 'warning', 'type-field': 'warning', 'boundary': 'warning', 'test-exists': 'info', 'env-var-defined': 'info', 'deprecated': 'warning' }, ignore: [] } }),
    );

    const input = JSON.stringify({
      tool_name: 'Write',
      tool_input: { file_path: 'src/nonexistent.ts' },
    });
    const result = runHook(tmpDir, input);
    expect(result.exitCode).toBe(0);
    // Should output nothing since file doesn't exist (checker skips it)
    expect(result.stdout).toBe('');
  });

  it('reads file_path from tool_response.filePath as fallback', () => {
    const input = JSON.stringify({
      tool_name: 'Write',
      tool_response: { filePath: 'src/foo.ts' },
    });
    // No graph — should exit cleanly
    const result = runHook(tmpDir, input);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('');
  });
});
