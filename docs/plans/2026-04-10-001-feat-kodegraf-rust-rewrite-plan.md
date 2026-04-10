---
title: "feat: Kodegraf Rust Rewrite — Graph, DiffGuard, Self-Improving Loop, MCP"
type: feat
status: active
date: 2026-04-10
origin: docs/brainstorms/2026-04-10-kodegraf-rust-rewrite-requirements.md
deepened: 2026-04-10
---

# Kodegraf Rust Rewrite

## Overview

Complete rewrite of Kodegraf from TypeScript to Rust. Delivers a single-binary developer tool that builds a structural knowledge graph from any codebase (19 languages), validates AI-written code at write-time (DiffGuard), learns from failure patterns across sessions (self-improving loop), and exposes intelligence to AI assistants via MCP. Addresses team concerns from RCA-1232: portable graph (relative paths), CI artifact support, and branch-aware updates.

## Problem Frame

AI coding assistants hallucinate internal APIs — wrong column names, invented enum values, mismatched function signatures. Existing tools like code-review-graph build a read-only structural index but don't validate what the AI writes and don't learn from mistakes. Kodegraf closes both gaps: DiffGuard catches hallucinations at write-time, and the self-improving loop mines failure patterns to generate prevention rules that compound over sessions. (see origin: `docs/brainstorms/2026-04-10-kodegraf-rust-rewrite-requirements.md`)

## Requirements Trace

- R1–R9: Graph & Parser (tree-sitter, 19 languages, SQLite, incremental updates, blast radius, FTS5)
- R10–R14: DiffGuard (12 check types, structured output, fuzzy matching, signal emission)
- R15–R22: Self-Improving Loop (signal store, pattern detection, rule generation, insights)
- R23–R26: MCP Server (10 tools, stdio transport, token-efficient output)
- R27–R30: CLI (single binary, subcommands, init, install)
- R31–R35: Distribution (cross-platform binaries, CI artifacts, branch-aware)
- R36–R40: Open Source (workspace structure, docs, CI, MIT license)

## Scope Boundaries

- v0.1 is CLI + MCP + hooks. No web dashboard, no VS Code extension.
- Local-first. No cloud services, no telemetry.
- No orchestration (pipeline automation, parallel agents are future phases).
- No semantic embeddings. FTS5 keyword search only.
- DiffGuard is best-effort — validates against the structural graph, not a type checker.
- Framework-specific deep extraction (Rails schema, TypeScript Redux/RTK) ships for Rails + TypeScript initially. All 19 languages get basic structural extraction. Basic DiffGuard checks (import-exists, fn-exists, fn-signature) work across all languages; schema-aware checks (column-exists, model-field) require framework extractors.

## Context & Research

### Relevant Code and Patterns

- **ast-grep**: Rust workspace with `crates/` dir, virtual manifest root, statically-linked tree-sitter grammars, Cargo feature flags per language. Best reference for our architecture.
- **ripgrep**: Flat `crates/` workspace that evolved from focused to modular as complexity grew. Validates our "start with 4, split when earned" approach.
- **Difftastic**: Statically links 30+ tree-sitter grammars in a single binary, good reference for language registry pattern.

### External References

- **Tree-sitter Rust API (v0.24+)**: Grammar crates export `LANGUAGE` as `LanguageFn`, convert with `.into()`. Queries use S-expressions, language-specific node types.
- **rmcp (v0.16)**: Official Rust MCP SDK. `#[tool]` macro handles serialization and routing. Pin `~0.16` for stability.
- **rusqlite_migration (v2.5)**: Schema versioning via SQLite `user_version` pragma. Define migrations as `M::up("SQL...")`.
- **Binary size**: `opt-level=z` + `lto=fat` + `strip=symbols` keeps 19 grammars at 25-40MB raw, <15MB compressed.

## Key Technical Decisions

- **Virtual manifest workspace**: Root `Cargo.toml` has no `[package]`, only `[workspace]`. All crates under `crates/`. Centralized dependency versions in `[workspace.dependencies]`.
- **Static grammar linking**: All 19 tree-sitter grammars compiled into the binary via individual crate dependencies. Feature flags per language allow slim builds. No runtime .so loading.
- **rmcp for MCP**: Official Rust SDK with macro-driven tool registration. Eliminates JSON-RPC boilerplate. Pin `~0.16`.
- **rusqlite_migration for schema**: Tracks version via SQLite `user_version` pragma. Idempotent, embedded in binary.
- **Single Connection + spawn_blocking**: No connection pool. `Arc<Mutex<Connection>>` for CLI (sync). For the async MCP server, wrap all rusqlite calls in `tokio::task::spawn_blocking` to avoid blocking the async runtime. Do NOT use `tokio::sync::Mutex` with rusqlite — it's sync I/O.
- **Relative paths everywhere**: Every `file_path` column stores paths relative to repo root. Resolved at query time against current working directory.
- **Language registry pattern (Difftastic/ast-grep)**: A `get_language(name) -> Option<Language>` function maps extensions to tree-sitter grammars. Language-specific node type mappings for function/class/import/call extraction.

## Open Questions

### Resolved During Planning

- **Tree-sitter grammar crates**: Use individual official crates (see grammar table in Unit 3). All 19 are available on crates.io with maintained releases.
- **MCP library**: Use `rmcp` v0.16 (official SDK, 4.7M+ downloads, macro-driven). Do not roll own JSON-RPC.
- **Rails schema.rb parsing**: Use tree-sitter Ruby grammar for AST extraction. Schema.rb is valid Ruby — the tree-sitter AST gives us `method_call` nodes for `create_table`, `t.string`, etc. More robust than regex for edge cases (multiline, comments).
- **Cross-compilation**: `cross` for Linux ARM64 only. Native `cargo build` for macOS (both architectures) and Windows. Use `houseabsolute/actions-rust-cross` GitHub Action.
- **When to split kodegraf-core**: Organic. When any module file exceeds ~2K lines OR when a contributor PR clearly belongs in one domain but touches core, consider the split.

### Deferred to Implementation

- **Fuzzy matching thresholds**: Start with Levenshtein distance ≤ 3 AND substring match for "Did you mean X?" suggestions. Tune based on false positive rate in real usage.
- **CI artifact format**: Start with raw `graph.db` file. Compression and hosting decisions can be made when CI integration is actually used.
- **File watcher**: Defer `notify` crate integration. Start with git-hook-based updates only. Add `watch` command with `notify` + debouncing as a post-v0.1 enhancement.

## High-Level Technical Design

> *This illustrates the intended approach and is directional guidance for review, not implementation specification. The implementing agent should treat it as context, not code to reproduce.*

