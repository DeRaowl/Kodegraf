/**
 * Kodegraf MCP Server — exposes the knowledge graph to AI assistants via
 * the Model Context Protocol over stdio transport.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod/v3';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { Graph, type NodeRow } from './core/graph.js';
import { searchNodes, resolveTarget } from './query/engine.js';
import { fuzzyMatch } from './utils/fuzzy.js';
import { runChecks } from './check/checker.js';
import { loadConfig } from './core/config.js';
import { SignalStore } from './signals/store.js';
import { detectPatterns, getQualityTrend, getImprovementDelta } from './signals/analyzer.js';

// ── Helpers ──────────────────────────────────────────────────────────

function getGraphPath(): string {
  return join(process.cwd(), '.kodegraf', 'graph.db');
}

function openGraph(): Graph {
  const dbPath = getGraphPath();
  if (!existsSync(dbPath)) {
    throw new Error(
      'No knowledge graph found. Run `kodegraf build` first to index your codebase.',
    );
  }
  return new Graph(dbPath);
}

function textResult(data: unknown): { content: { type: 'text'; text: string }[] } {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  };
}

function errorResult(message: string): { content: { type: 'text'; text: string }[] } {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify({ error: message }, null, 2) }],
  };
}

/** Slim down a NodeRow for output — parse metadata JSON and drop internal fields. */
function formatNode(node: NodeRow): Record<string, unknown> {
  let metadata: Record<string, unknown> = {};
  try {
    metadata = JSON.parse(node.metadata);
  } catch {
    // leave empty
  }
  return {
    name: node.name,
    qualified_name: node.qualified_name,
    type: node.type,
    file_path: node.file_path,
    start_line: node.start_line,
    end_line: node.end_line,
    visibility: node.visibility,
    language: node.language,
    layer: node.layer,
    ...metadata,
  };
}

// ── Server setup ─────────────────────────────────────────────────────

const server = new McpServer({
  name: 'kodegraf',
  version: '0.1.0',
  description: 'Kodegraf — the knowledge graph for this codebase. Knows every function, type, enum, class, constant, import, and export. Use these tools as PRIMARY source for codebase understanding: kodegraf_find (lookup symbols), kodegraf_enum_values (get valid enum values), kodegraf_exports (list module exports), kodegraf_deps/kodegraf_dependents (dependency analysis), kodegraf_check (validate code), kodegraf_search (search codebase).',
});

// ── Tool: kodegraf_find ──────────────────────────────────────────────

server.tool(
  'kodegraf_find',
  'Find functions, types, enums, classes, or any symbol in the codebase by name. Use this before writing code that references internal APIs.',
  { query: z.string().describe('Symbol name or partial name to search for') },
  async ({ query }) => {
    try {
      const graph = openGraph();
      try {
        const results = searchNodes(graph, query);
        return textResult(results.map(formatNode));
      } finally {
        graph.close();
      }
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : String(err));
    }
  },
);

// ── Tool: kodegraf_enum_values ───────────────────────────────────────

server.tool(
  'kodegraf_enum_values',
  'Get the valid values of an enum. Use this before using enum values in code to avoid hallucinating invalid values.',
  { enum_name: z.string().describe('Exact or partial name of the enum') },
  async ({ enum_name }) => {
    try {
      const graph = openGraph();
      try {
        // Try exact match first, then search
        const allEnums = graph.getNodesByType('enum');
        let enumNode = allEnums.find(
          (n) => n.name.toLowerCase() === enum_name.toLowerCase(),
        );

        if (!enumNode) {
          // Fuzzy search among enums
          const candidates = allEnums.map((n) => n.name);
          const fuzzyResults = fuzzyMatch(enum_name, candidates);
          if (fuzzyResults.length > 0) {
            enumNode = allEnums.find((n) => n.name === fuzzyResults[0].match);
          }
        }

        if (!enumNode) {
          const suggestions = allEnums
            .map((n) => n.name)
            .slice(0, 5)
            .join(', ');
          return errorResult(
            `Enum "${enum_name}" not found. Available enums: ${suggestions || 'none'}`,
          );
        }

        let metadata: Record<string, unknown> = {};
        try {
          metadata = JSON.parse(enumNode.metadata);
        } catch {
          // leave empty
        }

        const members = metadata.members ?? metadata.values ?? [];
        return textResult({
          name: enumNode.name,
          qualified_name: enumNode.qualified_name,
          file_path: enumNode.file_path,
          values: members,
        });
      } finally {
        graph.close();
      }
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : String(err));
    }
  },
);

// ── Tool: kodegraf_exports ───────────────────────────────────────────

