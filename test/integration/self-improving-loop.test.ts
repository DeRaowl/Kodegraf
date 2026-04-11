import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Graph } from '../../src/core/graph.js';
import { SignalStore } from '../../src/signals/store.js';
import { refreshRules } from '../../src/signals/rule-engine.js';
import { generateRules, updateClaudemd } from '../../src/intelligence/rules-generator.js';
import type { ExtractedNode } from '../../src/extract/types.js';

function makeModule(filePath: string): ExtractedNode {
  return {
    type: 'module',
    name: filePath,
    qualifiedName: filePath,
    filePath,
    language: 'typescript',
    visibility: 'export',
    metadata: {},
  };
}

function makeFunction(name: string, filePath: string): ExtractedNode {
  return {
    type: 'function',
    name,
    qualifiedName: `${filePath}::${name}`,
    filePath,
    language: 'typescript',
    visibility: 'export',
    metadata: { params: [], async: false },
  };
}

describe('self-improving loop integration', () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kodegraf-loop-int-'));
    const kodegrafDir = path.join(tmpDir, '.kodegraf');
    fs.mkdirSync(kodegrafDir, { recursive: true });
    dbPath = path.join(kodegrafDir, 'graph.db');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('full build cycle generates rules from signal data', () => {
    const graph = new Graph(dbPath);

    // Seed graph with minimal nodes
    graph.addNodes([
      makeModule('src/app.ts'),
      makeFunction('main', 'src/app.ts'),
    ]);

    const signalStore = new SignalStore(graph.getDatabase());

    // Create a session
    signalStore.createSession({
      id: 'test-session-1',
      project_path: tmpDir,
      started_at: new Date().toISOString(),
      ended_at: null,
      model: 'claude-3-opus',
      pr_number: null,
      ci_passed: null,
      quality_score: null,
    });

    // Insert check signals to create a failure pattern
    for (let i = 0; i < 5; i++) {
      signalStore.addCheckSignal({
        session_id: 'test-session-1',
        file_path: 'src/app.ts',
        check_type: 'import-not-found',
        severity: 'error',
        message: `Import "./missing-${i}" does not exist`,
        suggestion: 'Check the import path',
        detected_at: new Date().toISOString(),
      });
    }

    // Run refreshRules (the signal-aware pipeline)
    const result = refreshRules(tmpDir, graph, signalStore);

    // Verify rules were generated from the failure pattern
    expect(result.created).toBeGreaterThan(0);
    expect(result.activeCount).toBeGreaterThan(0);

    // Verify active rules exist in the store
    const activeRules = signalStore.getActiveRules();
    expect(activeRules.length).toBeGreaterThan(0);
    expect(activeRules[0].category).toBe('import-not-found');

    // Verify CLAUDE.md was generated with data-driven content
    const claudeMdPath = path.join(tmpDir, 'CLAUDE.md');
    expect(fs.existsSync(claudeMdPath)).toBe(true);

    const content = fs.readFileSync(claudeMdPath, 'utf-8');
    expect(content).toContain('Learned Rules');
    expect(content).toContain('import');

    graph.close();
  });

  it('signal collection failure does not break rules generation fallback', () => {
    const graph = new Graph(dbPath);

    // Seed graph with minimal nodes
    graph.addNodes([
      makeModule('src/app.ts'),
      makeFunction('main', 'src/app.ts'),
    ]);

    // Basic generateRules (no signal store) should still work
    const rulesContent = generateRules(tmpDir, graph);
    expect(rulesContent).toContain('Learned Rules');

    updateClaudemd(tmpDir, rulesContent);
    const claudeMdPath = path.join(tmpDir, 'CLAUDE.md');
    expect(fs.existsSync(claudeMdPath)).toBe(true);

    graph.close();
  });

  it('pruneOldSignals removes stale data without breaking store', () => {
    const graph = new Graph(dbPath);
    const signalStore = new SignalStore(graph.getDatabase());

    // Create an old session
    const oldDate = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000).toISOString();
    signalStore.createSession({
      id: 'old-session',
      project_path: tmpDir,
      started_at: oldDate,
      ended_at: null,
      model: null,
      pr_number: null,
      ci_passed: null,
      quality_score: null,
    });

    signalStore.addCheckSignal({
      session_id: 'old-session',
      file_path: 'src/old.ts',
      check_type: 'stale-check',
      severity: 'warning',
      message: 'Old signal',
      suggestion: null,
      detected_at: oldDate,
    });

    // Create a recent session
    signalStore.createSession({
      id: 'recent-session',
      project_path: tmpDir,
      started_at: new Date().toISOString(),
      ended_at: null,
      model: null,
      pr_number: null,
      ci_passed: null,
      quality_score: null,
    });

    signalStore.addCheckSignal({
      session_id: 'recent-session',
      file_path: 'src/new.ts',
      check_type: 'fresh-check',
      severity: 'error',
      message: 'Recent signal',
      suggestion: null,
      detected_at: new Date().toISOString(),
    });

    // Prune old signals (90 days)
    const pruned = signalStore.pruneOldSignals(90);
    expect(pruned.sessions).toBe(1);
    expect(pruned.checkSignals).toBe(1);

    // Recent data still exists
    const remaining = signalStore.getCheckSignals({});
    expect(remaining.length).toBe(1);
    expect(remaining[0].check_type).toBe('fresh-check');

    const counts = signalStore.getSignalCounts();
    expect(counts.sessions).toBe(1);
    expect(counts.checkSignals).toBe(1);

    graph.close();
  });

  it('recordRuleHit updates hit count on matching rules', () => {
    const graph = new Graph(dbPath);
    const signalStore = new SignalStore(graph.getDatabase());

    // Create a rule
    signalStore.createRule({
      category: 'import-not-found',
      rule_text: 'Always verify import paths',
      source_pattern: null,
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    });

    // Record a hit
    const updated = signalStore.recordRuleHit('import-not-found');
    expect(updated).toBe(1);

    // Verify hit count
    const rules = signalStore.getActiveRules();
    expect(rules.length).toBe(1);
    expect(rules[0].hit_count).toBe(1);
    expect(rules[0].last_hit_at).not.toBeNull();

    graph.close();
  });
});