```
┌─────────────────────────────────────────────────────────┐
│                    kodegraf-cli                          │
│  clap subcommands: init, build, update, find, deps,     │
│  dependents, impact, check, insights, install, serve     │
└────────────────────────┬────────────────────────────────┘
                         │
┌────────────────────────▼────────────────────────────────┐
│                    kodegraf-core                         │
│                                                         │
│  ┌─────────┐  ┌──────────┐  ┌──────────┐  ┌─────────┐ │
│  │ parser   │  │  graph   │  │ signals  │  │ config  │ │
│  │          │  │          │  │          │  │         │ │
│  │ tree-    │→│ rusqlite │→│ pattern  │  │ TOML    │ │
│  │ sitter   │  │ WAL+FTS5│  │ detect   │  │ serde   │ │
│  │ 19 langs │  │ BFS/CTE │  │ rules    │  │         │ │
│  └─────────┘  └──────────┘  └──────────┘  └─────────┘ │
│                                                         │
│  ┌─────────────────────────────────────────────────────┐│
│  │ incremental: git diff → hash check → re-parse      ││
│  └─────────────────────────────────────────────────────┘│
└────────────────────────┬────────────────────────────────┘
                         │
┌────────────────────────▼────────────────────────────────┐
│                   kodegraf-checks                        │
│                                                         │
│  CheckTrait → import_exists, fn_exists, fn_signature,   │
│  enum_value, type_field, export_exists, column_exists,  │
│  model_field, boundary, deprecated, route_exists,       │
│  test_exists                                            │
│                                                         │
│  DiffParser → FuzzyMatcher → CheckResult → SignalEmit   │
└─────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────┐
│                    kodegraf-mcp                          │
│                                                         │
│  rmcp stdio server → 10 tools → kodegraf-core queries   │
└─────────────────────────────────────────────────────────┘
```

**Data flow:**
1. `kodegraf build` → parser extracts nodes/edges → graph store (SQLite)
2. `kodegraf check <file>` → diff parser extracts symbols → checks validate against graph → results emitted as signals
3. PostToolUse hook triggers `kodegraf check` on every AI Write/Edit
4. Signals accumulate → pattern detection → rule generation → CLAUDE.md updated
5. MCP server queries graph store for AI assistant requests

**SQLite schema (3 logical groups):**

```
Graph tables:     nodes, edges, metadata, nodes_fts
Signal tables:    signals, patterns, rules
Config tables:    metadata (schema_version, git_ref, build_timestamp)
```

## Phased Delivery

### Phase A: Foundation (Units 1-4)
Workspace, graph store, config, CLI skeleton. Produces a compilable workspace with `kodegraf build` that stores an empty graph.

### Phase B: Parser (Units 5-7)
Tree-sitter integration, language registry, node/edge extraction. `kodegraf build` parses real codebases, `kodegraf find` returns symbols.

### Phase C: DiffGuard (Units 8-10)
Check trait, 12 check implementations, diff parser, fuzzy matching. `kodegraf check` validates files against the graph.

### Phase D: Self-Improving Loop (Units 11-13)
Signal store, pattern detection, rule generation, insights command. `kodegraf insights` shows quality trends.

### Phase E: MCP + Install (Units 14-16)
MCP server with 10 tools, platform detection, hook configuration. `kodegraf install && kodegraf serve` makes it usable from Claude Code.

### Phase F: Distribution + OSS (Units 17-18)
GitHub Actions CI/CD, cross-platform releases, README, CONTRIBUTING, ARCHITECTURE docs.

## Implementation Units

### Phase A: Foundation

- [ ] **Unit 1: Set up workspace and crate skeleton**

**Goal:** Establish the 4-crate Rust workspace with virtual manifest, shared dependencies, and CI-ready structure.

**Requirements:** R36, R39, R40

**Dependencies:** None — first unit.

**Files:**
- Create: `Cargo.toml` (workspace root, virtual manifest)
- Create: `crates/kodegraf-core/Cargo.toml`
- Create: `crates/kodegraf-core/src/lib.rs`
- Create: `crates/kodegraf-cli/Cargo.toml`
- Create: `crates/kodegraf-cli/src/main.rs`
- Create: `crates/kodegraf-mcp/Cargo.toml`
- Create: `crates/kodegraf-mcp/src/main.rs`
- Create: `crates/kodegraf-checks/Cargo.toml`
- Create: `crates/kodegraf-checks/src/lib.rs`
- Create: `.gitignore` (target/, .kodegraf/graph.db, *.db-wal, *.db-shm)
- Create: `LICENSE` (MIT)
- Create: `rust-toolchain.toml` (pin to stable channel)
- Test: `crates/kodegraf-core/src/lib.rs` (module-level tests)

**Approach:**
- Virtual manifest root: `[workspace]` with `members = ["crates/*"]`, no `[package]`.
- Centralize versions in `[workspace.dependencies]`: `rusqlite`, `clap`, `serde`, `toml`, `tree-sitter`, `rmcp`, `thiserror`, `anyhow`.
- kodegraf-cli depends on kodegraf-core and kodegraf-checks.
- kodegraf-mcp depends on kodegraf-core and kodegraf-checks.
- kodegraf-checks depends on kodegraf-core.
- No circular dependencies.

**Patterns to follow:**
- ast-grep workspace layout: `crates/` dir with virtual manifest root.
- `[workspace.dependencies]` for version centralization.

**Test scenarios:**
- Happy path: `cargo build --workspace` succeeds with no errors.
- Happy path: `cargo test --workspace` passes (empty initial tests).
- Happy path: `cargo clippy --workspace` reports no warnings.
- Edge case: Each crate can be built independently with `cargo build -p kodegraf-core`.

**Verification:**
- `cargo build --workspace` produces two binaries in `target/debug/`: `kodegraf` and `kodegraf-mcp`.
- `cargo test --workspace` passes.

---

- [ ] **Unit 2: Build graph store and schema**

**Goal:** Implement the core graph database — SQLite connection management, schema creation with migrations, and CRUD operations for nodes and edges.

**Requirements:** R6, R9, R33

**Dependencies:** Unit 1

**Files:**
- Create: `crates/kodegraf-core/src/graph.rs`
- Create: `crates/kodegraf-core/src/schema.rs`
- Create: `crates/kodegraf-core/src/models.rs`
- Modify: `crates/kodegraf-core/src/lib.rs` (add module declarations)
- Modify: `crates/kodegraf-core/Cargo.toml` (add rusqlite, rusqlite_migration)
- Test: `crates/kodegraf-core/tests/graph_tests.rs`

**Approach:**
- `GraphStore` struct wraps `rusqlite::Connection`. Set WAL mode, synchronous=NORMAL, foreign_keys=ON outside migrations.
- Use `rusqlite_migration` for schema versioning via `user_version` pragma.
- Schema v1 tables: `nodes` (id, kind, name, qualified_name, file_path, line_start, line_end, language, parent_name, params, return_type, is_test, file_hash, signature, extra), `edges` (id, kind, source_qualified, target_qualified, file_path, line, extra), `metadata` (key TEXT PRIMARY KEY, value TEXT), `nodes_fts` (FTS5 virtual table on name, qualified_name, file_path).
- All `file_path` columns store repo-relative paths.
- `upsert_node()`, `upsert_edge()` use `INSERT OR REPLACE`.
- `get_impact_radius()` uses SQL recursive CTE for BFS traversal.
- Batch operations in transactions for performance.

