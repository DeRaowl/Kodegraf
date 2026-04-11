/**
 * Data-driven rule engine — generates rules earned by measured failure patterns,
 * syncs them to avoid duplicates, and auto-expires stale rules.
 *
 * Part of Kodegraf's self-improving loop (Unit 8).
 */

import type { SignalStore, RuleRow } from './store.js';
import { detectPatterns, type FailurePattern } from './analyzer.js';
import type { Graph } from '../core/graph.js';
import { generateRules as generateClaudemdRules, updateClaudemd } from '../intelligence/rules-generator.js';

// ── Public types ────────────────────────────────────────────────────

export interface RuleGeneration {
  created: number;
  deactivated: number;
  expired: number;
  activeCount: number;
}

// ── Constants ───────────────────────────────────────────────────────

const MAX_ACTIVE_RULES = 15;
const DEFAULT_EXPIRY_DAYS = 30;
const RULE_TTL_DAYS = 60;

// ── Rule text generation ────────────────────────────────────────────

function generateRuleText(pattern: FailurePattern): string {
  const { category, count, exampleMessage, affectedFiles } = pattern;

  // Build a context string from affected files
  const context = affectedFiles.length > 0
    ? summarizeFiles(affectedFiles)
    : category;

  // Build actionable guidance based on the category/check_type
  const guidance = deriveGuidance(category, exampleMessage);

  return `When working with ${context}: ${guidance}. (Seen ${count} times)`;
}

function summarizeFiles(files: string[]): string {
  if (files.length === 1) return files[0];

  // Find common directory prefix
  const parts = files[0].split('/');
  let commonDepth = 0;
  for (let i = 0; i < parts.length - 1; i++) {
    if (files.every(f => f.split('/')[i] === parts[i])) {
      commonDepth = i + 1;
    } else {
      break;
    }
  }

  if (commonDepth > 0) {
    const prefix = parts.slice(0, commonDepth).join('/') + '/';
    return `${prefix} (${files.length} files)`;
  }

  return `${files.length} files across the project`;
}

function deriveGuidance(category: string, exampleMessage: string): string {
  // Map common check_type categories to actionable guidance templates
  const lower = category.toLowerCase();

  if (lower.includes('import') || lower.includes('module')) {
    return `always verify import paths with the graph — hallucinated imports are common here`;
  }
  if (lower.includes('enum')) {
    return `check valid enum values before using them — guessed values are often wrong`;
  }
  if (lower.includes('type') || lower.includes('interface')) {
    return `verify type signatures before use — type mismatches are frequent`;
  }
  if (lower.includes('function') || lower.includes('call')) {
    return `verify function signatures and parameter types — incorrect calls are common`;
  }
  if (lower.includes('export')) {
    return `check what the module actually exports — assumed exports are often wrong`;
  }

  // Fallback: use the example message if available, otherwise generic
  if (exampleMessage) {
    // Truncate long messages
    const msg = exampleMessage.length > 80
      ? exampleMessage.slice(0, 77) + '...'
      : exampleMessage;
    return `${msg} — verify before proceeding`;
  }

  return `double-check assumptions — this area has frequent errors`;
}

// ── Core functions ──────────────────────────────────────────────────

/**
 * Generate rules from detected failure patterns.
 * Creates new rules in the store for patterns that don't already have one.
 */
export function generateRulesFromPatterns(signalStore: SignalStore): RuleGeneration {
  const patterns = detectPatterns(signalStore, { limit: MAX_ACTIVE_RULES });
  const existingRules = signalStore.getActiveRules();

  const existingCategories = new Set(existingRules.map(r => r.category));
  const now = new Date();
  const expiresAt = new Date(now.getTime() + RULE_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();

  let created = 0;

  for (const pattern of patterns) {
    if (existingCategories.has(pattern.category)) continue;

    const ruleText = generateRuleText(pattern);
    signalStore.createRule({
      category: pattern.category,
      rule_text: ruleText,
      source_pattern: JSON.stringify({
        count: pattern.count,
        impactScore: pattern.impactScore,
        affectedFiles: pattern.affectedFiles,
      }),
      created_at: now.toISOString(),
      expires_at: expiresAt,
    });
    created++;
  }

  const activeCount = signalStore.getActiveRules().length;

  return {
    created,
    deactivated: 0,
    expired: 0,
    activeCount,
  };
}

/**
 * Sync rules with current failure patterns.
 * Creates new rules for new patterns, deactivates rules for disappeared patterns.
 * Caps at MAX_ACTIVE_RULES total.
 */
export function syncRules(signalStore: SignalStore): RuleGeneration {
  const patterns = detectPatterns(signalStore, { limit: MAX_ACTIVE_RULES });
  const existingRules = signalStore.getActiveRules();

  const patternCategories = new Set(patterns.map(p => p.category));
  const existingCategories = new Set(existingRules.map(r => r.category));

  const now = new Date();
  const expiresAt = new Date(now.getTime() + RULE_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();

  // Deactivate rules whose category no longer appears in top failures
  let deactivated = 0;
  for (const rule of existingRules) {
    if (!patternCategories.has(rule.category)) {
      deactivateRule(signalStore, rule.id);
      deactivated++;
    }
  }

  // Create rules for new patterns (not already covered)
  let created = 0;
  const currentActiveCount = existingRules.length - deactivated;

  for (const pattern of patterns) {
    if (existingCategories.has(pattern.category)) continue;
    if (currentActiveCount + created >= MAX_ACTIVE_RULES) break;

    const ruleText = generateRuleText(pattern);
    signalStore.createRule({
      category: pattern.category,
      rule_text: ruleText,
      source_pattern: JSON.stringify({
        count: pattern.count,
        impactScore: pattern.impactScore,
        affectedFiles: pattern.affectedFiles,
      }),
      created_at: now.toISOString(),
      expires_at: expiresAt,
    });
    created++;
  }

  const activeCount = signalStore.getActiveRules().length;

  return {
    created,
    deactivated,
    expired: 0,
    activeCount,
  };
}

/**
 * Expire rules that haven't been hit in the given number of days.
 */
export function expireStaleRules(signalStore: SignalStore, days: number = DEFAULT_EXPIRY_DAYS): number {
  return signalStore.expireStaleRules(days);
}

/**
 * Record a hit on rules matching the given category.
 */
export function recordRuleHit(signalStore: SignalStore, category: string): void {
  signalStore.recordRuleHit(category);
}

/**
 * Top-level orchestrator: expire stale rules, sync with current patterns,
 * and regenerate CLAUDE.md content.
 */
export function refreshRules(
  projectRoot: string,
  graph: Graph,
  signalStore: SignalStore,
): RuleGeneration {
  const expired = expireStaleRules(signalStore);
  const syncResult = syncRules(signalStore);

  // Regenerate CLAUDE.md with updated rules
  const content = generateClaudemdRules(projectRoot, graph, signalStore);
  updateClaudemd(projectRoot, content);

  return {
    ...syncResult,
    expired,
  };
}

// ── Internal helpers ────────────────────────────────────────────────

function deactivateRule(signalStore: SignalStore, ruleId: number): void {
  // Use the underlying database to deactivate by ID
  const db = (signalStore as any).db;
  db.prepare('UPDATE rules SET active = 0 WHERE id = ?').run(ruleId);
}
