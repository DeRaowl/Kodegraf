/**
 * Claude Memory Integration — writes Kodegraf intelligence directly
 * to Claude Code's memory system (~/.claude/projects/{encoded}/memory/).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import type { Graph } from '../core/graph.js';
import { generateArchitectureMap } from './architecture.js';
import { detectConventions, formatConvention } from './conventions.js';

// ── Path encoding ─────────────────────────────────────────────────────

/**
 * Encode a project root path to the Claude memory directory format.
 * Replaces all `/` with `-`, then strips the leading `-`.
 */
export function encodeProjectPath(projectRoot: string): string {
  const absolute = resolve(projectRoot);
  return absolute.replace(/\//g, '-').replace(/^-/, '');
}

/**
 * Get the Claude memory directory path for a project.
 * Accepts an optional homeDir override for testing.
 */
export function getMemoryDir(projectRoot: string, homeDir?: string): string {
  const encoded = encodeProjectPath(projectRoot);
  const home = homeDir ?? homedir();
  return join(home, '.claude', 'projects', `-${encoded}`, 'memory');
}

// ── Memory file writers ───────────────────────────────────────────────

const ARCHITECTURE_FILE = 'kodegraf_architecture.md';
const CONVENTIONS_FILE = 'kodegraf_conventions.md';
const MEMORY_INDEX_FILE = 'MEMORY.md';

const KODEGRAF_ARCH_ENTRY = `- [Codebase architecture](kodegraf_architecture.md) — Auto-generated architecture map from Kodegraf`;
const KODEGRAF_CONV_ENTRY = `- [Coding conventions](kodegraf_conventions.md) — Auto-detected coding conventions from Kodegraf`;

/**
 * Write Kodegraf intelligence to Claude Code's memory system.
 *
 * Creates/updates:
 * - kodegraf_architecture.md — architecture map with frontmatter
 * - kodegraf_conventions.md — coding conventions with frontmatter
 * - MEMORY.md — index file with Kodegraf entries (preserves user entries)
 *
 * Accepts an optional homeDir override for testing.
 */
export function writeToClaudeMemory(projectRoot: string, graph: Graph, homeDir?: string): void {
  const memoryDir = getMemoryDir(projectRoot, homeDir);
  mkdirSync(memoryDir, { recursive: true });

  // 1. Write architecture file
  const archContent = generateArchitectureMap(graph);
  const archFile = join(memoryDir, ARCHITECTURE_FILE);
  writeFileSync(archFile, [
    '---',
    'name: Codebase architecture (Kodegraf)',
    'description: Auto-generated architecture map — features, hubs, dependencies. Updated on kodegraf build.',
    'type: project',
    '---',
    '',
    archContent,
    '',
  ].join('\n'));

  // 2. Write conventions file
  const conventions = detectConventions(graph);
  let convContent: string;
  if (conventions.length === 0) {
    convContent = 'No strong conventions detected yet.';
  } else {
    convContent = conventions.map((c) => `- ${formatConvention(c)}`).join('\n');
  }
  const convFile = join(memoryDir, CONVENTIONS_FILE);
  writeFileSync(convFile, [
    '---',
    'name: Coding conventions (Kodegraf)',
    'description: Auto-detected coding conventions from codebase analysis. Updated on kodegraf build.',
    'type: feedback',
    '---',
    '',
    convContent,
    '',
  ].join('\n'));

  // 3. Update MEMORY.md — preserve user entries, add/update Kodegraf entries
  const memoryIndexPath = join(memoryDir, MEMORY_INDEX_FILE);
  updateMemoryIndex(memoryIndexPath);
}

/**
 * Update the MEMORY.md index file, adding Kodegraf entries without
 * removing any existing user entries.
 */
function updateMemoryIndex(memoryIndexPath: string): void {
  let existing = '';
  if (existsSync(memoryIndexPath)) {
    existing = readFileSync(memoryIndexPath, 'utf-8');
  }

  // Check if entries already exist
  const hasArch = existing.includes('kodegraf_architecture.md');
  const hasConv = existing.includes('kodegraf_conventions.md');

  if (hasArch && hasConv) {
    // Both entries already present — nothing to do
    return;
  }

  const linesToAdd: string[] = [];
  if (!hasArch) linesToAdd.push(KODEGRAF_ARCH_ENTRY);
  if (!hasConv) linesToAdd.push(KODEGRAF_CONV_ENTRY);

  if (existing.length === 0) {
    writeFileSync(memoryIndexPath, linesToAdd.join('\n') + '\n');
  } else {
    const separator = existing.endsWith('\n') ? '' : '\n';
    writeFileSync(memoryIndexPath, existing + separator + linesToAdd.join('\n') + '\n');
  }
}
