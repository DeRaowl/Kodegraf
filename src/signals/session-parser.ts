/**
 * Session parser — extract metadata from Claude Code JSONL session files.
 */

import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

// ── Types ──────────────────────────────────────────────────────────────

export interface SessionMetadata {
  sessionId: string;
  model: string | null;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalToolCalls: number;
  startedAt: string | null;
  endedAt: string | null;
  duration: number | null; // in seconds
  linesProcessed: number;
  linesSkipped: number;
}

// ── Public API ─────────────────────────────────────────────────────────

/**
 * Parse a Claude Code session JSONL file and extract aggregated metadata.
 * Returns null if the file cannot be read. Never throws.
 */
export function parseSessionFile(filePath: string): SessionMetadata | null {
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf-8');
  } catch {
    return null;
  }

  const sessionId = basename(filePath).replace(/\.jsonl$/, '');

  const lines = raw.split('\n');

  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalToolCalls = 0;
  let linesProcessed = 0;
  let linesSkipped = 0;

  let startedAt: string | null = null;
  let endedAt: string | null = null;

  // Track model frequency to pick the most common one
  const modelCounts = new Map<string, number>();

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '') continue; // skip blank lines (e.g. trailing newline)

    let event: Record<string, unknown>;
    try {
      event = JSON.parse(trimmed);
      linesProcessed++;
    } catch {
      linesSkipped++;
      continue;
    }

    // Track timestamps from any event
    const timestamp = typeof event.timestamp === 'string' ? event.timestamp : null;
    if (timestamp) {
      if (startedAt === null || timestamp < startedAt) {
        startedAt = timestamp;
      }
      if (endedAt === null || timestamp > endedAt) {
        endedAt = timestamp;
      }
    }

    // Process assistant events
    if (event.type === 'assistant') {
      const message = event.message as Record<string, unknown> | undefined;
      if (!message) continue;

      // Model
      if (typeof message.model === 'string') {
        const m = message.model;
        modelCounts.set(m, (modelCounts.get(m) ?? 0) + 1);
      }

      // Usage
      const usage = message.usage as Record<string, unknown> | undefined;
      if (usage) {
        if (typeof usage.input_tokens === 'number') {
          totalInputTokens += usage.input_tokens;
        }
        if (typeof usage.output_tokens === 'number') {
          totalOutputTokens += usage.output_tokens;
        }
      }

      // Tool calls
      const content = message.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (
            block !== null &&
            typeof block === 'object' &&
            (block as Record<string, unknown>).type === 'tool_use'
          ) {
            totalToolCalls++;
          }
        }
      }
    }
  }

  // Determine most common model
  let model: string | null = null;
  let maxCount = 0;
  for (const [m, count] of modelCounts) {
    if (count > maxCount) {
      maxCount = count;
      model = m;
    }
  }

  // Calculate duration
  let duration: number | null = null;
  if (startedAt !== null && endedAt !== null) {
    const startMs = new Date(startedAt).getTime();
    const endMs = new Date(endedAt).getTime();
    if (!isNaN(startMs) && !isNaN(endMs)) {
      duration = Math.round((endMs - startMs) / 1000);
    }
  }

  return {
    sessionId,
    model,
    totalInputTokens,
    totalOutputTokens,
    totalToolCalls,
    startedAt,
    endedAt,
    duration,
    linesProcessed,
    linesSkipped,
  };
}