**Models:**
- `NodeKind` enum: File, Class, Function, Type, Enum, Constant, Test
- `EdgeKind` enum: Calls, ImportsFrom, Inherits, Implements, Contains, TestedBy, DependsOn
- `GraphNode` struct with all fields from the nodes table
- `GraphEdge` struct with all fields from the edges table

**Patterns to follow:**
- code-review-graph's schema design (adapted for Rust types and relative paths).
- rusqlite_migration pattern: `M::up("CREATE TABLE IF NOT EXISTS ...")`.

**Test scenarios:**
- Happy path: Create GraphStore, verify schema tables exist via `sqlite_master` query.
- Happy path: Upsert a node, query it back by qualified_name, verify all fields.
- Happy path: Upsert an edge, query edges by source_qualified, verify.
- Happy path: FTS5 search for a node name returns matching nodes.
- Edge case: Upsert same node twice (same qualified_name) — second call updates, doesn't duplicate.
- Edge case: Delete all nodes for a file_path (file removal), verify edges are cleaned up.
- Integration: `get_impact_radius(changed_files, depth=2)` returns transitive dependents via BFS.
- Integration: Batch insert 1000 nodes in a transaction, verify count and performance (<1s).
- Error path: Simulate mid-transaction failure (e.g., insert invalid data) → verify rollback leaves DB in pre-transaction state.
- Edge case: Two threads acquiring the Mutex → verify no deadlock and both complete successfully (concurrent access test).

**Verification:**
- All graph tests pass. GraphStore can be created from a temp directory, populated, and queried. Transaction rollback leaves no partial state.

---

- [ ] **Unit 3: Wire config loading and auto-detection**

**Goal:** Implement `.kodegraf/config.toml` loading, auto-detection of languages/frameworks, and default configuration generation.

**Requirements:** R30

**Dependencies:** Unit 1

**Files:**
- Create: `crates/kodegraf-core/src/config.rs`
- Modify: `crates/kodegraf-core/src/lib.rs`
- Modify: `crates/kodegraf-core/Cargo.toml` (add serde, toml)
- Test: `crates/kodegraf-core/tests/config_tests.rs`

**Approach:**
- `Config` struct with serde Deserialize/Serialize. Sections: `[scan]` (include/exclude patterns, languages), `[checks]` (severity per check type), `[boundaries]` (allowed/denied cross-module imports).
- `Config::detect(repo_root)` scans file extensions to auto-detect languages. Reads `.gitignore` for exclude patterns.
- `Config::load(path)` deserializes TOML. Falls back to `Config::default()` if file doesn't exist.
- `Config::save(path)` writes TOML with comments explaining each section.

**Patterns to follow:**
- ast-grep's YAML config pattern adapted to TOML.
- `ignore` crate for .gitignore-aware file walking.

**Test scenarios:**
- Happy path: Auto-detect languages from a directory with .ts, .py, .rb files → config contains ["typescript", "python", "ruby"].
- Happy path: Load a valid TOML config, verify all fields parsed correctly.
- Happy path: Save config to disk, reload, verify round-trip.
- Edge case: No `.kodegraf/config.toml` exists → `Config::load` returns sensible defaults.
- Edge case: Config has unknown fields → deserialization ignores them (serde `deny_unknown_fields` OFF).
- Error path: Malformed TOML (syntax error) → clear error message with line number, not a panic.
- Error path: Semantically invalid values (e.g., empty language list, severity="EXTREME") → validation error with description.

**Verification:**
- Config tests pass. Auto-detection correctly identifies languages from file extensions. Malformed configs produce clear error messages.

---

- [ ] **Unit 4: Wire CLI with init, build, and status commands**

**Goal:** Wire up clap-based CLI with subcommand routing and implement `init`, `build` (empty — just creates graph), and `status` commands.

**Requirements:** R27, R28, R30

**Dependencies:** Units 1, 2, 3

**Files:**
- Create: `crates/kodegraf-cli/src/commands/mod.rs`
- Create: `crates/kodegraf-cli/src/commands/init.rs`
- Create: `crates/kodegraf-cli/src/commands/build.rs`
- Create: `crates/kodegraf-cli/src/commands/status.rs`
- Modify: `crates/kodegraf-cli/src/main.rs` (clap setup, command dispatch)
- Modify: `crates/kodegraf-cli/Cargo.toml` (add clap with derive feature)
- Test: `crates/kodegraf-cli/tests/cli_tests.rs`

**Approach:**
- Use clap derive macros for subcommand definition.
- `kodegraf init`: Auto-detect repo root (find `.git`), run `Config::detect`, write `.kodegraf/config.toml`, create `.kodegraf/graph.db` via `GraphStore::new`.
- `kodegraf build`: Create GraphStore, call parser (stubbed in this unit — full parser in Unit 5), commit metadata (build_timestamp, git_ref).
- `kodegraf status`: Read metadata from graph.db, print node/edge counts, languages, last build time.
- Colored terminal output via `colored` or `owo-colors` crate.

**Patterns to follow:**
- clap derive pattern from ripgrep's arg handling.

**Test scenarios:**
- Happy path: `kodegraf init` in a temp git repo creates `.kodegraf/config.toml` and `.kodegraf/graph.db`.
- Happy path: `kodegraf status` after init shows "0 nodes, 0 edges, never built".
- Edge case: `kodegraf init` in a non-git directory exits with clear error message.
- Edge case: `kodegraf init` when `.kodegraf/` already exists asks for confirmation or skips.

**Verification:**
- CLI binary runs. `kodegraf init && kodegraf status` works in a test git repo.

---

### Phase B: Parser

- [ ] **Unit 5: Register languages and integrate tree-sitter**

**Goal:** Implement the language registry that maps file extensions to tree-sitter grammars, and the core parsing infrastructure that produces ASTs.

**Requirements:** R1, R2

**Dependencies:** Unit 1

**Files:**
- Create: `crates/kodegraf-core/src/parser/mod.rs`
- Create: `crates/kodegraf-core/src/parser/languages.rs`
- Create: `crates/kodegraf-core/src/parser/queries.rs`
- Modify: `crates/kodegraf-core/src/lib.rs`
- Modify: `crates/kodegraf-core/Cargo.toml` (add tree-sitter + all 19 grammar crates)
- Test: `crates/kodegraf-core/tests/parser_tests.rs`
- Test: `crates/kodegraf-core/tests/fixtures/` (sample files for each language)

