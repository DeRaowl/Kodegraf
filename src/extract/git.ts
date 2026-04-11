/**
 * Git integration — extract temporal data from git history.
 *
 * All functions gracefully return null/defaults if git is unavailable
 * or the project is not a git repo.
 */

import { execSync } from 'node:child_process';

const EXEC_OPTS = { stdio: 'pipe' as const, encoding: 'utf-8' as const };

/**
 * Check whether the given directory is inside a git work tree.
 */
export function isGitRepo(projectRoot: string): boolean {
  try {
    const result = execSync('git rev-parse --is-inside-work-tree', {
      ...EXEC_OPTS,
      cwd: projectRoot,
    });
    return result.trim() === 'true';
  } catch {
    return false;
  }
}

/**
 * Get the current HEAD commit hash (full SHA).
 * Returns null if not a git repo or git fails.
 */
export function getHeadCommit(projectRoot: string): string | null {
  try {
    const result = execSync('git rev-parse HEAD', {
      ...EXEC_OPTS,
      cwd: projectRoot,
    });
    return result.trim() || null;
  } catch {
    return null;
  }
}

/**
 * For each file path (relative to projectRoot), count the number of
 * commits that touched it. Returns a Map from filePath to commit count.
 */
export function getFileChangeCounts(
  projectRoot: string,
  filePaths: string[],
): Map<string, number> {
  const counts = new Map<string, number>();

  for (const filePath of filePaths) {
    try {
      const result = execSync(
        `git log --oneline -- "${filePath}"`,
        { ...EXEC_OPTS, cwd: projectRoot },
      );
      const lines = result.trim().split('\n').filter((l) => l.length > 0);
      counts.set(filePath, lines.length);
    } catch {
      counts.set(filePath, 0);
    }
  }

  return counts;
}

/**
 * Get the date when a file was first added to git (ISO 8601 format).
 * Returns null if unavailable.
 */
export function getFileCreatedDate(
  projectRoot: string,
  filePath: string,
): string | null {
  try {
    const result = execSync(
      `git log --format="%aI" --diff-filter=A -- "${filePath}"`,
      { ...EXEC_OPTS, cwd: projectRoot },
    );
    const date = result.trim().split('\n')[0];
    return date || null;
  } catch {
    return null;
  }
}

/**
 * Get the date of the most recent commit that modified a file (ISO 8601 format).
 * Returns null if unavailable.
 */
export function getFileLastModified(
  projectRoot: string,
  filePath: string,
): string | null {
  try {
    const result = execSync(
      `git log -1 --format="%aI" -- "${filePath}"`,
      { ...EXEC_OPTS, cwd: projectRoot },
    );
    const date = result.trim();
    return date || null;
  } catch {
    return null;
  }
}
