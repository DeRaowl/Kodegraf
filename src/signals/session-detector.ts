import { homedir } from 'node:os';
import { readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

// ── Types ──────────────────────────────────────────────────────────────

export interface SessionInfo {
  id: string;
  source: 'claude' | 'synthetic';
  jsonlPath?: string;
}

// ── Constants ──────────────────────────────────────────────────────────

const STALE_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes

// ── Public API ─────────────────────────────────────────────────────────

/**
 * Encode a project root path the way Claude Code does for its filesystem layout.
 * Replaces all `/` with `-`, preserving the leading `-` from the absolute path.
 */
export function encodeProjectRoot(projectRoot: string): string {
  const abs = resolve(projectRoot);
  return abs.replace(/\//g, '-');
}

/**
 * Get the current Claude Code session ID by inspecting JSONL files on disk.
 * Never throws — returns a synthetic fallback on any error.
 */
export function getCurrentSessionId(projectRoot: string): SessionInfo {
  try {
    const abs = resolve(projectRoot);
    const encoded = encodeProjectRoot(abs);
    const projectDir = join(homedir(), '.claude', 'projects', encoded);

    let entries: string[];
    try {
      entries = readdirSync(projectDir);
    } catch {
      return makeSyntheticSession();
    }

    const jsonlFiles = entries.filter(f => f.endsWith('.jsonl'));
    if (jsonlFiles.length === 0) {
      return makeSyntheticSession();
    }

    // Find most recently modified JSONL file
    let bestFile: string | null = null;
    let bestMtime = 0;

    for (const file of jsonlFiles) {
      try {
        const fullPath = join(projectDir, file);
        const stat = statSync(fullPath);
        if (stat.mtimeMs > bestMtime) {
          bestMtime = stat.mtimeMs;
          bestFile = file;
        }
      } catch {
        // Skip files we can't stat
      }
    }

    if (!bestFile) {
      return makeSyntheticSession();
    }

    const ageMs = Date.now() - bestMtime;
    if (ageMs > STALE_THRESHOLD_MS) {
      return makeSyntheticSession();
    }

    const sessionId = bestFile.replace(/\.jsonl$/, '');
    return {
      id: sessionId,
      source: 'claude',
      jsonlPath: join(projectDir, bestFile),
    };
  } catch {
    return makeSyntheticSession();
  }
}

/**
 * Get the JSONL file path for a given session, or null if it doesn't exist.
 * Never throws.
 */
export function getSessionJsonlPath(projectRoot: string, sessionId: string): string | null {
  try {
    const abs = resolve(projectRoot);
    const encoded = encodeProjectRoot(abs);
    const filePath = join(homedir(), '.claude', 'projects', encoded, `${sessionId}.jsonl`);

    statSync(filePath);
    return filePath;
  } catch {
    return null;
  }
}

// ── Helpers ────────────────────────────────────────────────────────────

function makeSyntheticSession(): SessionInfo {
  return {
    id: `local-${new Date().toISOString()}`,
    source: 'synthetic',
  };
}
