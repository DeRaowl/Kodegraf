/**
 * Check system types — result, context, and severity interfaces.
 */

export type CheckSeverity = 'error' | 'warning' | 'info';

export type CheckStatus = 'pass' | 'fail';

export interface CheckResult {
  checkId: string;          // 'import-exists', 'export-exists', 'fn-exists', etc.
  severity: CheckSeverity;
  status: CheckStatus;
  file: string;
  line?: number;
  message: string;
  suggestion?: string;      // "Did you mean 'userPreference'?"
}

export interface CheckSummary {
  passed: number;
  failed: number;
  warnings: number;
}

export interface CheckOutput {
  results: CheckResult[];
  summary: CheckSummary;
}

/**
 * Range of added lines from a diff hunk.
 */
export interface LineRange {
  start: number;
  end: number;
}

/**
 * Changed file info from git diff parsing.
 */
export interface DiffFile {
  filePath: string;
  addedRanges: LineRange[];
}