server.tool(
  'kodegraf_exports',
  'List all exports from a module/file. Use this before importing from a file to know exactly what it exports.',
  { file_path: z.string().describe('Relative file path (e.g. "src/auth.ts")') },
  async ({ file_path }) => {
    try {
      const graph = openGraph();
      try {
        const nodes = graph.getNodesByFile(file_path);
        const exports = nodes.filter((n) => n.visibility === 'export');

        if (exports.length === 0) {
          return textResult({
            file_path,
            exports: [],
            note: nodes.length === 0
              ? `No symbols found in "${file_path}". Check the path is relative to project root.`
              : `File has ${nodes.length} symbol(s) but none are exported.`,
          });
        }

        return textResult({
          file_path,
          exports: exports.map(formatNode),
        });
      } finally {
        graph.close();
      }
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : String(err));
    }
  },
);

// ── Tool: kodegraf_deps ──────────────────────────────────────────────

server.tool(
  'kodegraf_deps',
  'Show what a file depends on (its imports). Use this to understand a module\'s dependencies.',
  { target: z.string().describe('File path or symbol name') },
  async ({ target }) => {
    try {
      const graph = openGraph();
      try {
        const node = resolveTarget(graph, target);
        const deps = graph.getDependencies(node.id);
        return textResult({
          target: formatNode(node),
          dependencies: deps.map(formatNode),
        });
      } finally {
        graph.close();
      }
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : String(err));
    }
  },
);

// ── Tool: kodegraf_dependents ────────────────────────────────────────

server.tool(
  'kodegraf_dependents',
  'Show what depends on a file (what imports it). Use this to understand the impact of changes.',
  { target: z.string().describe('File path or symbol name') },
  async ({ target }) => {
    try {
      const graph = openGraph();
      try {
        const node = resolveTarget(graph, target);
        const dependents = graph.getDependents(node.id);
        return textResult({
          target: formatNode(node),
          dependents: dependents.map(formatNode),
        });
      } finally {
        graph.close();
      }
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : String(err));
    }
  },
);

// ── Tool: kodegraf_check ─────────────────────────────────────────────

server.tool(
  'kodegraf_check',
  'Validate a file against the knowledge graph. Catches wrong imports, non-existent functions, invalid enum values. Run this after writing code to verify correctness.',
  { file_path: z.string().describe('Relative file path to check (e.g. "src/auth.ts")') },
  async ({ file_path }) => {
    try {
      const graph = openGraph();
      try {
        const projectRoot = process.cwd();
        const config = loadConfig(projectRoot);
        const results = await runChecks(graph, config, {
          files: [file_path],
          projectRoot,
        });

        const failed = results.filter((r) => r.status === 'fail');
        const passed = results.filter((r) => r.status === 'pass');

        return textResult({
          file_path,
          summary: {
            total: results.length,
            passed: passed.length,
            failed: failed.length,
          },
          results: results.map((r) => ({
            check: r.checkId,
            severity: r.severity,
            status: r.status,
            line: r.line,
            message: r.message,
            suggestion: r.suggestion,
          })),
        });
      } finally {
        graph.close();
      }
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : String(err));
    }
  },
);

// ── Tool: kodegraf_search ────────────────────────────────────────────

server.tool(
  'kodegraf_search',
  'Search the codebase knowledge graph for anything related to a topic. Returns matching functions, types, enums, modules.',
  { query: z.string().describe('Search query — topic, keyword, or partial name') },
  async ({ query }) => {
    try {
      const graph = openGraph();
      try {
        const results = graph.search(query);
        return textResult(results.map(formatNode));
      } finally {
        graph.close();
      }
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : String(err));
    }
  },
);

// ── Tool: kodegraf_insights ─────────────────────────────────────────

server.tool(
  'kodegraf_insights',
  'Get quality insights: session scorecards, failure patterns, active rules, and improvement trends',
  {},
  async () => {
    try {
      const graph = openGraph();
      try {
        const signalStore = new SignalStore(graph.getDatabase());
        const patterns = detectPatterns(signalStore);
        const trend = getQualityTrend(signalStore);
        const delta = getImprovementDelta(signalStore);
        const rules = signalStore.getActiveRules();
        const counts = signalStore.getSignalCounts();

        return textResult({
          failurePatterns: patterns,
          qualityTrend: trend,
          improvementDelta: delta,
          activeRules: rules,
          signalCounts: counts,
        });
      } finally {
        graph.close();
      }
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : String(err));
    }
  },
);

// ── Start ────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('Fatal error starting kodegraf MCP server:', err);
  process.exit(1);
});
