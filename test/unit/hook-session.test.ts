import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execSync } from 'node:child_process';
import { Graph } from '../../src/core/graph.js';

/**
 * Helper to run the hook-session entry point.
 * Uses tsx to run the TypeScript source directly.
 */
function runSessionHook(cwd: string): { stdout: string; exitCode: number } {
  const hookScript = path.resolve(__dirname, '../../src/hook-session.ts');
  try {
    const stdout = execSync(`npx tsx "${hookScript}"`, {
      cwd,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 30000,
    });
    return { stdout: stdout.trim(), exitCode: 0 };
  } catch (err: any) {
    return {
      stdout: (err.stdout ?? '').toString().trim(),
      exitCode: err.status ?? 1,
    };
  }
}

describe('hook-session', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kodegraf-session-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('exits 0 and outputs hint when no graph exists', () => {
    const result = runSessionHook(tmpDir);
    expect(result.exitCode).toBe(0);

    const parsed = JSON.parse(result.stdout);
    expect(parsed.systemMessage).toContain('no graph found');
    expect(parsed.systemMessage).toContain('kodegraf init');
  });

  it('always exits 0 even in unexpected scenarios', () => {
    // Create a malformed kodegraf dir to test error resilience
    const kodegrafDir = path.join(tmpDir, '.kodegraf');
    fs.mkdirSync(kodegrafDir, { recursive: true });
    // Write a corrupted database file
    fs.writeFileSync(path.join(kodegrafDir, 'graph.db'), 'not a sqlite database');

    const result = runSessionHook(tmpDir);
    // Should still exit 0 — never crash the hook system
    expect(result.exitCode).toBe(0);
  });
});
