/**
 * Git diff parser — extracts changed files and line ranges from unified diff output.
 * Designed to parse `git diff --unified=0` output where each hunk is exactly the changed lines.
 */

import type { DiffFile, LineRange } from './types.js';

/**
 * Parse `git diff --unified=0` output and extract changed files with their added line ranges.
 *
 * Parses:
 * - `diff --git a/file b/file` lines to identify files
 * - `@@ -old,count +new,count @@` hunk headers to identify added line ranges
 */
export function parseDiff(diffOutput: string): DiffFile[] {
  const files: DiffFile[] = [];
  const lines = diffOutput.split('\n');

  let currentFile: DiffFile | null = null;

  for (const line of lines) {
    // Match: diff --git a/path b/path
    const fileMatch = line.match(/^diff --git a\/.+ b\/(.+)$/);
    if (fileMatch) {
      if (currentFile && currentFile.addedRanges.length > 0) {
        files.push(currentFile);
      }
      currentFile = { filePath: fileMatch[1], addedRanges: [] };
      continue;
    }

    // Match: @@ -old[,count] +new[,count] @@
    const hunkMatch = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (hunkMatch && currentFile) {
      const start = parseInt(hunkMatch[1], 10);
      const count = hunkMatch[2] !== undefined ? parseInt(hunkMatch[2], 10) : 1;

      // count=0 means lines were only deleted, no additions
      if (count > 0) {
        currentFile.addedRanges.push({
          start,
          end: start + count - 1,
        });
      }
      continue;
    }
  }

  // Push the last file
  if (currentFile && currentFile.addedRanges.length > 0) {
    files.push(currentFile);
  }

  return files;
}

/**
 * Check if a given line number falls within any of the changed ranges.
 */
export function isLineInChangedRange(line: number, ranges: LineRange[]): boolean {
  return ranges.some(r => line >= r.start && line <= r.end);
}
