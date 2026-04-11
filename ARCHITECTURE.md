# Architecture

## Overview

Kodegraf is a Rust workspace with 4 crates that build into 2 binaries:

```
kodegraf (CLI)         kodegraf-mcp (MCP server)
    │                       │
    ├── kodegraf-core ──────┤
    │                       │
    └── kodegraf-checks ────┘
```

## Crates

### kodegraf-core

The core library. Contains:

- **graph.rs** — SQLite-backed graph store with WAL mode, FTS5 full-text search (porter stemmer), BFS impact analysis via recursive CTE
- **parser/** — Tree-sitter multi-language AST parser. Extracts functions, classes, types, enums, imports, exports, calls, inheritance
- **build.rs** — Full and incremental build pipeline. Uses `git ls-files` for fast file discovery, batched transactions
- **walker.rs** — File discovery via `git ls-files` (primary) or `ignore` crate (fallback)
- **config.rs** — TOML configuration with auto-detection of languages from file extensions
- **schema.rs** — SQLite schema migrations (v1-v3) via `rusqlite_migration`
- **signals/** — Self-improving loop: signal collection, pattern detection, rule generation
- **platforms.rs** — Multi-platform MCP config generation, CLAUDE.md injection, hooks, skills
- **resolver.rs** — Import path resolution (filesystem probing, relative paths, index files)
- **models.rs** — Core data structures (NodeKind, EdgeKind, GraphNode, GraphEdge, GraphStats)

### kodegraf-cli

CLI binary with subcommands: init, build, update, find, deps, dependents, impact, check, install, eval, status, insights, session-greeting, serve, generate-rules, hook.

### kodegraf-mcp

MCP server binary using `rmcp` (official Rust MCP SDK). Registers 10 tools via `#[tool]` macros. Runs over stdio transport. Auto-builds graph on first use if empty.

### kodegraf-checks

DiffGuard validation engine. 12 check types: import-exists, fn-exists, fn-signature, enum-value, type-field, export-exists, column-exists, model-field, boundary, deprecated, route-exists, test-exists. Each check implements the `Check` trait. Fuzzy matching for "Did you mean X?" suggestions.

## Data Flow

```
1. kodegraf build
   → walker: git ls-files → list of parseable files
   → parser: tree-sitter AST → extract nodes + edges
   → graph: SQLite INSERT (batched per 200 files)
   → resolver: resolve import paths to actual files
   → FTS5: auto-populated via triggers

2. kodegraf find "query"
   → graph.search_nodes():
     Tier 1: FTS5 MATCH with porter stemmer
     Tier 2: LIKE pattern matching
     Tier 3: camelCase-aware split

3. Claude Code session
   → SessionStart hook: kodegraf session-greeting (auto-build if empty)
   → Claude calls MCP tool: kodegraf-mcp handles via rmcp
   → PostToolUse hook: kodegraf update --fast (re-parse dirty files)

4. DiffGuard (kodegraf check)
   → Read file source
   → Extract symbols used (imports, function calls, enum values)
   → Validate each against the graph
   → Return errors with "Did you mean?" suggestions
```

## Database Schema

```sql
-- v1: Core graph
nodes (id, kind, name, qualified_name, file_path, line_start, line_end,
       language, parent_name, params, return_type, is_test, file_hash,
       signature, extra, updated_at)

edges (id, kind, source_qualified, target_qualified, file_path, line, extra)

metadata (key, value)

nodes_fts (name, qualified_name, file_path, signature)  -- FTS5, porter stemmer

-- v2: Self-improving loop
signals (id, timestamp, session_id, file_path, check_type, severity,
         wrote_value, actual_value, self_corrected, extra)

rules (id, check_type, region, symbol, rule_text, occurrence_count,
       sessions_count, last_hit, created_at, active)
```

## Key Design Decisions

1. **Single binary, static linking**: All tree-sitter grammars compiled in. No runtime dependencies.
2. **SQLite WAL mode**: Concurrent reads + single writer. No connection pool needed.
3. **FTS5 with porter stemmer**: "regions" matches "region", natural language search works.
4. **git ls-files for discovery**: O(n) on tracked files only. Skips node_modules/dist instantly.
5. **Batched transactions**: Commit every 200 files during build. Keeps transactions short.
6. **Edge resolution threshold**: Skip for >500K edges. Graph is still usable for find/search.
7. **rmcp for MCP**: Official Rust SDK. Proper protocol implementation, no hand-rolled JSON-RPC.
8. **Auto-build everywhere**: install auto-builds, session-greeting auto-builds, MCP server auto-builds.
