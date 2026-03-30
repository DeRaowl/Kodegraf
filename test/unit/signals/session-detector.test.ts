import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  encodeProjectRoot,
  getCurrentSessionId,
  getSessionJsonlPath,
} from '../../../src/signals/session-detector.js';

// ── Helpers ──────────────────────────────────────────────────────────

/** Create a mock Claude projects directory structure and return the fake home. */
function createMockClaudeDir(fakeHome: string, encodedProject: string): string {
  const projectDir = join(fakeHome, '.claude', 'projects', encodedProject);
  mkdirSync(projectDir, { recursive: true });
  return projectDir;
}

/** Write a mock JSONL file with a given mtime offset from now (in ms). */
function writeMockJsonl(dir: string, filename: string, ageMs: number = 0): string {
  const filePath = join(dir, filename);
  writeFileSync(filePath, '{"type":"test"}\n');
  const mtime = new Date(Date.now() - ageMs);
  utimesSync(filePath, mtime, mtime);
  return filePath;
}

// ── Tests ────────────────────────────────────────────────────────────

describe('session-detector', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'kodegraf-session-test-'));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  // ── encodeProjectRoot ──────────────────────────────────────────

  describe('encodeProjectRoot', () => {
    it('replaces slashes with dashes, preserving leading dash', () => {
      expect(encodeProjectRoot('/Users/rahulm/foo')).toBe('-Users-rahulm-foo');
    });

    it('handles deeply nested paths', () => {
      expect(encodeProjectRoot('/Users/rahulm/Documents/workspace/Kodegraf'))
        .toBe('-Users-rahulm-Documents-workspace-Kodegraf');
    });

    it('handles root path', () => {
      expect(encodeProjectRoot('/')).toBe('-');
    });
  });

  // ── getCurrentSessionId ────────────────────────────────────────

  describe('getCurrentSessionId', () => {
    // We need to override homedir() for testing. We do this by mocking
    // the module's use of the filesystem. Instead, we'll test with a
    // project root that, when encoded, points into our temp dir.
    //
    // Strategy: We can't easily mock homedir(), so we test the logic
    // indirectly by verifying behavior with the real filesystem where
    // the .claude directory doesn't exist (synthetic fallback).

    it('returns synthetic when .claude/projects directory does not exist', () => {
      const result = getCurrentSessionId('/nonexistent/project/path-that-surely-does-not-exist');
      expect(result.source).toBe('synthetic');
      expect(result.id).toMatch(/^local-/);
      expect(result.jsonlPath).toBeUndefined();
    });

    it('returns synthetic id matching ISO timestamp format', () => {
      const result = getCurrentSessionId('/nonexistent/path');
      expect(result.id).toMatch(/^local-\d{4}-\d{2}-\d{2}T/);
    });
  });

  // ── getSessionJsonlPath ────────────────────────────────────────

  describe('getSessionJsonlPath', () => {
    it('returns null when session file does not exist', () => {
      const result = getSessionJsonlPath('/nonexistent/project', 'abc-123');
      expect(result).toBeNull();
    });
  });

  // ── Integration-style tests using real filesystem ──────────────
  // These tests work by creating the exact directory structure that
  // getCurrentSessionId would look for under the real ~/.claude/projects/.
  // We use a unique temp project path so it won't collide with real data.

  describe('with mock filesystem (integration)', () => {
    let fakeProjectRoot: string;
    let encodedPath: string;
    let projectDir: string;

    beforeEach(() => {
      // Use a unique project root under tmp so encoded path is unique
      fakeProjectRoot = join(tmpDir, 'mock-project');
      mkdirSync(fakeProjectRoot, { recursive: true });
      encodedPath = encodeProjectRoot(fakeProjectRoot);

      // Create the .claude/projects/<encoded>/ structure under real homedir
      // This is the only way to test without mocking homedir()
      const { homedir } = require('node:os');
      projectDir = join(homedir(), '.claude', 'projects', encodedPath);
      mkdirSync(projectDir, { recursive: true });
    });

    afterEach(() => {
      // Clean up the directory we created under ~/.claude/projects/
      rmSync(projectDir, { recursive: true, force: true });
    });

    it('finds the most recently modified JSONL file', () => {
      // Older file
      writeMockJsonl(projectDir, 'old-session-111.jsonl', 2 * 60 * 1000);
      // Newer file (just now)
      writeMockJsonl(projectDir, 'new-session-222.jsonl', 0);

      const result = getCurrentSessionId(fakeProjectRoot);
      expect(result.source).toBe('claude');
      expect(result.id).toBe('new-session-222');
      expect(result.jsonlPath).toBe(join(projectDir, 'new-session-222.jsonl'));
    });

    it('returns synthetic when all JSONL files are stale', () => {
      // File modified 6 minutes ago (beyond 5-minute threshold)
      writeMockJsonl(projectDir, 'stale-session.jsonl', 6 * 60 * 1000);

      const result = getCurrentSessionId(fakeProjectRoot);
      expect(result.source).toBe('synthetic');
      expect(result.id).toMatch(/^local-/);
    });

    it('returns synthetic when project directory is empty', () => {
      // projectDir exists but has no .jsonl files
      const result = getCurrentSessionId(fakeProjectRoot);
      expect(result.source).toBe('synthetic');
    });

    it('ignores non-JSONL files', () => {
      writeFileSync(join(projectDir, 'README.md'), 'not a session');
      writeFileSync(join(projectDir, 'config.json'), '{}');

      const result = getCurrentSessionId(fakeProjectRoot);
      expect(result.source).toBe('synthetic');
    });

    it('selects most recent among multiple files', () => {
      writeMockJsonl(projectDir, 'aaa.jsonl', 4 * 60 * 1000); // 4 min ago
      writeMockJsonl(projectDir, 'bbb.jsonl', 1 * 60 * 1000); // 1 min ago
      writeMockJsonl(projectDir, 'ccc.jsonl', 3 * 60 * 1000); // 3 min ago

      const result = getCurrentSessionId(fakeProjectRoot);
      expect(result.source).toBe('claude');
      expect(result.id).toBe('bbb');
    });

    it('getSessionJsonlPath returns path for existing session', () => {
      writeMockJsonl(projectDir, 'my-uuid.jsonl', 0);

      const result = getSessionJsonlPath(fakeProjectRoot, 'my-uuid');
      expect(result).toBe(join(projectDir, 'my-uuid.jsonl'));
    });

    it('getSessionJsonlPath returns null for missing session', () => {
      const result = getSessionJsonlPath(fakeProjectRoot, 'does-not-exist');
      expect(result).toBeNull();
    });
  });
});
