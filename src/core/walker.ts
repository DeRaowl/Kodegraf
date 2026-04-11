import fg from 'fast-glob';
import ignore, { type Ignore } from 'ignore';
import { readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { detectLanguage, type SupportedLanguage } from './language.js';
import type { ScanConfig } from './config.js';

// ── Types ────────────────────────────────────────────────────────────

export interface WalkedFile {
  /** Absolute file path */
  filePath: string;
  /** Path relative to project root */
  relativePath: string;
  /** Detected language (null if unknown) */
  language: SupportedLanguage | null;
  /** File size in bytes */
  sizeBytes: number;
}

export interface WalkOptions {
  /** Project root directory (absolute path) */
  projectRoot: string;
  /** Scan configuration from KodegrafConfig */
  scanConfig: ScanConfig;
}

// ── Gitignore Parsing ────────────────────────────────────────────────

function loadGitignore(projectRoot: string): Ignore {
  const ig = ignore();

  // Always ignore these regardless of .gitignore
  ig.add(['node_modules', '.git']);

  const gitignorePath = join(projectRoot, '.gitignore');
  if (existsSync(gitignorePath)) {
    try {
      const content = readFileSync(gitignorePath, 'utf-8');
      ig.add(content);
    } catch {
      // Ignore read errors
    }
  }

  return ig;
}

// ── File Walker ──────────────────────────────────────────────────────

/**
 * Walk the project tree, respecting .gitignore and config scan patterns.
 *
 * Uses fast-glob for include patterns and the `ignore` package for .gitignore parsing.
 * Filters by config exclude patterns and max_file_size_kb.
 *
 * Returns an array of WalkedFile objects sorted by relative path.
 */
export async function walkFiles(options: WalkOptions): Promise<WalkedFile[]> {
  const { projectRoot, scanConfig } = options;
  const maxBytes = (scanConfig.max_file_size_kb ?? 500) * 1024;

  // Load .gitignore rules
  const ig = loadGitignore(projectRoot);

  // Use fast-glob to find files matching include patterns
  const files = await fg(scanConfig.include, {
    cwd: projectRoot,
    absolute: false,
    onlyFiles: true,
    dot: false,
    followSymbolicLinks: scanConfig.follow_symlinks ?? false,
    ignore: scanConfig.exclude,
  });

  const results: WalkedFile[] = [];

  for (const relPath of files) {
    // Apply .gitignore filtering
    if (ig.ignores(relPath)) {
      continue;
    }

    const absPath = join(projectRoot, relPath);

    // Get file size and skip oversized files
    let size: number;
    try {
      const stat = statSync(absPath);
      size = stat.size;
    } catch {
      continue; // Skip files we can't stat
    }

    if (size > maxBytes) {
      continue;
    }

    const language = detectLanguage(relPath);

    results.push({
      filePath: absPath,
      relativePath: relPath,
      language,
      sizeBytes: size,
    });
  }

  // Sort by relative path for deterministic output
  results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  return results;
}

/**
 * Filter walked files to only include files with a known/supported language.
 */
export function filterByLanguage(files: WalkedFile[]): WalkedFile[] {
  return files.filter((f) => f.language !== null);
}

/**
 * Filter walked files to only those matching specific languages.
 */
export function filterByLanguages(
  files: WalkedFile[],
  languages: string[],
): WalkedFile[] {
  const langSet = new Set(languages);
  return files.filter((f) => f.language !== null && langSet.has(f.language));
}