**Approach:**
- `get_language(ext) -> Option<Language>` maps file extensions to tree-sitter grammars.
- Extension map covers all 19 languages plus common variants (.ts, .tsx, .jsx, .mjs, .cjs, .vue, etc.).
- `parse_file(path, source) -> ParsedTree` wraps `Parser::new()`, `set_language()`, `parse()`.
- Thread-local parser reuse for performance (tree-sitter Parser is not Send).
- Grammar crate dependencies behind Cargo feature flags (`lang-python`, `lang-typescript`, etc.) with a `lang-all` feature that enables everything (default).

**Grammar crate mapping (all 19 languages):**

| Language | Crate | Extension(s) |
|----------|-------|-------------|
| Python | `tree-sitter-python` | .py, .pyi |
| TypeScript | `tree-sitter-typescript` (language_typescript) | .ts |
| TSX | `tree-sitter-typescript` (language_tsx) | .tsx |
| JavaScript | `tree-sitter-javascript` | .js, .mjs, .cjs, .jsx |
| Vue | `tree-sitter-vue` | .vue |
| Go | `tree-sitter-go` | .go |
| Rust | `tree-sitter-rust` | .rs |
| Java | `tree-sitter-java` | .java |
| Scala | `tree-sitter-scala` | .scala, .sc |
| C# | `tree-sitter-c-sharp` | .cs |
| Ruby | `tree-sitter-ruby` | .rb |
| Kotlin | `tree-sitter-kotlin` | .kt, .kts |
| Swift | `tree-sitter-swift` | .swift |
| PHP | `tree-sitter-php` (language_php) | .php |
| Solidity | `tree-sitter-solidity` | .sol |
| C | `tree-sitter-c` | .c, .h |
| C++ | `tree-sitter-cpp` | .cpp, .cc, .cxx, .hpp |
| Dart | `tree-sitter-dart` | .dart |
| R | `tree-sitter-r` | .r, .R |
| Perl | `tree-sitter-perl` | .pl, .pm |
| Lua | `tree-sitter-lua` | .lua |

**Patterns to follow:**
- Difftastic and ast-grep language registry pattern.

**Test scenarios:**
- Happy path: `get_language("py")` returns Some(Python language).
- Happy path: Parse a Python file, verify tree root node is "module".
- Happy path: Parse a TypeScript file, verify tree root is "program".
- Edge case: `get_language("xyz")` returns None for unknown extensions.
- Edge case: Parse an empty file — returns a tree with a single root node.
- Edge case: Parse a file with syntax errors — tree-sitter still produces a partial tree with ERROR nodes.
- Integration: Parse one sample file for each of the 19 languages — all produce valid trees.

**Verification:**
- All 19 languages produce valid ASTs from test fixture files. No panics on malformed input.

---

- [ ] **Unit 6: Extract nodes and edges from ASTs**

**Goal:** Walk tree-sitter ASTs to extract structural nodes (functions, classes, types, enums, imports) and edges (calls, imports, inheritance) for all 19 languages.

**Requirements:** R1, R2, R3

**Dependencies:** Units 2, 5

**Files:**
- Create: `crates/kodegraf-core/src/parser/extractor.rs`
- Create: `crates/kodegraf-core/src/parser/node_types.rs` (per-language node type mappings)
- Create: `crates/kodegraf-core/tests/fixtures/` (sample files per language with known symbols)
- Modify: `crates/kodegraf-core/src/parser/mod.rs`
- Test: `crates/kodegraf-core/tests/extractor_tests.rs`

**Approach:**
- `extract_file(path, tree, source) -> (Vec<NodeInfo>, Vec<EdgeInfo>)` walks the AST.
- Per-language mappings for node types:
  - `CLASS_TYPES`: class_definition (Python), class_declaration (JS/TS), class_definition (Ruby), etc.
  - `FUNCTION_TYPES`: function_definition (Python), function_declaration (JS), method_definition, etc.
  - `IMPORT_TYPES`: import_statement, import_from_statement (Python), import_statement (JS/TS), etc.
  - `CALL_TYPES`: call (Python), call_expression (JS/TS/Go), method_invocation (Java), etc.
- Qualified name generation: `{file_path}::{ClassName.method_name}` format.
- Extract metadata: parameters (from formal_parameters node), return types (from return_type annotation), decorators, modifiers (pub/private/static).
- Test detection: pattern match on name (test_*, *_test, *_spec) + decorator detection (@Test, @pytest.mark).
- SHA-256 file hash computed during extraction for incremental update comparison.

**Patterns to follow:**
- code-review-graph's parser.py adapted to Rust structs and tree-sitter queries.

**Test scenarios:**
- Happy path: Extract Python file with 2 functions and 1 class → correct NodeInfos with qualified names.
- Happy path: Extract TypeScript file with interfaces, enums, and arrow functions → all captured.
- Happy path: Extract function parameters and return types from typed languages (TS, Rust, Java, Go).
- Happy path: Extract import edges — `from auth import verify` produces ImportsFrom edge.
- Happy path: Extract call edges — `verify(token)` produces Calls edge.
- Happy path: Extract inheritance — `class Admin extends User` produces Inherits edge.
- Edge case: Nested class methods get correct qualified name (File::OuterClass.InnerClass.method).
- Edge case: Anonymous/arrow functions are extracted with synthetic names.
- Edge case: Decorator extraction — `@app.get("/users")` captured in metadata.
- Integration: Extract a real multi-file Python project, store in GraphStore, query back all symbols.

**Verification:**
- Extraction tests pass for all 19 languages with fixture files containing known symbols.

---

- [ ] **Unit 7: Wire build pipeline and incremental updates**

**Goal:** Wire parser + graph store into the full build pipeline. Implement file walking (respecting .gitignore), full build, incremental update, and blast-radius analysis.

**Requirements:** R7, R8, R9, R28

**Dependencies:** Units 2, 3, 5, 6

**Files:**
- Create: `crates/kodegraf-core/src/build.rs`
- Create: `crates/kodegraf-core/src/incremental.rs`
- Create: `crates/kodegraf-core/src/walker.rs`
- Modify: `crates/kodegraf-cli/src/commands/build.rs` (wire real parser)
- Create: `crates/kodegraf-cli/src/commands/update.rs`
- Create: `crates/kodegraf-cli/src/commands/find.rs`
- Create: `crates/kodegraf-cli/src/commands/deps.rs`
- Create: `crates/kodegraf-cli/src/commands/dependents.rs`
- Create: `crates/kodegraf-cli/src/commands/impact.rs`
- Test: `crates/kodegraf-core/tests/build_tests.rs`

**Approach:**
- `walker.rs`: Use `ignore` crate for .gitignore-aware file walking. Filter by configured extensions. Parallel traversal with rayon.
- `build.rs`: `full_build(root, config, store)` — walk files, parse each, store nodes/edges, update metadata. Use rayon for parallel parsing. Batch SQLite inserts in transactions (1000 items per batch).
- `incremental.rs`: `incremental_update(root, store, base_ref)` — `git diff --name-only {base}` for changed files, SHA-256 hash check to skip unchanged, re-parse changed + dependents (files that import changed files), delete stale nodes/edges.
- Blast radius: `store.get_impact_radius(changed_files, max_depth, max_nodes)` using SQL recursive CTE.
- FTS5 index rebuilt after build/update via triggers or explicit `INSERT INTO nodes_fts(nodes_fts) VALUES('rebuild')`.
- Metadata: store `last_built`, `git_ref` (branch + SHA), `build_type` (full/incremental).

