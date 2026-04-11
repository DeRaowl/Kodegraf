import { describe, it, expect } from 'vitest';
import { parseDiff, isLineInChangedRange } from '../../../src/check/diff.js';

describe('parseDiff', () => {
  it('parses a simple diff with one file and one hunk', () => {
    const diff = `diff --git a/src/auth.ts b/src/auth.ts
index abc1234..def5678 100644
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -10,0 +11,3 @@
+export function newFunction() {
+  return true;
+}`;

    const result = parseDiff(diff);
    expect(result).toHaveLength(1);
    expect(result[0].filePath).toBe('src/auth.ts');
    expect(result[0].addedRanges).toEqual([{ start: 11, end: 13 }]);
  });

  it('parses multiple files with multiple hunks', () => {
    const diff = `diff --git a/src/auth.ts b/src/auth.ts
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -5,0 +6,2 @@
+line1
+line2
@@ -20,0 +23,1 @@
+line3
diff --git a/src/models.ts b/src/models.ts
--- a/src/models.ts
+++ b/src/models.ts
@@ -1,2 +1,3 @@
+new first line`;

    const result = parseDiff(diff);
    expect(result).toHaveLength(2);

    expect(result[0].filePath).toBe('src/auth.ts');
    expect(result[0].addedRanges).toEqual([
      { start: 6, end: 7 },
      { start: 23, end: 23 },
    ]);

    expect(result[1].filePath).toBe('src/models.ts');
    expect(result[1].addedRanges).toEqual([{ start: 1, end: 3 }]);
  });

  it('handles deletion-only hunks (count=0) by skipping them', () => {
    const diff = `diff --git a/src/auth.ts b/src/auth.ts
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -5,3 +5,0 @@`;

    const result = parseDiff(diff);
    // No added lines, so the file should not appear
    expect(result).toHaveLength(0);
  });

  it('handles single-line hunks without count', () => {
    const diff = `diff --git a/src/auth.ts b/src/auth.ts
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -5 +5 @@`;

    const result = parseDiff(diff);
    expect(result).toHaveLength(1);
    expect(result[0].addedRanges).toEqual([{ start: 5, end: 5 }]);
  });

  it('returns empty array for empty diff', () => {
    expect(parseDiff('')).toEqual([]);
  });
});

describe('isLineInChangedRange', () => {
  const ranges = [
    { start: 5, end: 10 },
    { start: 20, end: 25 },
  ];

  it('returns true for lines within a range', () => {
    expect(isLineInChangedRange(5, ranges)).toBe(true);
    expect(isLineInChangedRange(7, ranges)).toBe(true);
    expect(isLineInChangedRange(10, ranges)).toBe(true);
    expect(isLineInChangedRange(20, ranges)).toBe(true);
    expect(isLineInChangedRange(23, ranges)).toBe(true);
  });

  it('returns false for lines outside all ranges', () => {
    expect(isLineInChangedRange(1, ranges)).toBe(false);
    expect(isLineInChangedRange(4, ranges)).toBe(false);
    expect(isLineInChangedRange(11, ranges)).toBe(false);
    expect(isLineInChangedRange(19, ranges)).toBe(false);
    expect(isLineInChangedRange(26, ranges)).toBe(false);
  });

  it('returns false for empty ranges', () => {
    expect(isLineInChangedRange(5, [])).toBe(false);
  });
});
