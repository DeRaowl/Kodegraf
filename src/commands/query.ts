/**
 * Query command — parse natural language, classify intent, dispatch to graph operations.
 * This is a smart dispatcher: it classifies the input and calls existing graph methods.
 */

import { resolve } from 'node:path';
import { loadGraphForQuery, warnIfStale, resolveTarget, searchNodes } from '../query/engine.js';
import { classifyQuery } from '../query/classifier.js';
import { loadConfig } from '../core/config.js';
import { detectCircularDeps } from '../extract/boundaries.js';
import { Formatter, type FormatterOptions } from '../utils/formatter.js';
import type { Graph, NodeRow } from '../core/graph.js';

export interface QueryOptions extends FormatterOptions {
  // No additional options for now
}

/**
 * CLI action handler for `kodegraf query "<text>"`.
 */
export async function queryAction(text: string, opts: QueryOptions): Promise<void> {
  const projectRoot = resolve(process.cwd());
  const fmt = new Formatter(opts);

  try {
    const graph = loadGraphForQuery(projectRoot);

    try {
      warnIfStale(graph);

      const classification = classifyQuery(text);

      switch (classification.intent) {
        case 'dependents':
          await handleDependents(graph, classification.subject!, fmt, opts);
          break;
        case 'deps':
          await handleDeps(graph, classification.subject!, fmt, opts);
          break;
        case 'enum_values':
          await handleEnumValues(graph, classification.subject!, fmt, opts);
          break;
        case 'routes':
          await handleRoutes(graph, classification.subject!, fmt, opts);
          break;
        case 'recent':
          await handleRecent(graph, projectRoot, fmt, opts);
          break;
        case 'gaps':
          await handleGaps(graph, fmt, opts);
          break;
        case 'cycles':
          await handleCycles(graph, fmt, opts);
          break;
        case 'search':
        default:
          await handleSearch(graph, classification.subject ?? text, fmt, opts);
          break;
      }
    } finally {
      graph.close();
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    fmt.error(message);
    process.exitCode = 1;
  }
}

// ── Intent handlers ──────────────────────────────────────────────────

async function handleDependents(
  graph: Graph,
  subject: string,
  fmt: Formatter,
  opts: FormatterOptions,
): Promise<void> {
  const node = resolveTarget(graph, subject);
  const dependents = graph.getDependents(node.id);

  if (opts.json) {
    fmt.raw({
      intent: 'dependents',
      target: formatNodeSummary(node),
      results: dependents.map(formatNodeSummary),
      total: dependents.length,
    });
    return;
  }

  fmt.heading(`Dependents of ${node.name}`);

  if (dependents.length === 0) {
    fmt.warning('No dependents found.');
    return;
  }

  const headers = ['Name', 'Type', 'File'];
  const rows = dependents.map(d => [d.name, d.type, d.file_path]);
  fmt.table(headers, rows);

  if (!opts.quiet) {
    fmt.success(`\n${dependents.length} dependent${dependents.length !== 1 ? 's' : ''} found.`);
  }
}

async function handleDeps(
  graph: Graph,
  subject: string,
  fmt: Formatter,
  opts: FormatterOptions,
): Promise<void> {
  const node = resolveTarget(graph, subject);
  const deps = graph.getDependencies(node.id);

  if (opts.json) {
    fmt.raw({
      intent: 'deps',
      target: formatNodeSummary(node),
      results: deps.map(formatNodeSummary),
      total: deps.length,
    });
    return;
  }

  fmt.heading(`Dependencies of ${node.name}`);

  if (deps.length === 0) {
    fmt.warning('No dependencies found.');
    return;
  }

  const headers = ['Name', 'Type', 'File'];
  const rows = deps.map(d => [d.name, d.type, d.file_path]);
  fmt.table(headers, rows);

  if (!opts.quiet) {
    fmt.success(`\n${deps.length} dependenc${deps.length !== 1 ? 'ies' : 'y'} found.`);
  }
}

async function handleEnumValues(
  graph: Graph,
  subject: string,
  fmt: Formatter,
  opts: FormatterOptions,
): Promise<void> {
  // Find the enum node
  const node = resolveTarget(graph, subject);

  if (node.type !== 'enum') {
    // Might have resolved to a non-enum node; try searching for enums specifically
    const db = graph.getDatabase();
    const enumNode = db.prepare(
      "SELECT * FROM nodes WHERE type = 'enum' AND (name LIKE ? OR qualified_name LIKE ?)"
    ).get(`%${subject}%`, `%${subject}%`) as NodeRow | undefined;

    if (!enumNode) {
      fmt.warning(`"${subject}" does not appear to be an enum. Found ${node.type} "${node.name}" instead.`);
      return;
    }

    return emitEnumValues(enumNode, fmt, opts);
  }

  return emitEnumValues(node, fmt, opts);
}

function emitEnumValues(
  node: NodeRow,
  fmt: Formatter,
  opts: FormatterOptions,
): void {
  let members: string[] = [];

  try {
    const meta = JSON.parse(node.metadata || '{}');
    if (Array.isArray(meta.members)) {
      members = meta.members;
    }
  } catch {
    // metadata parsing failed
  }

  if (opts.json) {
    fmt.raw({
      intent: 'enum_values',
      enum_name: node.name,
      file: node.file_path,
      members,
      total: members.length,
    });
    return;
  }

  fmt.heading(`Enum values for ${node.name}`);

  if (members.length === 0) {
    fmt.warning(`No members found for enum "${node.name}".`);
    return;
  }

  fmt.list(members);

  if (!opts.quiet) {
    fmt.success(`\n${members.length} value${members.length !== 1 ? 's' : ''} in ${node.name}.`);
  }
}

async function handleRoutes(
  graph: Graph,
  subject: string,
  fmt: Formatter,
  opts: FormatterOptions,
): Promise<void> {
  const routeNodes = graph.getNodesByType('route');

  // Filter routes by fuzzy matching on the subject
  const subjectLower = subject.toLowerCase();
  const matching = routeNodes.filter(n =>
    n.name.toLowerCase().includes(subjectLower) ||
    n.qualified_name.toLowerCase().includes(subjectLower) ||
    n.file_path.toLowerCase().includes(subjectLower) ||
    (n.feature_cluster ?? '').toLowerCase().includes(subjectLower)
  );

  if (opts.json) {
    fmt.raw({
      intent: 'routes',
      query: subject,
      results: matching.map(n => {
        let meta: Record<string, unknown> = {};
        try { meta = JSON.parse(n.metadata || '{}'); } catch { /* skip */ }
        return {
          name: n.name,
          file: n.file_path,
          method: meta.method ?? null,
          path: meta.path ?? null,
        };
      }),
      total: matching.length,
    });
    return;
  }

  fmt.heading(`Routes matching "${subject}"`);

  if (matching.length === 0) {
    fmt.warning(`No routes found matching "${subject}".`);
    return;
  }

  const headers = ['Route', 'File', 'Method'];
  const rows = matching.map(n => {
    let meta: Record<string, unknown> = {};
    try { meta = JSON.parse(n.metadata || '{}'); } catch { /* skip */ }
    return [n.name, n.file_path, String(meta.method ?? '')];
  });

  fmt.table(headers, rows);

  if (!opts.quiet) {
    fmt.success(`\n${matching.length} route${matching.length !== 1 ? 's' : ''} found.`);
  }
}

async function handleRecent(
  graph: Graph,
  projectRoot: string,
  fmt: Formatter,
  opts: FormatterOptions,
): Promise<void> {
  const config = loadConfig(projectRoot);
  const modules = graph.getNodesByType('module');
  const windowDays = config.git.recent_window_days;

  const now = Date.now();
  const windowMs = windowDays * 24 * 60 * 60 * 1000;
  const cutoff = now - windowMs;

  const recent = modules.filter(mod => {
    if (!mod.last_modified) return false;
    const modTime = new Date(mod.last_modified).getTime();
    return modTime >= cutoff;
  });

  recent.sort((a, b) => {
    const timeA = new Date(a.last_modified).getTime();
    const timeB = new Date(b.last_modified).getTime();
    return timeB - timeA;
  });

  if (opts.json) {
    fmt.raw({
      intent: 'recent',
      window_days: windowDays,
      results: recent.map(mod => ({
        name: mod.name,
        file: mod.file_path,
        last_modified: mod.last_modified,
        change_count: mod.change_count,
      })),
      total: recent.length,
    });
    return;
  }

  fmt.heading(`Recently Modified (last ${windowDays} days)`);

  if (recent.length === 0) {
    fmt.warning(`No modules modified in the last ${windowDays} days.`);
    return;
  }

  const headers = ['File', 'Last Modified', 'Changes'];
  const rows = recent.map(mod => [
    mod.file_path,
    mod.last_modified,
    String(mod.change_count),
  ]);

  fmt.table(headers, rows);

  if (!opts.quiet) {
    fmt.success(`\n${recent.length} file${recent.length !== 1 ? 's' : ''} modified recently.`);
  }
}

async function handleGaps(
  graph: Graph,
  fmt: Formatter,
  opts: FormatterOptions,
): Promise<void> {
  const modules = graph.getNodesByType('module');

  const untested = modules.filter(mod => {
    const testEdgesAsSource = graph.getEdges({ sourceId: mod.id, type: 'tests' });
    const testEdgesAsTarget = graph.getEdges({ targetId: mod.id, type: 'tests' });
    return testEdgesAsSource.length === 0 && testEdgesAsTarget.length === 0;
  });

  untested.sort((a, b) => b.risk_score - a.risk_score);

  if (opts.json) {
    fmt.raw({
      intent: 'gaps',
      results: untested.map(mod => ({
        name: mod.name,
        file: mod.file_path,
        risk_score: mod.risk_score,
      })),
      total: untested.length,
      total_modules: modules.length,
    });
    return;
  }

  fmt.heading('Test Coverage Gaps');

  if (untested.length === 0) {
    fmt.success('All modules have test coverage!');
    return;
  }

  const headers = ['File', 'Risk Score'];
  const rows = untested.map(mod => [
    mod.file_path,
    mod.risk_score.toFixed(2),
  ]);

  fmt.table(headers, rows);

  if (!opts.quiet) {
    fmt.warning(
      `${untested.length} of ${modules.length} modules have no tests.`
    );
  }
}

async function handleCycles(
  graph: Graph,
  fmt: Formatter,
  opts: FormatterOptions,
): Promise<void> {
  const cycles = detectCircularDeps(graph);

  if (opts.json) {
    const resolvedCycles = cycles.map(cycle =>
      cycle.map(nodeId => {
        const node = graph.getNode(nodeId);
        return node ? { name: node.name, file: node.file_path, id: nodeId } : { name: nodeId, file: '', id: nodeId };
      })
    );
    fmt.raw({ intent: 'cycles', cycles: resolvedCycles, total: cycles.length });
    return;
  }

  fmt.heading('Circular Dependencies');

  if (cycles.length === 0) {
    fmt.success('No circular dependencies found.');
    return;
  }

  for (let i = 0; i < cycles.length; i++) {
    const cycle = cycles[i];
    const names = cycle.map(nodeId => {
      const node = graph.getNode(nodeId);
      return node ? node.name : nodeId;
    });
    names.push(names[0]);
    fmt.list([`Cycle ${i + 1}: ${names.join(' -> ')}`]);
  }

  if (!opts.quiet) {
    fmt.warning(`${cycles.length} circular dependenc${cycles.length !== 1 ? 'ies' : 'y'} found.`);
  }
}

async function handleSearch(
  graph: Graph,
  query: string,
  fmt: Formatter,
  opts: FormatterOptions,
): Promise<void> {
  const results = searchNodes(graph, query);

  if (opts.json) {
    fmt.raw({
      intent: 'search',
      query,
      results: results.map(formatNodeSummary),
      total: results.length,
    });
    return;
  }

  fmt.heading(`Search results for "${query}"`);

  if (results.length === 0) {
    fmt.warning(`No results found for "${query}".`);
    return;
  }

  const headers = ['Name', 'Type', 'File', 'Visibility'];
  const rows = results.map(node => [
    node.name,
    node.type,
    node.file_path,
    node.visibility ?? 'internal',
  ]);

  fmt.table(headers, rows);

  if (!opts.quiet) {
    fmt.success(`\n${results.length} result${results.length !== 1 ? 's' : ''} found.`);
  }
}

// ── Helpers ──────────────────────────────────────────────────────────

function formatNodeSummary(node: NodeRow) {
  return {
    name: node.name,
    type: node.type,
    file: node.file_path,
    qualified_name: node.qualified_name,
  };
}