**Patterns to follow:**
- code-review-graph's incremental.py pattern adapted for Rust + rayon parallelism.
- `ignore` crate (from ripgrep) for .gitignore-aware walking.

**Test scenarios:**
- Happy path: Full build of a 50-file fixture project → correct node/edge counts, metadata set.
- Happy path: Incremental update after changing 1 file → only that file + dependents re-parsed.
- Happy path: `kodegraf find "MyClass"` returns the class node with file path and line numbers.
- Happy path: `kodegraf deps src/auth.ts` returns all imports of that file.
- Happy path: `kodegraf dependents src/auth.ts` returns all files that import auth.ts.
- Happy path: `kodegraf impact` with staged changes returns blast-radius summary.
- Edge case: File deleted between builds → nodes/edges for that file are removed.
- Edge case: Incremental update with no changes → no re-parsing, fast exit.
- Edge case: File renamed → old nodes removed, new nodes created.
- Integration: Build, modify a file, update → node counts reflect only the changed file's updates.
- Error path: `git diff` fails (not a git repo, or git not installed) → graceful fallback to full re-parse with warning message.
- Edge case: Parallel build produces identical graph to sequential build (verify determinism).

**Verification:**
- Full build + incremental update cycle works end-to-end. Build of a 50-file fixture completes in <5s. Incremental update in <2s. Git failures degrade gracefully.

---

### Phase C: DiffGuard

- [ ] **Unit 8: Define check trait and implement core checks**

**Goal:** Define the Check trait and implement the 4 most impactful checks — the ones that catch the most common AI hallucinations.

**Requirements:** R10, R11, R12

**Dependencies:** Unit 2 (GraphStore)

**Files:**
- Create: `crates/kodegraf-checks/src/check.rs` (Check trait, CheckResult, Severity)
- Create: `crates/kodegraf-checks/src/checks/import_exists.rs`
- Create: `crates/kodegraf-checks/src/checks/fn_exists.rs`
- Create: `crates/kodegraf-checks/src/checks/fn_signature.rs`
- Create: `crates/kodegraf-checks/src/checks/enum_value.rs`
- Create: `crates/kodegraf-checks/src/checks/mod.rs`
- Modify: `crates/kodegraf-checks/src/lib.rs`
- Test: `crates/kodegraf-checks/tests/check_tests.rs`

**Approach:**
- `Check` trait: `fn check(file_path, source, store) -> Vec<CheckResult>`.
- `CheckResult`: file_path, line, check_type, severity, message, wrote_value, suggested_value, confidence.
- `Severity` enum: Error, Warning, Info.
- Each check implementation parses the file (using tree-sitter from core), extracts relevant symbols, and validates against the GraphStore.
- `import_exists`: Extract import paths, resolve to file paths, check if file exists in graph.
- `fn_exists`: Extract function calls with module context, check if function exists in the target module's exports.
- `fn_signature`: For calls with known targets, compare argument count against stored parameter count.
- `enum_value`: Extract enum member access (e.g., `Status.ACTIVE`), check if value exists in stored enum definition.

**Patterns to follow:**
- Check trait pattern from the TypeScript v1 adapted to Rust traits.

**Test scenarios:**
- Happy path: File imports `from auth import verify` → `verify` exists in auth.ts → no error.
- Error path: File imports `from auth import validate` → `validate` not in auth.ts exports → ImportExists error with suggestion.
- Happy path: File calls `verify(token)` → verify takes 1 param → no error.
- Error path: File calls `verify(token, secret)` → verify takes 1 param → FnSignature error.
- Happy path: File uses `Role.ADMIN` → ADMIN is a valid enum value → no error.
- Error path: File uses `Role.SUPERUSER` → SUPERUSER not in Role values → EnumValue error with closest match.
- Edge case: Import of a file that doesn't exist at all → ImportExists error.
- Edge case: Function call with zero args when function requires 2 → FnSignature error.

**Verification:**
- All 4 checks detect their respective hallucination patterns. Zero false positives on known-good code.

---

- [ ] **Unit 9: Add remaining checks and fuzzy matching**

**Goal:** Implement the remaining check types (type-field, export-exists, column-exists, model-field, boundary, deprecated, route-exists, test-exists) and the fuzzy matching engine for "Did you mean X?" suggestions.

**Requirements:** R11, R13

**Dependencies:** Unit 8

**Files:**
- Create: `crates/kodegraf-checks/src/checks/type_field.rs`
- Create: `crates/kodegraf-checks/src/checks/export_exists.rs`
- Create: `crates/kodegraf-checks/src/checks/column_exists.rs`
- Create: `crates/kodegraf-checks/src/checks/model_field.rs`
- Create: `crates/kodegraf-checks/src/checks/boundary.rs`
- Create: `crates/kodegraf-checks/src/checks/deprecated.rs`
- Create: `crates/kodegraf-checks/src/checks/route_exists.rs`
- Create: `crates/kodegraf-checks/src/checks/test_exists.rs`
- Create: `crates/kodegraf-checks/src/fuzzy.rs`
- Modify: `crates/kodegraf-checks/src/checks/mod.rs` (register all checks)
- Test: `crates/kodegraf-checks/tests/remaining_checks_tests.rs`
- Test: `crates/kodegraf-checks/tests/fuzzy_tests.rs`

**Approach:**
- `fuzzy.rs`: Levenshtein distance + substring containment. `suggest(wrote, candidates, max_distance=3) -> Option<String>`. Returns the best match within threshold, or None.
- `column_exists` and `model_field` require framework-specific extractors (R4). These checks only fire when the graph contains schema data (Rails, TypeScript). Graceful no-op for unsupported languages.
- `boundary`: Reads `[boundaries]` from config.toml, checks if import crosses a configured boundary.
- `deprecated`: Checks if referenced symbol has a `deprecated` marker in its extra/metadata field.
- `test_exists`: For each modified source file, checks if a corresponding test file exists in the graph (e.g., `src/auth.ts` → `tests/auth.test.ts` or `spec/auth_spec.rb`).

**Patterns to follow:**
- code-review-graph's check system adapted per-check to Rust.

**Test scenarios:**
- Happy path: `user.userName` where type has `userName` field → no error.
- Error path: `user.role` where type has `userRole` → TypeField error with fuzzy suggestion "Did you mean `userRole`?".
- Error path: `build.status` where schema has `builds.state` → ColumnExists error with suggestion.
- Happy path: Import within same module boundary → no boundary error.
- Error path: `auth/` imports from `billing/` when boundary config denies it → Boundary error.
- Edge case: Fuzzy match with Levenshtein distance exactly 3 → still suggests. Distance 4 → no suggestion.
- Edge case: Multiple fuzzy candidates within threshold → returns closest match.
- Edge case: column_exists check on a non-Rails project → graceful skip, no errors.

