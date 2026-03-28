import { describe, it, expect } from 'vitest';
import { execSync } from 'node:child_process';
import { join } from 'node:path';

const CLI = join(process.cwd(), 'bin', 'kodegraf.mjs');

function run(args: string): string {
  return execSync(`node ${CLI} ${args}`, {
    encoding: 'utf-8',
    cwd: process.cwd(),
  }).trim();
}

function runMayFail(args: string): { stdout: string; exitCode: number } {
  try {
    const stdout = execSync(`node ${CLI} ${args}`, {
      encoding: 'utf-8',
      cwd: process.cwd(),
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
    return { stdout, exitCode: 0 };
  } catch (err: any) {
    return {
      stdout: (err.stdout || '').trim(),
      exitCode: err.status ?? 1,
    };
  }
}

describe('CLI', () => {
  it('prints help text with --help', () => {
    const output = run('--help');
    expect(output).toContain('kodegraf');
    expect(output).toContain('A living knowledge graph from your codebase');
    expect(output).toContain('build');
    expect(output).toContain('query');
    expect(output).toContain('check');
    expect(output).toContain('init');
    expect(output).toContain('export');
  });

  it('prints version with --version', () => {
    const output = run('--version');
    expect(output).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('shows error for unknown command', () => {
    const result = runMayFail('nonexistent');
    expect(result.exitCode).not.toBe(0);
  });

  it('registers all planned commands', () => {
    const output = run('--help');
    const expectedCommands = [
      'init', 'build', 'sync', 'stats', 'doctor',
      'query', 'find', 'deps', 'dependents', 'impact',
      'boundaries', 'hubs', 'cycles', 'layers', 'gaps',
      'coverage', 'recent', 'hotspots', 'stale',
      'check', 'export', 'validate',
    ];
    for (const cmd of expectedCommands) {
      expect(output).toContain(cmd);
    }
  });
});
