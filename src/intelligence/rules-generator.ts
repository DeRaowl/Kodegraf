/**
 * Smart CLAUDE.md generator — produces content with mistake memory,
 * conventions, and architecture map for injection into CLAUDE.md.
 *
 * Total generated content is kept under 60 lines.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Graph } from '../core/graph.js';
import { SignalStore } from '../signals/store.js';
import { detectConventions, formatConvention } from './conventions.js';
import { generateArchitectureMap } from './architecture.js';

const MARKER_START = '<!-- kodegraf:start -->';
const MARKER_END = '<!-- kodegraf:end -->';

/**
 * Generate the Kodegraf section content for CLAUDE.md.
 * Three subsections: Learned Rules, Coding Conventions, Architecture.
 *
 * When a SignalStore is provided, rules come from data-driven failure patterns.
 * Falls back to hallucination-based rules when no SignalStore is available.
 */
export function generateRules(projectRoot: string, graph: Graph, signalStore?: SignalStore): string {
  const lines: string[] = [];

  // Section 1: Learned Rules (data-driven from failure patterns)
  lines.push('## Learned Rules');
  lines.push('');

  const store = signalStore ?? new SignalStore(graph.getDatabase());
  const activeRules = store.getActiveRules();

  if (activeRules.length > 0) {
    for (const rule of activeRules) {
      lines.push(`- ${rule.rule_text}`);
    }
  } else {
    // Fall back to hallucinations if available, otherwise show placeholder
    const hallucinations = graph.getTopHallucinations(10);
    if (hallucinations.length > 0) {
      for (const h of hallucinations) {
        lines.push(`- Wrong: \`${h.hallucinatedValue}\` → Correct: \`${h.correctValue}\``);
      }
    } else {
      lines.push('No failure patterns recorded yet. Use Kodegraf with Claude Code to begin learning.');
    }
  }
  lines.push('');

  // Section 2: Coding Conventions
  lines.push('## Coding Conventions');
  lines.push('');
  const conventions = detectConventions(graph);
  if (conventions.length === 0) {
    lines.push('No strong conventions detected yet.');
  } else {
    for (const c of conventions) {
      lines.push(`- ${formatConvention(c)}`);
    }
  }
  lines.push('');

  // Section 3: Architecture
  lines.push('## Architecture');
  lines.push('');
  const archMap = generateArchitectureMap(graph);
  if (archMap.trim().length === 0) {
    lines.push('No architecture data available. Run `kodegraf build` first.');
  } else {
    lines.push(archMap);
  }
  lines.push('');

  // Section 4: Deep Reference (vault pointer)
  lines.push('## Deep Reference');
  lines.push('When you need exact function signatures, type definitions, enum values, or module exports,');
  lines.push('read the relevant file in .kodegraf/vault/ before writing code:');
  lines.push('- .kodegraf/vault/modules/ — every source file\'s exports and imports');
  lines.push('- .kodegraf/vault/types/ — all interfaces and type definitions');
  lines.push('- .kodegraf/vault/enums/ — all enums with valid values');

  return lines.join('\n');
}

/**
 * Update (or create) CLAUDE.md with generated Kodegraf content.
 *
 * - If markers exist, replace content between them (preserve everything outside).
 * - If no markers exist, append markers + content at end.
 * - If no CLAUDE.md exists, create it with just the markers + content.
 */
export function updateClaudemd(projectRoot: string, generatedContent: string): void {
  const claudeMdPath = join(projectRoot, 'CLAUDE.md');
  const markerBlock = `${MARKER_START}\n${generatedContent}\n${MARKER_END}`;

  if (!existsSync(claudeMdPath)) {
    writeFileSync(claudeMdPath, markerBlock + '\n');
    return;
  }

  const existing = readFileSync(claudeMdPath, 'utf-8');
  const startIdx = existing.indexOf(MARKER_START);
  const endIdx = existing.indexOf(MARKER_END);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    // Replace content between markers
    const before = existing.slice(0, startIdx);
    const after = existing.slice(endIdx + MARKER_END.length);
    writeFileSync(claudeMdPath, before + markerBlock + after);
  } else {
    // Append at end
    const separator = existing.endsWith('\n') ? '\n' : '\n\n';
    writeFileSync(claudeMdPath, existing + separator + markerBlock + '\n');
  }
}