**Verification:**
- All 12 checks implemented and tested. Fuzzy matching produces correct suggestions for common hallucination patterns.

---

- [ ] **Unit 10: Wire diff parsing, check runner, and hook entry**

**Goal:** Parse diffs from AI Write/Edit operations, run all applicable checks against the graph, and wire up as a PostToolUse hook.

**Requirements:** R10, R12, R14, R28

**Dependencies:** Units 8, 9, 7

**Files:**
- Create: `crates/kodegraf-checks/src/diff.rs`
- Create: `crates/kodegraf-checks/src/runner.rs`
- Create: `crates/kodegraf-checks/src/reporter.rs`
- Create: `crates/kodegraf-cli/src/commands/check.rs`
- Create: `crates/kodegraf-cli/src/hook.rs` (PostToolUse hook entry point)
- Test: `crates/kodegraf-checks/tests/runner_tests.rs`

**Approach:**
- `diff.rs`: Parse the file content (not a diff format — we validate the full file after modification). Extract all symbols referenced in the file.
- `runner.rs`: `run_all_checks(file_path, source, store, config) -> Vec<CheckResult>`. Iterates all registered checks, filters by configured severity, sorts results.
- `reporter.rs`: Format CheckResults as structured JSON (for hooks) or colored terminal output (for CLI).
- `hook.rs`: Entry point for `kodegraf-hook` binary. Reads tool_name and file_path from stdin (PostToolUse hook format), runs checks, outputs results. Emits signals to signal store (R14).
- `kodegraf check <file>`: CLI command that runs the check runner and prints results.

**Patterns to follow:**
- Claude Code PostToolUse hook format: receives tool name, input, and output via environment or stdin.

**Test scenarios:**
- Happy path: `kodegraf check src/auth.ts` on a valid file → "All checks passed" message.
- Error path: `kodegraf check src/bad_imports.ts` with hallucinated imports → structured error output with suggestions.
- Happy path: Hook receives a Write tool event, runs checks, emits signal to signal store.
- Edge case: Check runner on a file type with no registered checks → empty results, not an error.
- Edge case: File doesn't exist → clear error message.
- Integration: Write a file with a bad enum value, run check, verify the CheckResult includes the correct suggestion and the signal is stored.

**Verification:**
- `kodegraf check` command works end-to-end. Hook entry point processes tool events and emits signals.

---

### Phase D: Self-Improving Loop

- [ ] **Unit 11: Store signals and track sessions**

**Goal:** Implement the signal storage layer — SQLite tables for recording every DiffGuard result, with session tracking and query methods.

**Requirements:** R15, R16

**Dependencies:** Unit 2

**Files:**
- Create: `crates/kodegraf-core/src/signals/mod.rs`
- Create: `crates/kodegraf-core/src/signals/store.rs`
- Create: `crates/kodegraf-core/src/signals/models.rs`
- Modify: `crates/kodegraf-core/src/schema.rs` (add signals table migration)
- Modify: `crates/kodegraf-core/src/lib.rs`
- Test: `crates/kodegraf-core/tests/signals_tests.rs`

**Approach:**
- Signal table: `signals` (id, timestamp, session_id, file_path, check_type, wrote_value, actual_value, severity, self_corrected, extra).
- `SignalStore` with `record_signal()`, `get_signals_for_session()`, `get_signals_by_check_type()`, `get_recent_signals(days)`.
- Session ID: generated per coding session (UUID or timestamp-based).
- `self_corrected`: detected when the same file+check_type has an error signal followed by a clean signal within the same session.
- Indexes on (session_id), (check_type, file_path), (timestamp).

**Patterns to follow:**
- TypeScript v1 signal store adapted to rusqlite.

**Test scenarios:**
- Happy path: Record a signal, retrieve it by session_id → all fields correct.
- Happy path: Record 10 signals across 3 sessions, query by check_type → correct grouping.
- Happy path: Self-correction detection — error signal followed by clean signal for same file → self_corrected=true.
- Edge case: Empty signal store → queries return empty vectors, no errors.
- Edge case: Very old signals (>90 days) → still queryable, not auto-deleted.

**Verification:**
- Signal CRUD operations work. Self-correction detection is accurate.

---

- [ ] **Unit 12: Detect patterns and generate rules**

**Goal:** Analyze accumulated signals to detect recurring failure patterns and auto-generate targeted CLAUDE.md rules.

**Requirements:** R17, R18, R19, R20

**Dependencies:** Unit 11

**Files:**
- Create: `crates/kodegraf-core/src/signals/analyzer.rs`
- Create: `crates/kodegraf-core/src/signals/rules.rs`
- Create: `crates/kodegraf-cli/src/commands/generate_rules.rs`
- Test: `crates/kodegraf-core/tests/analyzer_tests.rs`

**Approach:**
- `analyzer.rs`: `detect_patterns(store, min_occurrences=3) -> Vec<Pattern>`. Groups signals by (check_type, file_path region, symbol). A "region" is the directory or module prefix. Ranks by frequency × severity weight (error=3, warning=1).
- `Pattern` struct: check_type, region, symbol, wrote_values (set of incorrect values), actual_value, occurrence_count, sessions_count, last_seen.
- `rules.rs`: `generate_rules(patterns, max_rules=15) -> Vec<Rule>`. Each rule is one line: "Correct value for {symbol}: {actual} (not {wrote_values})".
- Write rules to CLAUDE.md between `<!-- kodegraf:rules:start -->` and `<!-- kodegraf:rules:end -->` markers. Preserve existing non-kodegraf content.
- Each rule gets a `last_hit` timestamp in a `rules` SQLite table. `kodegraf rules prune` removes rules not hit in N days.

**Patterns to follow:**
- TypeScript v1 rule engine adapted to Rust.

**Test scenarios:**
- Happy path: 5 signals for "enum-value" on "users.role" with wrote="SUPERUSER" → pattern detected with count=5.
- Happy path: Generate rules from 3 patterns → 3 rules written to CLAUDE.md within markers.
- Happy path: Re-generate rules → old rules between markers replaced, non-kodegraf content preserved.
- Edge case: Only 2 occurrences of a pattern (below min_occurrences=3) → not surfaced.
- Edge case: More than 15 patterns → only top 15 by impact score included.
- Edge case: CLAUDE.md doesn't exist → create it with markers and rules.
- Edge case: CLAUDE.md exists but has no markers → append markers and rules at the end.

**Verification:**
- Pattern detection correctly identifies recurring failures. Rules are written to CLAUDE.md without corrupting existing content.

---

- [ ] **Unit 13: Surface insights and quality trends**

**Goal:** Implement `kodegraf insights` CLI command showing quality dashboard — session history, trends, active rules, top failure patterns.

