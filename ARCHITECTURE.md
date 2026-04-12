# Architecture

Kodegraf is a Rust workspace that produces two binaries: `kodegraf` (CLI) and `kodegraf-mcp` (MCP server). Both read from a shared SQLite database at `.kodegraf/graph.db`.

## Crates

**kodegraf-core** — The engine. Parses source code with tree-sitter (11 languages), stores structural data in SQLite (nodes, edges, FTS5 index), detects execution flows, and manages the self-improving signal loop. Everything else depends on this.

**kodegraf-checks** — DiffGuard. Takes a source file and validates it against the graph: do the imports resolve? Do the function calls match real signatures? Are the enum values valid? Twelve check types with fuzzy "Did you mean?" suggestions.

**kodegraf-cli** — The command-line interface. Subcommands for building the graph, querying it, validating files, running benchmarks, and configuring AI tool integration.

**kodegraf-mcp** — The MCP server. Wraps kodegraf-core in 17 tools that AI assistants call over stdio. Built with rmcp (the official Rust MCP SDK). Handles protocol negotiation, tool dispatch, and schema generation.

## Data Model

The graph has two core tables:

**nodes** — One row per code entity: functions, classes, types, enums, constants, files, tests. Each node has a qualified name (`file.js::functionName`), file path, line range, language, and optional signature.

**edges** — Relationships between nodes: calls, imports, inherits, implements, contains, tested-by, depends-on. Source and target are qualified names.

Both tables are indexed. FTS5 provides full-text search with porter stemming across node names, paths, and signatures. A separate flows table stores detected execution paths with criticality scores.

## Build Pipeline

1. **Walk** — `git ls-files` lists tracked files (fast, skips node_modules). Fallback: `ignore` crate with directory-level filtering.
2. **Parse** — Each file is parsed with tree-sitter into an AST, then structural nodes and edges are extracted. Parallel parsing available via `KODEGRAF_WORKERS=N`.
3. **Store** — Nodes and edges are inserted into SQLite with prepared statements and batched transactions (commit every 200 files).
4. **Index** — FTS5 table rebuilt in a single batch (2 seconds for 390K nodes).
5. **Resolve** — Import edges are resolved from raw strings to actual file paths using filesystem probing and graph lookup.
6. **Flows** — Entry points detected, call chains traced via BFS, criticality scored.

## MCP Integration

`kodegraf install` writes five things:

- `.mcp.json` — tells the AI tool to start `kodegraf-mcp` over stdio
- `CLAUDE.md` (prepended) — tells the AI to prefer Kodegraf tools over Grep
- `.claude/settings.json` — hooks: auto-update graph on file edits, show graph stats on session start
- `.claude/skills/` — four workflow templates
- `.kodegraf/` — config, graph database

The MCP server opens the graph database on startup. Each tool call locks the database, runs a query, and returns text. The `list_tools` response has `$schema` and `title` stripped from input schemas for Claude Code compatibility.

## Key Decisions

- **SQLite over Postgres** — local-first, zero config, single-file database, WAL mode for concurrent reads
- **tree-sitter over LSP** — works on any file without a running language server, supports 11 languages in one binary
- **rmcp over hand-rolled JSON-RPC** — official SDK handles MCP protocol correctly, macro-driven tool registration
- **Serial parsing by default** — tree-sitter's C code can abort in threads on some files; serial is safe, parallel is opt-in
- **FTS5 with porter stemmer** — "regions" matches "region", natural language queries work
- **prepare_cached** — avoids re-preparing SQL on each of millions of inserts during build
