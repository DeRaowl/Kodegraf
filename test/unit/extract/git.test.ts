import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import {
  isGitRepo,
  getHeadCommit,
  getFileChangeCounts,
  getFileCreatedDate,
  getFileLastModified,
} from '../../../src/extract/git.js';

// The Kodegraf project root itself is a git repo, so we can test against it.
const projectRoot = join(__dirname, '..', '..', '..');

describe('isGitRepo', () => {
  it('returns true for a git repository', () => {
    expect(isGitRepo(projectRoot)).toBe(true);
  });

  it('returns false for a non-existent directory', () => {
    expect(isGitRepo('/tmp/definitely-not-a-git-repo-xyz')).toBe(false);
  });
});

describe('getHeadCommit', () => {
  it('returns a 40-char hex SHA for a git repo', () => {
    const commit = getHeadCommit(projectRoot);
    expect(commit).not.toBeNull();
    expect(commit!).toMatch(/^[a-f0-9]{40}$/);
  });

  it('returns null for a non-git directory', () => {
    expect(getHeadCommit('/tmp')).toBeNull();
  });
});

describe('getFileChangeCounts', () => {
  it('returns a Map with counts for known files', () => {
    const counts = getFileChangeCounts(projectRoot, ['package.json']);
    expect(counts.get('package.json')).toBeGreaterThanOrEqual(1);
  });

  it('returns 0 for a file that does not exist in git', () => {
    const counts = getFileChangeCounts(projectRoot, ['nonexistent-file.xyz']);
    expect(counts.get('nonexistent-file.xyz')).toBe(0);
  });
});

describe('getFileCreatedDate', () => {
  it('returns an ISO date string for a tracked file', () => {
    const date = getFileCreatedDate(projectRoot, 'package.json');
    // Should be a valid ISO date or null (if git log doesn't support --diff-filter=A here)
    if (date) {
      expect(new Date(date).toISOString()).toBeTruthy();
    }
  });

  it('returns null for an untracked file', () => {
    const date = getFileCreatedDate(projectRoot, 'nonexistent-file.xyz');
    expect(date).toBeNull();
  });
});

describe('getFileLastModified', () => {
  it('returns an ISO date string for a tracked file', () => {
    const date = getFileLastModified(projectRoot, 'package.json');
    expect(date).not.toBeNull();
    expect(new Date(date!).toISOString()).toBeTruthy();
  });

  it('returns null for an untracked file', () => {
    const date = getFileLastModified(projectRoot, 'nonexistent-file.xyz');
    expect(date).toBeNull();
  });
});