**Requirements:** R21, R22

**Dependencies:** Units 11, 12

**Files:**
- Create: `crates/kodegraf-cli/src/commands/insights.rs`
- Modify: `crates/kodegraf-cli/src/commands/mod.rs`
- Test: `crates/kodegraf-cli/tests/insights_tests.rs`

**Approach:**
- Query signal store for aggregated metrics: total signals, by check_type, by session, over time.
- Quality trends: compare last 7 days vs previous 7 days for each check_type.
- Active rules: read from rules table, show hit count and last_hit.
- Self-correction rate: percentage of errors that were self-corrected within session.
- `--json` flag outputs machine-readable JSON for programmatic consumption.
- Terminal output: colored dashboard with sections for each metric.

**Test scenarios:**
- Happy path: Populate 20 signals across 5 sessions → insights shows correct aggregates.
- Happy path: `--json` flag → valid JSON output with all metrics.
- Edge case: Empty signal store → "No data yet. Start a coding session with DiffGuard active."
- Edge case: All signals are clean (no errors) → "Zero failures detected. DiffGuard is working."

**Verification:**
- `kodegraf insights` produces a readable dashboard. `--json` output is valid JSON parseable by other tools.

---

### Phase E: MCP + Install

- [ ] **Unit 14: Expose graph via MCP server with 10 tools**

**Goal:** Implement the MCP server binary using rmcp with all 10 required tools, exposed over stdio transport.

**Requirements:** R23, R24, R25

**Dependencies:** Units 2, 7, 8-10, 11-12

**Files:**
- Create: `crates/kodegraf-mcp/src/tools/mod.rs`
- Create: `crates/kodegraf-mcp/src/tools/build.rs`
- Create: `crates/kodegraf-mcp/src/tools/query.rs` (find, deps, dependents, exports, enum_values, search)
- Create: `crates/kodegraf-mcp/src/tools/review.rs` (impact, check)
- Create: `crates/kodegraf-mcp/src/tools/signals.rs` (insights)
- Modify: `crates/kodegraf-mcp/src/main.rs` (rmcp server setup)
- Modify: `crates/kodegraf-mcp/Cargo.toml` (add rmcp, tokio)
- Test: `crates/kodegraf-mcp/tests/mcp_tests.rs`

**Approach:**
- Use rmcp `#[tool]` and `#[tool_router]` macros for tool registration.
- Server struct holds `Arc<Mutex<GraphStore>>` and `Arc<Config>`.
- Each tool maps to a kodegraf-core function. Tools are thin wrappers that parse parameters, call core, format output.
- All tools accept optional `detail_level` parameter: "minimal" (default, ~100-200 tokens) or "full".
- `kodegraf_build`: Calls `full_build` or `incremental_update` based on graph existence.
- `kodegraf_find`: Calls `store.search_nodes(query)` with fuzzy matching.
- `kodegraf_check`: Calls check runner, returns structured CheckResults.
- stdio transport via rmcp's built-in stdio support.
- Auto-detect repo root from cwd (find `.git` ancestor).

**Patterns to follow:**
- rmcp macro-driven server pattern from the official examples.

**Test scenarios:**
- Happy path: Start MCP server, send `kodegraf_find` request, receive matching nodes.
- Happy path: `kodegraf_build` on a project with files → returns build summary.
- Happy path: `kodegraf_check` on a file with hallucinated import → returns error with suggestion.
- Happy path: `kodegraf_impact` with changed files → returns blast-radius summary.
- Happy path: `kodegraf_insights` → returns quality metrics.
- Edge case: `detail_level="minimal"` → output is under 200 tokens.
- Edge case: Tool called before graph is built → returns "Graph not built. Run kodegraf_build first."
- Error path: Invalid parameter types → structured error response.

**Verification:**
- MCP server starts, accepts stdio JSON-RPC, returns correct responses for all 10 tools.

---

- [ ] **Unit 15: Detect platforms and auto-configure MCP**

**Goal:** Implement `kodegraf install` that auto-detects AI coding platforms and writes the correct MCP configuration for each.

**Requirements:** R29

**Dependencies:** Unit 14

**Files:**
- Create: `crates/kodegraf-cli/src/commands/install.rs`
- Create: `crates/kodegraf-core/src/platforms.rs`
- Test: `crates/kodegraf-cli/tests/install_tests.rs`

**Approach:**
- Platform detection: check for existence of config directories:
  - Claude Code: `~/.claude/` → write `.mcp.json` in project root
  - Cursor: `~/.cursor/` → write to `~/.cursor/mcp.json`
  - Windsurf: `~/.codeium/windsurf/` → write to MCP config
  - Zed: `~/.config/zed/` → write to settings.json
  - Continue: `~/.continue/` → write to config.json
- Generate MCP server config entry: `{"command": "kodegraf", "args": ["serve"], "type": "stdio"}`.
- Detect binary location: `which kodegraf` or `cargo install` path.
- Generate CLAUDE.md instructions section (kodegraf MCP tool usage table).
- Generate PostToolUse hook config for Claude Code: trigger `kodegraf check` on Write/Edit events.
- `--platform <name>` flag to target a specific platform.
- `--dry-run` flag to preview changes without writing.

**Patterns to follow:**
- code-review-graph's skills.py platform detection adapted to Rust.

**Test scenarios:**
- Happy path: Install with Claude Code detected → `.mcp.json` contains kodegraf server entry.
- Happy path: Install with `--dry-run` → prints what would be written, no file changes.
- Happy path: Install with `--platform cursor` → only Cursor config written.
- Edge case: No AI platforms detected → helpful message listing supported platforms.
- Edge case: Config file already contains other MCP servers → kodegraf entry added without disturbing existing entries.

**Verification:**
- `kodegraf install` correctly detects platforms and writes valid MCP configurations.

---

- [ ] **Unit 16: Wire hooks and verify end-to-end loop**

**Goal:** Wire up hook subcommands (not separate binaries — keeps single-binary distribution) and verify the complete flow: build → AI writes → hook validates → signal stored → pattern detected → rule generated.

**Requirements:** R10, R14, R29

**Dependencies:** Units 10, 11, 14, 15

**Files:**
- Create: `crates/kodegraf-cli/src/commands/hook.rs` (hook subcommands)
- Modify: `crates/kodegraf-cli/src/commands/mod.rs`
- Test: `crates/kodegraf-cli/tests/integration_tests.rs`

**Approach:**
- Hooks are subcommands of the main binary: `kodegraf hook post-tool-use` and `kodegraf hook session-start`. This avoids shipping 3 binaries (6 per platform = 36 release artifacts).
- `kodegraf hook post-tool-use`: Reads PostToolUse event from Claude Code hook format (environment variables or stdin). If tool is Write or Edit, extracts file path, runs check runner, emits signals. Outputs structured result.
- `kodegraf hook session-start`: Triggers incremental graph update if HEAD has changed since last build.
- Install command (Unit 15) configures hooks to call `kodegraf hook post-tool-use` and `kodegraf hook session-start`.
- Integration test: Set up a fixture project, build graph, simulate an AI Write with a bad import, verify DiffGuard catches it, verify signal is stored, generate rules, verify CLAUDE.md is updated.

