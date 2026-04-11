import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseSessionFile } from '../../../src/signals/session-parser.js';

// ── Helpers ──────────────────────────────────────────────────────────

function jsonl(...objects: Record<string, unknown>[]): string {
  return objects.map(o => JSON.stringify(o)).join('\n') + '\n';
}

function assistantEvent(
  model: string,
  inputTokens: number,
  outputTokens: number,
  content: unknown[] = [{ type: 'text', text: 'hello' }],
  timestamp?: string,
): Record<string, unknown> {
  return {
    type: 'assistant',
    message: {
      model,
      usage: {
        input_tokens: inputTokens,
        output_tokens: outputTokens,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
      content,
    },
    ...(timestamp ? { timestamp } : {}),
  };
}

// ── Tests ────────────────────────────────────────────────────────────

describe('session-parser', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'kodegraf-parser-test-'));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  // ── Happy path ──────────────────────────────────────────────────

  it('parses well-formed JSONL with correct token totals, model, and duration', () => {
    const filePath = join(tmpDir, 'abc-123.jsonl');
    writeFileSync(filePath, jsonl(
      { type: 'system', timestamp: '2026-03-29T10:00:00.000Z' },
      { type: 'user', timestamp: '2026-03-29T10:00:01.000Z' },
      assistantEvent('claude-opus-4-6', 1000, 200, [{ type: 'text', text: 'hi' }], '2026-03-29T10:00:05.000Z'),
      assistantEvent('claude-opus-4-6', 500, 100, [{ type: 'text', text: 'bye' }], '2026-03-29T10:05:00.000Z'),
    ));

    const result = parseSessionFile(filePath);
    expect(result).not.toBeNull();
    expect(result!.sessionId).toBe('abc-123');
    expect(result!.model).toBe('claude-opus-4-6');
    expect(result!.totalInputTokens).toBe(1500);
    expect(result!.totalOutputTokens).toBe(300);
    expect(result!.startedAt).toBe('2026-03-29T10:00:00.000Z');
    expect(result!.endedAt).toBe('2026-03-29T10:05:00.000Z');
    expect(result!.duration).toBe(300); // 5 minutes = 300 seconds
    expect(result!.linesProcessed).toBe(4);
    expect(result!.linesSkipped).toBe(0);
  });

  it('sums tokens correctly across multiple assistant messages', () => {
    const filePath = join(tmpDir, 'multi-tokens.jsonl');
    writeFileSync(filePath, jsonl(
      assistantEvent('claude-opus-4-6', 100, 50),
      assistantEvent('claude-opus-4-6', 200, 75),
      assistantEvent('claude-opus-4-6', 300, 125),
    ));

    const result = parseSessionFile(filePath)!;
    expect(result.totalInputTokens).toBe(600);
    expect(result.totalOutputTokens).toBe(250);
  });

  it('counts tool_use blocks correctly across messages', () => {
    const filePath = join(tmpDir, 'tool-calls.jsonl');
    writeFileSync(filePath, jsonl(
      assistantEvent('claude-opus-4-6', 100, 50, [
        { type: 'text', text: 'reading file' },
        { type: 'tool_use', name: 'Read', input: { file_path: '/foo' } },
      ]),
      assistantEvent('claude-opus-4-6', 200, 75, [
        { type: 'tool_use', name: 'Edit', input: {} },
        { type: 'text', text: 'done' },
        { type: 'tool_use', name: 'Bash', input: { command: 'ls' } },
      ]),
    ));

    const result = parseSessionFile(filePath)!;
    expect(result.totalToolCalls).toBe(3);
  });

  it('picks the most common model when multiple models appear', () => {
    const filePath = join(tmpDir, 'multi-model.jsonl');
    writeFileSync(filePath, jsonl(
      assistantEvent('claude-sonnet-4-20250514', 100, 50),
      assistantEvent('claude-opus-4-6', 100, 50),
      assistantEvent('claude-opus-4-6', 100, 50),
      assistantEvent('claude-opus-4-6', 100, 50),
    ));

    const result = parseSessionFile(filePath)!;
    expect(result.model).toBe('claude-opus-4-6');
  });

  // ── Edge cases ──────────────────────────────────────────────────

  it('skips corrupt lines and increments linesSkipped', () => {
    const filePath = join(tmpDir, 'corrupt.jsonl');
    const content = [
      JSON.stringify(assistantEvent('claude-opus-4-6', 100, 50)),
      'THIS IS NOT VALID JSON {{{',
      JSON.stringify(assistantEvent('claude-opus-4-6', 200, 75)),
      '}{ALSO BROKEN',
    ].join('\n') + '\n';
    writeFileSync(filePath, content);

    const result = parseSessionFile(filePath)!;
    expect(result.totalInputTokens).toBe(300);
    expect(result.totalOutputTokens).toBe(125);
    expect(result.linesProcessed).toBe(2);
    expect(result.linesSkipped).toBe(2);
  });

  it('returns metadata with zero values for empty file', () => {
    const filePath = join(tmpDir, 'empty.jsonl');
    writeFileSync(filePath, '');

    const result = parseSessionFile(filePath)!;
    expect(result.sessionId).toBe('empty');
    expect(result.model).toBeNull();
    expect(result.totalInputTokens).toBe(0);
    expect(result.totalOutputTokens).toBe(0);
    expect(result.totalToolCalls).toBe(0);
    expect(result.startedAt).toBeNull();
    expect(result.endedAt).toBeNull();
    expect(result.duration).toBeNull();
    expect(result.linesProcessed).toBe(0);
    expect(result.linesSkipped).toBe(0);
  });

  it('returns null model and zero tokens when no assistant events exist', () => {
    const filePath = join(tmpDir, 'no-assistant.jsonl');
    writeFileSync(filePath, jsonl(
      { type: 'system', timestamp: '2026-03-29T10:00:00.000Z' },
      { type: 'user', timestamp: '2026-03-29T10:00:05.000Z' },
      { type: 'file-history-snapshot', timestamp: '2026-03-29T10:00:10.000Z' },
    ));

    const result = parseSessionFile(filePath)!;
    expect(result.model).toBeNull();
    expect(result.totalInputTokens).toBe(0);
    expect(result.totalOutputTokens).toBe(0);
    expect(result.totalToolCalls).toBe(0);
    expect(result.linesProcessed).toBe(3);
    // Timestamps should still be tracked from non-assistant events
    expect(result.startedAt).toBe('2026-03-29T10:00:00.000Z');
    expect(result.endedAt).toBe('2026-03-29T10:00:10.000Z');
    expect(result.duration).toBe(10);
  });

  it('silently ignores unknown event types', () => {
    const filePath = join(tmpDir, 'unknown-types.jsonl');
    writeFileSync(filePath, jsonl(
      { type: 'queue-operation', timestamp: '2026-03-29T10:00:00.000Z' },
      { type: 'last-prompt', timestamp: '2026-03-29T10:00:01.000Z' },
      { type: 'some-future-type', data: 'whatever' },
    ));

    const result = parseSessionFile(filePath)!;
    expect(result.linesProcessed).toBe(3);
    expect(result.linesSkipped).toBe(0);
    expect(result.model).toBeNull();
    expect(result.totalInputTokens).toBe(0);
  });

  // ── Error path ──────────────────────────────────────────────────

  it('returns null when file does not exist', () => {
    const result = parseSessionFile('/nonexistent/path/to/session.jsonl');
    expect(result).toBeNull();
  });
});