**Test scenarios:**
- Integration: Full cycle — build → write bad file → hook catches → signal stored → generate rules → CLAUDE.md has rule.
- Integration: Session start after branch switch → graph incrementally updated.
- Edge case: Hook runs on a file type with no checks → exits cleanly with no output.
- Edge case: Hook runs when graph.db doesn't exist → exits with "Run `kodegraf build` first" message.

**Verification:**
- The complete build → validate → learn → improve loop works end-to-end in a test harness.

---

### Phase F: Distribution + Open Source

- [ ] **Unit 17: Set up CI and cross-platform releases**

**Goal:** Set up CI pipeline for testing on all platforms and automated binary releases on git tag push.

**Requirements:** R31, R32, R38

**Dependencies:** All previous units (CI runs full test suite)

**Files:**
- Create: `.github/workflows/ci.yml`
- Create: `.github/workflows/release.yml`
- Create: `Cargo.toml` (add release profile optimizations)

**Approach:**
- `ci.yml`: On push/PR — run `cargo test --workspace`, `cargo clippy --workspace`, `cargo fmt --check` on ubuntu-latest, macos-latest, windows-latest.
- `release.yml`: On tag push (`v*`) — build binaries for 6 targets:
  - x86_64-unknown-linux-gnu (native)
  - aarch64-unknown-linux-gnu (via `cross`)
  - x86_64-apple-darwin (native)
  - aarch64-apple-darwin (native)
  - x86_64-pc-windows-msvc (native)
  - aarch64-pc-windows-msvc (native)
- Release profile: `opt-level = "z"`, `lto = "fat"`, `codegen-units = 1`, `panic = "abort"`, `strip = "symbols"`.
- Upload binaries as GitHub Release assets (tar.gz for Linux/macOS, zip for Windows).
- Consider `cargo-dist` for automated release page generation.

**Test expectation: none** — this unit is CI/CD infrastructure configuration.

**Verification:**
- CI passes on all 3 platforms. Tag push produces release with 6 binary assets.

---

- [ ] **Unit 18: Write README, contributing guide, and architecture docs**

**Goal:** Write comprehensive open source documentation for the project.

**Requirements:** R37, R39, R40

**Dependencies:** All previous units (docs describe completed features)

**Files:**
- Create: `README.md`
- Create: `CONTRIBUTING.md`
- Create: `ARCHITECTURE.md`
- Create: `docs/USAGE.md`
- Create: `docs/COMMANDS.md`
- Verify: `LICENSE` (MIT, created in Unit 1)

**Approach:**
- `README.md`: Project description, the problem ("AI hallucinations"), quick start (install, init, build), feature overview (graph, DiffGuard, self-improving loop, MCP), 19 language list, benchmarks placeholder, how it works diagram, comparison with code-review-graph.
- `CONTRIBUTING.md`: Development setup (clone, cargo build, cargo test), crate structure overview, how to add a new language, how to add a new check, PR guidelines, code style (rustfmt, clippy).
- `ARCHITECTURE.md`: Crate dependency diagram, data flow (build → validate → learn), SQLite schema overview, parser architecture, check system design, signal flow.
- `docs/USAGE.md`: Detailed usage guide for all CLI commands with examples.
- `docs/COMMANDS.md`: CLI reference with all subcommands, flags, and options.

**Test expectation: none** — this unit is documentation.

**Verification:**
- All docs are written, accurate, and reference only features that exist in the codebase.

## System-Wide Impact

- **Interaction graph:** PostToolUse hook → check runner → signal store → pattern detector → rule generator → CLAUDE.md. Each component feeds the next.
- **Error propagation:** Check failures are non-fatal to the AI workflow. DiffGuard reports errors but does not block file writes — the AI sees the error and can self-correct. Fatal errors (graph.db corruption, missing config) produce clear error messages.
- **State lifecycle risks:** Graph.db must be consistent after interrupted builds. Use SQLite transactions — if a build is interrupted, the transaction is rolled back and the graph retains its pre-build state.
- **API surface parity:** MCP tools and CLI commands expose the same underlying functionality. Adding a new graph query should be exposed in both CLI and MCP.
- **Integration coverage:** The end-to-end flow (build → hook → check → signal → pattern → rule → CLAUDE.md) must be tested as a complete cycle, not just per-component.
- **Unchanged invariants:** This is a greenfield project — no existing invariants to preserve. However, the graph schema is a durability boundary: once v0.1 ships, schema migrations must be backward-compatible.

## Risks & Dependencies

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| Tree-sitter grammar crate for a language is unmaintained or buggy | Medium | Medium | Verify all 19 grammar crates compile and parse sample files before committing to them. Feature flags allow dropping problematic languages without affecting the binary. |
| rmcp crate has breaking changes (migrating 0.x → 1.x) | Medium | Medium | Pin `~0.16`. Monitor the `modelcontextprotocol/rust-sdk` repo for 1.0 release timeline. |
| Binary size exceeds 50MB with 19 grammars | Low | Low | Release profile with `opt-level=z`, `lto=fat`, `strip=symbols`. Test binary size in CI. If needed, split less-common languages into feature flags not enabled by default. |
| DiffGuard false positives annoy users | Medium | High | Start with high-confidence checks only (import-exists, fn-exists). Use conservative fuzzy matching thresholds. Allow per-check severity configuration in config.toml. |
| Self-improving loop generates noisy rules | Low | Medium | Minimum 3 occurrences before pattern is surfaced. Maximum 15 rules. Manual prune command as escape valve. |
| Cross-platform build failures (Windows, Linux ARM) | Medium | Low | Test in CI from Unit 17. Use `cross` for Linux ARM. Tree-sitter C compilation via `cc` crate works cross-platform. |

## Documentation / Operational Notes

- `kodegraf init` should print a clear "next steps" message after setup.
- Binary releases should include a one-liner install script (curl | sh pattern) for the README.
- `.kodegraf/graph.db` should be in the default `.gitignore` template.
- CLAUDE.md rules section should have a clear comment explaining it's auto-generated.

## Sources & References

- **Origin document:** [docs/brainstorms/2026-04-10-kodegraf-rust-rewrite-requirements.md](docs/brainstorms/2026-04-10-kodegraf-rust-rewrite-requirements.md)
- **ast-grep workspace**: github.com/ast-grep/ast-grep — reference for Cargo workspace + tree-sitter integration
- **rmcp official SDK**: github.com/modelcontextprotocol/rust-sdk — MCP server implementation
- **rusqlite_migration**: docs.rs/rusqlite_migration — schema versioning
- **code-review-graph**: github.com/tirth8205/code-review-graph — competitive reference for feature parity
