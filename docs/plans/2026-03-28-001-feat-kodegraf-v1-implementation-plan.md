---
title: "feat: Kodegraf v1.0 — Living Codebase Knowledge Graph"
type: feat
status: active
date: 2026-03-28
origin: docs/brainstorms/2026-03-28-kodegraf-v1-requirements.md
deepened: 2026-03-28
---

# feat: Kodegraf v1.0 — Living Codebase Knowledge Graph

## Overview

Build a greenfield open-source CLI tool that extracts a knowledge graph from source code using tree-sitter, stores it in SQLite, and exposes it through three interfaces: an Obsidian vault (for humans), a CLI query engine (for developers), and a validation engine (for CI). Written in TypeScript, compiled to ESM, distributed via npm.

## Problem Frame

AI coding assistants hallucinate internal APIs. Kodegraf extracts the ground truth from source code into a queryable graph, then validates AI output against it — without adding tokens to AI context. (see origin: docs/brainstorms/2026-03-28-kodegraf-v1-requirements.md)

## Requirements Trace

All 39 requirements (R1-R39) from the origin document are addressed across 4 delivery phases:
- **Phase 1 (Foundation):** R1, R3-R6, R8-R16, R26-R27, R29-R30, R32
- **Phase 2 (Query + Check):** R17-R25
- **Phase 3 (CI + Languages):** R2, R7, R28, R33-R39
- **Phase 4 (Validate + Polish):** R31, plus performance/edge-case hardening

## Scope Boundaries

- v1 languages: TypeScript/JavaScript and Python only (see origin)
- No watch mode, no monorepo, no telemetry, no SaaS (see origin)
- `kodegraf validate` is Phase 4 optional feature, not core
- No auto-fix — suggestions only

## Context & Research

### Key Dependencies (Resolved)

| Dependency | Version | Purpose | Decision Rationale |
|---|---|---|---|
| `web-tree-sitter` | 0.26.6 | WASM parser runtime | Active, standard for multi-language WASM parsing in Node.js |
| `tree-sitter-wasms` | latest | Prebuilt grammar WASMs (TS, JS, Python, etc.) | Ships via npm — no runtime downloads needed. Covers all Phase 1+3 languages |
| `better-sqlite3` | 12.8.0 | SQLite with FTS5, WAL mode | Prebuilt binaries for macOS/Linux/Windows. FTS5 compiled in by default |
| `@types/better-sqlite3` | 7.6.13 | TypeScript types | Community-maintained, covers full API |
| `graphology` | 0.26.0 | Graph data structure | De facto JS graph library, TypeScript generics, DirectedGraph support |
| `graphology-communities-louvain` | 2.0.2 | Louvain community detection | Handles directed graphs automatically, seeded RNG for reproducibility |
| `commander` | latest | CLI framework | Standard, lightweight |
| `chalk` | latest | Terminal colors | Standard |
| `handlebars` | latest | Vault templates | Logic-less, fast, plugin-extensible |
| `ignore` | latest | .gitignore parsing | Handles gitignore spec correctly |
| `glob` / `fast-glob` | latest | File matching | Config-driven include/exclude |
| `ora` | latest | Terminal spinners | Clean UX for long ops |

### Institutional Learnings

None yet — greenfield project.

### External References

- [web-tree-sitter README](https://github.com/tree-sitter/tree-sitter/blob/master/lib/binding_web/README.md) — Grammar loading pattern: `Parser.init()` → `Language.load(wasmPath)` → `parser.setLanguage()` → `parser.parse()`
- [better-sqlite3 performance docs](https://github.com/wiselibs/better-sqlite3/blob/master/docs/performance.md) — WAL mode + prepared statements + transactions for batch inserts
- [graphology Louvain docs](https://graphology.github.io/standard-library/communities-louvain.html) — `louvain(graph)` returns `{nodeKey: communityId}` mapping
- [Vercel framework detection](https://github.com/vercel/vercel/blob/main/packages/frameworks/src/frameworks.ts) — Tiered detection: config files → package.json + exclusion rules → directory structure

## Key Technical Decisions

- **Grammars shipped via npm, not downloaded at runtime:** `tree-sitter-wasms` as a dependency means zero network calls at runtime. Grammars resolve from `node_modules`. The PRD's `~/.kodegraf/grammars/` cache is unnecessary for v1 — defer to post-v1 if users need grammars outside the npm package. (Resolves deferred Q1: affects R6)

- **`graphology` + `graphology-communities-louvain` for feature detection:** Mature library (228 npm dependents), handles directed graphs with directed modularity computation automatically. `louvain.detailed()` returns community count, modularity score, and dendrogram for debugging. Use `resolution` parameter to tune cluster granularity. (Resolves deferred Q2: affects R8)

- **WAL mode enabled by default:** `db.pragma('journal_mode = WAL')` on database open. Improves concurrent read performance during builds and allows reads while writing. No downside for a CLI tool. (Resolves deferred Q3: affects R4)

- **Single-threaded for v1:** tree-sitter WASM parsing + batch SQLite writes in explicit transactions should meet the <10s target for 1K files without worker_threads complexity. Benchmark during Phase 4 and add parallelism only if needed. (Resolves deferred Q4: affects R27)

- **Tiered framework detection:** Config files (highest confidence) → package.json dependencies with exclusion rules → directory structure conventions. Meta-frameworks checked before constituent libraries (Next.js before React). Express/Fastify/Hono have no config files, so package.json is the primary signal. (Resolves deferred Q5: affects R7)

- **Plugin sandboxing is convention, not enforcement:** Documenting "no network calls during extraction" in the plugin API. True sandboxing would require a VM (vm2/isolated-vm), which adds complexity disproportionate to v1 risk. Revisit if plugin ecosystem grows. (Resolves deferred Q6: affects R33)

- **TypeScript with tsup:** Compile to ESM using tsup (esbuild-based). Fast builds, handles `.ts` → `.mjs` cleanly, generates `.d.ts` for plugin API consumers. `tsconfig.json` with `"module": "NodeNext"`.

- **Prisma parsing via regex, not tree-sitter:** Confirmed that `tree-sitter-wasms` does NOT include a Prisma grammar. A standalone `tree-sitter-prisma` package exists (v1.6.0) but only as a native addon — no prebuilt WASM. Rather than adding a build step to compile Prisma grammar to WASM, use regex-based parsing for `schema.prisma` files. Prisma schema syntax is simple and regular (model/enum/field declarations). The Prisma plugin (Unit 13) should use line-by-line regex parsing, not tree-sitter. This avoids a native dependency and build complexity for a file format that doesn't need full AST analysis.

- **`tree-sitter-wasms` confirmed coverage:** The package (v0.1.13) includes 36 grammars. Confirmed present: `tree-sitter-typescript`, `tree-sitter-tsx`, `tree-sitter-javascript`, `tree-sitter-python`. Also includes Go, Rust, Java, Ruby, C#, PHP, Kotlin, Swift — all Phase 2/3 languages are covered. TSX files must use `tree-sitter-tsx` grammar, not `tree-sitter-typescript`.

- **Deterministic node IDs:** `sha256(type + ":" + qualified_name)` truncated to 16 hex chars. Stable across rebuilds, enables incremental sync diffing.

- **Node ID qualified_name convention:** `{relative_file_path}::{symbol_name}` for file-scoped symbols. `{relative_file_path}` for module nodes. For Python: use the file path convention (not Python dot-notation), so `src/auth/middleware.py::require_auth` not `src.auth.middleware.require_auth`. This keeps the convention uniform across languages and avoids ambiguity with Python package imports.

- **Graph schema versioning:** Store `graph_version` in `build_meta` table (start at `1`). On open, check version. If version mismatch, prompt user to run `kodegraf build` (full rebuild). No migration system in v1 — full rebuild is fast enough. Add schema migrations in v1.1+ if needed.

## Open Questions

### Resolved During Planning

- **Grammar source:** Use `tree-sitter-wasms` npm package. Grammars ship with `npm install`.
- **Louvain library:** `graphology` + `graphology-communities-louvain`. Handles directed graphs natively.
- **WAL mode:** Yes, enabled by default on database open.
- **Build parallelism:** Single-threaded for v1. Benchmark in Phase 4.
- **Framework detection:** Tiered approach modeled after Vercel's detection.
- **Plugin sandboxing:** Convention only. Documented, not enforced.

### Deferred to Implementation

- Exact tree-sitter AST node type names for each extraction rule — verify against actual `web-tree-sitter` output during parser implementation
- Louvain `resolution` parameter tuning — requires testing on real codebases to find good defaults. Start with `1.0` (default), adjust if clusters are too coarse or too fine.
- FTS5 tokenizer choice — `unicode61` vs `porter` stemming; test query quality during query engine implementation
- Handlebars partial/helper strategy for vault templates — design during vault implementation
- TSX vs TS grammar selection — `tree-sitter-tsx` must be used for `.tsx` files, `tree-sitter-typescript` for `.ts`. Verify both produce correct AST nodes for extraction during Unit 5.

## High-Level Technical Design

> *This illustrates the intended approach and is directional guidance for review, not implementation specification. The implementing agent should treat it as context, not code to reproduce.*

```
CLI Entry (commander)
  │
  ├── kodegraf init ──→ Config Generator ──→ .kodegraf/config.json
  ├── kodegraf build ──→ Build Pipeline (orchestrator)
  │     │
  │     ├── 1. File Walker (glob + ignore) ──→ file list
  │     ├── 2. Language Detector ──→ language per file
  │     ├── 3. Tree-sitter Parser (per language) ──→ AST
  │     ├── 4. Extractors (TS/JS, Python, Prisma, Heuristic) ──→ nodes + edges
  │     ├── 5. Graph Store (better-sqlite3, WAL) ──→ graph.db
  │     ├── 6. Git Analyzer ──→ temporal data on nodes
  │     ├── 7. Louvain Feature Detector (graphology) ──→ feature clusters
  │     ├── 8. Risk + Coverage Computer ──→ computed properties
  │     └── 9. Vault Generator (Handlebars) ──→ .kodegraf/vault/
  │
  ├── kodegraf query ──→ Query Engine
  │     ├── Tokenizer + Classifier ──→ query type
  │     ├── Fuzzy Resolver ──→ target node(s)
  │     ├── Graph Traversal (BFS/DFS) ──→ results
  │     └── Formatter (chalk, tables) ──→ terminal output
  │
  ├── kodegraf check ──→ Validation Engine
  │     ├── Diff Parser (git diff) ──→ changed lines
  │     ├── File Parser (tree-sitter) ──→ AST of checked file
  │     ├── Check Runner (12 check types) ──→ results
  │     ├── Fixer (fuzzy match suggestions) ──→ fix suggestions
  │     └── Reporter (terminal / CI / JSON) ──→ output
  │
  ├── kodegraf sync ──→ Incremental Build (git diff → selective re-parse)
  ├── kodegraf stats ──→ Graph Stats Query
  ├── kodegraf doctor ──→ Health Check
  └── kodegraf export ──→ Export Pipeline (JSON, Mermaid, CSV, CLAUDE.md)
```

### Data flow for `kodegraf build`:

```
Source files ──→ [Walker] ──→ File list
                                │
                     ┌──────────▼──────────┐
                     │  Per-file pipeline   │
                     │  1. Detect language  │
                     │  2. Load grammar     │
                     │  3. Parse to AST     │
                     │  4. Extract nodes    │
                     │  5. Extract edges    │
                     └──────────┬──────────┘
                                │
                     ┌──────────▼──────────┐
                     │  Batch SQLite write  │
                     │  (transaction per    │
                     │   1000 rows)         │
                     └──────────┬──────────┘
                                │
              ┌─────────────────▼─────────────────┐
              │  Post-processing (on full graph)   │
              │  1. Git temporal data               │
              │  2. Build graphology DirectedGraph   │
              │  3. Run Louvain → feature clusters  │
              │  4. Compute risk scores             │
              │  5. Map test coverage               │
              │  6. Detect boundaries + cycles       │
              │  7. Write computed props to SQLite   │
              └─────────────────┬─────────────────┘
                                │
                     ┌──────────▼──────────┐
                     │  Vault Generation   │
                     │  Per-node templates  │
                     │  Backlink resolution │
                     │  Mermaid diagrams    │
                     └─────────────────────┘
```

## Implementation Units

### Phase 1: Foundation — Graph + Vault (Week 1-2)

- [ ] **Unit 1: Project Scaffolding + Tooling**

**Goal:** Working TypeScript project with CLI entry point, build system, test framework, and all dependencies installed.

**Requirements:** Foundation for all requirements.

**Dependencies:** None — first unit.

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `tsup.config.ts`
- Create: `vitest.config.ts`
- Create: `bin/kodegraf.mjs` (thin ESM wrapper that imports compiled CLI entry)
- Create: `src/cli.ts` (commander setup with placeholder subcommands)
- Create: `.gitignore`
- Create: `LICENSE` (MIT)
- Test: `test/unit/cli.test.ts`

**Approach:**
- `tsup` for TypeScript → ESM compilation (esbuild-based, fast)
- `vitest` for testing (fast, ESM-native, built-in coverage)
- `commander` for CLI with subcommands: `init`, `build`, `query`, `check`, `sync`, `stats`, `doctor`, `export`, `deps`, `dependents`, `impact`, `boundaries`, `hubs`, `cycles`, `layers`, `gaps`, `coverage`, `recent`, `hotspots`, `stale`, `find`
- `package.json` with `"type": "module"`, `"bin": {"kodegraf": "./bin/kodegraf.mjs"}`, `"engines": {"node": ">=18"}`
- Install all dependencies listed in Key Dependencies table

**Patterns to follow:**
- Commander subcommand pattern with `.command()` chains
- tsup config with `entry: ['src/cli.ts']`, `format: ['esm']`, `dts: true`

**Test scenarios:**
- CLI prints help text with `--help`
- CLI prints version with `--version`
- Unknown command prints error + help
- `npx . --help` works from project root

**Verification:**
- `npm run build` compiles without errors
- `npm test` passes
- `npx . --help` shows all registered commands

---

- [ ] **Unit 2: Configuration System + Init Command**

**Goal:** `kodegraf init` generates `.kodegraf/config.json` with auto-detected settings. Config loader validates and provides defaults.

**Requirements:** R26, R32

**Dependencies:** Unit 1

**Files:**
- Create: `src/core/config.ts` (config schema types, loader, validator, defaults)
- Create: `src/commands/init.ts` (interactive init command)
- Test: `test/unit/core/config.test.ts`
- Test: `test/unit/commands/init.test.ts`

**Approach:**
- Config schema as TypeScript interface matching PRD Section 11
- Loader: read `.kodegraf/config.json`, deep-merge with defaults, validate required fields
- Validator: check include/exclude patterns are valid globs, severity values are valid, etc.
- Init command: detect languages (scan file extensions), detect framework (tiered: config files → package.json → directory structure), detect ORM (prisma/schema.prisma, drizzle.config.ts), detect test framework (vitest.config.ts, jest.config.ts). Write config. Add `graph.db` to `.gitignore`.
- Framework detection uses the tiered strategy from research: meta-frameworks before constituent libraries, exclusion rules for React-in-Next.js etc.

**Patterns to follow:**
- Vercel's tiered framework detection approach
- JSON Schema-style validation with clear error messages

**Test scenarios:**
- Config loader returns defaults when no config file exists
- Config loader deep-merges user config with defaults
- Config loader rejects invalid severity values
- Init detects TypeScript from `.ts` files
- Init detects Remix from `@remix-run/dev` in package.json
- Init detects Prisma from `prisma/schema.prisma`
- Init writes valid config to `.kodegraf/config.json`
- Init adds `graph.db` to `.gitignore` without duplicating entries

**Verification:**
- `kodegraf init` in a sample project produces correct config
- Config loader handles missing, partial, and invalid configs gracefully

---

- [ ] **Unit 3: File Walker + Language Detection**

**Goal:** Walk the project tree respecting `.gitignore` and config include/exclude patterns. Detect language per file from extension.

**Requirements:** R5, R6

**Dependencies:** Unit 2

**Files:**
- Create: `src/core/walker.ts` (file walker with filtering)
- Create: `src/core/language.ts` (extension → language mapping)
- Test: `test/unit/core/walker.test.ts`
- Test: `test/unit/core/language.test.ts`
- Create: `test/fixtures/minimal-ts/` (5-file TypeScript fixture)

**Approach:**
- Walker uses `fast-glob` for include patterns + `ignore` package for `.gitignore` parsing
- Respects config `scan.include`, `scan.exclude`, `scan.max_file_size_kb`
- Language detection from extension: `.ts`/`.tsx` → typescript, `.js`/`.jsx`/`.mjs`/`.cjs` → javascript, `.py` → python, `.prisma` → prisma
- Returns array of `{filePath, language, sizeBytes}` objects
- Walker streams results (generator/async iterator) for memory efficiency

**Patterns to follow:**
- `fast-glob` with `ignore` and `onlyFiles: true`
- Respect `.gitignore` at multiple levels (root + nested)

**Test scenarios:**
- Walker finds all `.ts` files in fixture
- Walker excludes `node_modules` and `dist`
- Walker respects `.gitignore` entries
- Walker respects config include/exclude
- Walker skips files over `max_file_size_kb`
- Language detection maps all expected extensions
- Language detection returns `null` for unknown extensions

**Verification:**
- Walker on `minimal-ts` fixture returns exactly the expected files
- No `node_modules` or excluded files leak through

---

- [ ] **Unit 4: Tree-sitter Integration**

**Goal:** Load `web-tree-sitter` runtime, load grammar WASMs from `tree-sitter-wasms`, parse source files into ASTs.

**Requirements:** R1, R6

**Dependencies:** Unit 3

**Files:**
- Create: `src/extract/tree-sitter.ts` (parser init, grammar loading, file parsing)
- Test: `test/unit/extract/tree-sitter.test.ts`

**Approach:**
- `Parser.init()` once at startup (loads core WASM runtime)
- Grammar loading: resolve WASM path from `require.resolve('tree-sitter-wasms/out/tree-sitter-{lang}.wasm')`. Cache loaded `Language` objects in a Map keyed by language name.
- Parse function: takes `(source: string, language: string)` → returns `Tree`
- Handle edge case: if grammar WASM not found in `tree-sitter-wasms`, log warning and skip (graceful degradation for unsupported languages)
- Expose `dispose()` to clean up parser resources

**Patterns to follow:**
- `web-tree-sitter` README initialization pattern
- Lazy grammar loading — only load grammar when first file of that language is encountered

**Test scenarios:**
- Parser initializes without error
- TypeScript grammar loads and parses `const x: number = 1;` into valid AST
- JavaScript grammar loads and parses `function foo() {}` into valid AST
- Python grammar loads and parses `def hello(): pass` into valid AST
- Requesting unavailable grammar returns null (not throws)
- Multiple files parse sequentially without leaking state

**Verification:**
- Parse a TypeScript file → root node type is `program`
- Parse result has correct child count for known input

---

- [ ] **Unit 5: TypeScript/JavaScript Extractor**

**Goal:** Walk tree-sitter AST for TS/JS files and extract all node types (functions, types, enums, constants, classes, interfaces, imports, exports) and edge types (imports, exports, calls, implements, contains, uses_type, uses_enum).

**Requirements:** R1, R3

**Dependencies:** Unit 4

**Files:**
- Create: `src/extract/parsers/typescript.ts` (TS/JS AST → nodes + edges)
- Create: `src/extract/types.ts` (shared extraction result types: ExtractedNode, ExtractedEdge)
- Test: `test/unit/extract/parsers/typescript.test.ts`
- Create: `test/fixtures/minimal-ts/src/auth.ts` (functions, types, enums for testing)
- Create: `test/fixtures/minimal-ts/src/models.ts` (interfaces, classes)
- Create: `test/fixtures/minimal-ts/src/index.ts` (imports, exports, re-exports)

**Approach:**
- Recursive AST walk using tree-sitter cursor or `rootNode.descendantsOfType()`
- Extract per PRD Section 6 TypeScript extraction table:
  - `function_declaration` → function node (name, params from `formal_parameters`, return type, async, export)
  - `arrow_function` in `variable_declarator` → function node (variable name = function name)
  - `class_declaration` → type node (name, methods, implements → edge, extends → edge)
  - `interface_declaration` → type node (name, property signatures as fields, extends → edge)
  - `type_alias_declaration` → type node (name, resolve object types to fields)
  - `enum_declaration` → enum node (name, members with initializers)
  - `import_statement` → imports edge (source module, imported names)
  - `export_statement` → exports edge
  - `call_expression` → calls edge (best-effort: resolve callee to known function name)
  - Top-level `variable_declaration` with `const` → constant node
- Visibility: `export` keyword = "export", otherwise "private"
- Metadata as JSON: params array, return_type, fields array, values array, etc.

**Patterns to follow:**
- tree-sitter node `.type` property for AST node type matching
- `.childForFieldName('name')` for extracting named children
- `.text` for getting source text of a node

**Test scenarios:**
- Extracts function with params and return type
- Extracts arrow function assigned to const
- Extracts async function
- Extracts class with methods and extends
- Extracts interface with fields
- Extracts type alias with object shape
- Extracts enum with string/number values
- Extracts const enum
- Extracts import statement with named imports
- Extracts default import
- Extracts re-export (`export { x } from './y'`)
- Extracts call expressions as best-effort calls edges
- Handles JSX/TSX component references
- Handles top-level const declarations
- Ignores function-scoped declarations (only top-level + class members)

**Verification:**
- Parse `auth.ts` fixture → get expected count of nodes and edges
- Each extracted node has correct type, name, qualified_name, and metadata

---

- [ ] **Unit 6: SQLite Graph Store**

**Goal:** SQLite database with full schema from PRD Section 5. CRUD operations for nodes, edges, features. WAL mode, FTS5, batch inserts.

**Requirements:** R4

**Dependencies:** Unit 1

**Files:**
- Create: `src/core/graph.ts` (Graph class: open DB, create schema, CRUD, queries)
- Create: `src/core/sqlite.ts` (thin SQLite wrapper: open, close, pragma setup)
- Create: `src/utils/hash.ts` (deterministic ID: sha256 of type + qualified_name)
- Test: `test/unit/core/graph.test.ts`
- Test: `test/unit/utils/hash.test.ts`

**Approach:**
- On open: create tables if not exist (PRD Section 5 schema), enable WAL mode, enable FTS5
- `addNodes(nodes: ExtractedNode[])` — batch insert via prepared statement + transaction (chunks of 1000)
- `addEdges(edges: ExtractedEdge[])` — batch insert via prepared statement + transaction
- `getNode(id)`, `getNodeByName(type, name)`, `getNodesByFile(filePath)`, `getNodesByType(type)`
- `getEdges(sourceId?, targetId?, type?)` — flexible edge query
- `getDependents(nodeId)` — all nodes with incoming edges
- `getDependencies(nodeId)` — all nodes with outgoing edges
- `updateNodeMetadata(id, updates)` — for computed properties (risk_score, feature_cluster, etc.)
- `search(query)` — FTS5 search across name, qualified_name, file_path, feature_cluster
- `clearAll()` — for full rebuild
- `getStats()` — node/edge counts by type, language distribution
- Upsert semantics for nodes/edges (INSERT OR REPLACE on unique constraints)

**Patterns to follow:**
- better-sqlite3 `db.transaction()` for batch writes
- Prepared statements reused across calls
- WAL mode set immediately after open

**Test scenarios:**
- Create database, tables exist
- Insert node, retrieve by ID
- Insert edge, retrieve by source/target
- Batch insert 1000 nodes in single transaction
- FTS5 search finds node by partial name
- Upsert overwrites existing node without duplicate errors
- Hash function produces deterministic IDs
- Hash function produces different IDs for different inputs
- Stats query returns correct counts

**Verification:**
- Round-trip: insert node → get node → fields match
- Batch insert 5000 nodes completes in < 1 second

---

- [ ] **Unit 7a: Build Pipeline Orchestrator + Git Integration**

**Goal:** Wire walker → parser → extractor → graph store into `kodegraf build`. Add git temporal data. Implement `stats` and `doctor` commands.

**Requirements:** R3, R11, R27, R29, R30

**Dependencies:** Units 2-6

**Files:**
- Create: `src/extract/extractor.ts` (orchestrates: walk → parse → extract → store)
- Create: `src/extract/git.ts` (git log, blame, change frequency)
- Create: `src/commands/build.ts` (CLI command)
- Create: `src/commands/stats.ts` (CLI command)
- Create: `src/commands/doctor.ts` (CLI command)
- Test: `test/unit/extract/extractor.test.ts`
- Test: `test/unit/extract/git.test.ts`
- Test: `test/integration/build-basic.test.ts`

**Approach:**
- Build pipeline steps (sequential):
  1. Acquire file lock on `.kodegraf/graph.db.lock`
  2. Load config
  3. Clear existing graph (full rebuild in v1)
  4. Walk files → file list
  5. For each file: detect language → load grammar → parse → extract nodes + edges
  6. Batch write all nodes + edges to SQLite (transactions of 1000 rows)
  7. Git analysis: `git log --format="%H %ad" --follow` for change counts per file, `git log --diff-filter=A` for created_at. Spawn child process. Results written to node metadata.
  8. Write `build_meta`: timestamp, commit hash, graph_version, language stats
  9. Release file lock
- Git integration gracefully degrades: detect git availability with `git rev-parse --is-inside-work-tree`. If not available, skip steps 7, set temporal fields to current timestamp.
- Stats command: query graph for node/edge counts by type, language distribution, coverage %, hub files (top 5 by dependent count), boundary violations, circular deps, risk distribution.
- Doctor command: check config exists + valid, grammar WASMs loadable for detected languages, SQLite opens and schema version matches, git available.

**Patterns to follow:**
- `child_process.execSync` for git commands (CLI tool, synchronous is fine)
- File lock via `fs.writeFileSync` with `wx` flag (exclusive create) for simple advisory lock

**Test scenarios:**
- Full build on `minimal-ts` fixture produces correct node/edge counts
- Git integration extracts change counts from git log
- Build completes when git is unavailable (graceful degradation — temporal fields default)
- Build acquires and releases lock file
- Stats command shows correct summary after build
- Doctor reports correct grammar availability

**Verification:**
- `kodegraf build` on `minimal-ts` fixture succeeds end-to-end
- `kodegraf stats` shows correct counts
- `kodegraf doctor` passes all checks

---

- [ ] **Unit 7b: Post-Processing — Feature Detection, Risk, Coverage, Boundaries**

**Goal:** After basic build, compute feature clusters (Louvain), risk scores, test coverage mapping, circular dependency detection, and boundary violations. Write computed properties back to graph.

**Requirements:** R8, R9, R10, R12

**Dependencies:** Unit 7a (needs populated graph with raw nodes/edges)

**Files:**
- Create: `src/extract/features.ts` (build graphology DirectedGraph from SQLite edges, run Louvain, write clusters back)
- Create: `src/extract/coverage.ts` (test file ↔ source file mapping from config patterns)
- Create: `src/extract/risk.ts` (risk score computation)
- Create: `src/extract/boundaries.ts` (circular dep detection via DFS, boundary violation detection)
- Modify: `src/extract/extractor.ts` (call post-processing after basic extraction)
- Test: `test/unit/extract/features.test.ts`
- Test: `test/unit/extract/coverage.test.ts`
- Test: `test/unit/extract/risk.test.ts`
- Test: `test/unit/extract/boundaries.test.ts`
- Test: `test/integration/build-full.test.ts`

**Approach:**
- Feature detection:
  1. Query all `imports` edges from SQLite
  2. Build `graphology.DirectedGraph` with module nodes and import edges
  3. Run `louvain(graph, { resolution: 1.0 })` — returns `{nodeKey: communityId}` mapping
  4. Write `feature_cluster` to each module node in SQLite
  5. Auto-name clusters: pick the most common directory prefix or most-connected node's name
  6. Fall back to directory-based grouping when fewer than 10 modules (Louvain produces poor results on very small graphs)
- Coverage mapping: for each source file, apply config `test_mapping.patterns` to find corresponding test file. If test file exists, create `tests` edge.
- Risk score: for each node, compute `dependent_count * (change_count / max_change_count) * (1 - has_test)` normalized to 0.0-1.0
- Circular dependencies: DFS on import edges, track visited + recursion stack, report cycles
- Boundary violations: for each import edge, check if source and target are in different feature clusters. If so, check against `boundaries.allowed_cross_imports` config. Report violations.

**Patterns to follow:**
- graphology `DirectedGraph` populated from SQLite query results
- `louvain.assign(graph)` writes community attribute directly to nodes

**Test scenarios:**
- Louvain assigns distinct clusters to loosely-connected module groups in fixture
- Louvain falls back to directory grouping for <10 modules
- Risk score is 0 for untouched, well-tested files
- Risk score is high for frequently-changed hub files without tests
- Coverage mapping matches test files to source files per config patterns
- Coverage reports files with no matching test
- Circular dependency detection finds known cycle in fixture
- Circular dependency detection handles DAGs (no false positives)
- Boundary violation detected when fixture has cross-cluster import not in allowed list
- Boundary violation NOT reported for allowed cross-imports

**Verification:**
- After full build, `kodegraf stats` shows feature clusters, risk distribution, coverage %
- `kodegraf boundaries` reports expected violations
- `kodegraf cycles` reports expected cycles

---

- [ ] **Unit 8: Obsidian Vault Generator**

**Goal:** Generate complete Obsidian vault from graph with all templates, backlinks, frontmatter, and Mermaid diagrams.

**Requirements:** R13, R14, R15, R16

**Dependencies:** Unit 7

**Files:**
- Create: `src/vault/generator.ts` (orchestrates vault generation from graph)
- Create: `src/vault/templates/module.hbs`
- Create: `src/vault/templates/type.hbs`
- Create: `src/vault/templates/enum.hbs`
- Create: `src/vault/templates/model.hbs`
- Create: `src/vault/templates/route.hbs`
- Create: `src/vault/templates/feature.hbs`
- Create: `src/vault/templates/component.hbs`
- Create: `src/vault/templates/readme.hbs`
- Create: `src/vault/templates/architecture.hbs`
- Create: `src/vault/templates/hub-files.hbs`
- Create: `src/vault/templates/recent-changes.hbs`
- Create: `src/vault/templates/coverage-map.hbs`
- Create: `src/vault/templates/gaps.hbs`
- Create: `src/vault/backlinks.ts` (resolve `[[wiki-links]]`)
- Create: `src/vault/slug.ts` (file path → vault slug)
- Create: `src/utils/logger.ts` (structured logging with levels + colors)
- Create: `src/utils/spinner.ts` (ora wrapper for long ops)
- Test: `test/unit/vault/generator.test.ts`
- Test: `test/unit/vault/backlinks.test.ts`
- Test: `test/unit/vault/slug.test.ts`
- Test: `test/integration/vault.test.ts`

**Approach:**
- Vault structure matches PRD Section 7: `modules/`, `types/`, `enums/`, `models/`, `endpoints/`, `components/`, `features/`, `commands/`, `tests/`
- Templates use Handlebars with helpers for: risk badge (HIGH/MEDIUM/LOW), backlink formatting, Mermaid block generation
- Backlink resolution: scan all generated markdown for `[[...]]` references, ensure target files exist, qualify ambiguous names
- Slug convention: `src/lib/auth.server.ts` → `src-lib-auth.server.ts` (dashes for path separators)
- Frontmatter includes all Obsidian graph view metadata: type, risk_score, layer, feature
- Mermaid diagrams: generated for each feature card (module dependency graph) and for `architecture.md` (cross-feature graph)
- README.md: project stats, quick links to features, health indicators
- Generator queries graph for all data, then renders templates in batch

**Patterns to follow:**
- Handlebars `registerHelper` for custom formatting
- PRD Section 7 template examples as reference implementations

**Test scenarios:**
- Module card generated with correct exports table
- Enum card lists all valid values
- Feature card includes all member modules
- Backlinks resolve to correct target files
- Ambiguous names get qualified (e.g., `[[User (model)]]` vs `[[User (type)]]`)
- Frontmatter contains all required fields
- Mermaid diagram syntax is valid
- README contains correct stats
- Vault directory structure matches spec
- Slugs handle special characters (dots, underscores) correctly

**Verification:**
- `kodegraf build` on fixture → vault opens in Obsidian without broken links
- Vault file count matches expected (one per node type instance + index files)

---

### Phase 2: Query + Check (Week 3-4)

- [ ] **Unit 9: Query Engine + All Query Commands**

**Goal:** Natural language query parsing, FTS5 search, graph traversal (BFS/DFS), and all query CLI commands with colored terminal output.

**Requirements:** R17, R18, R19, R20

**Dependencies:** Unit 7 (needs populated graph)

**Files:**
- Create: `src/query/engine.ts` (query parser, classifier, executor)
- Create: `src/query/patterns.ts` (pattern matching rules for query classification)
- Create: `src/query/traversal.ts` (BFS/DFS for impact analysis, dependency trees)
- Create: `src/query/search.ts` (FTS5 full-text search wrapper)
- Create: `src/utils/fuzzy.ts` (fuzzy matching for symbol resolution)
- Create: `src/utils/table.ts` (terminal table formatting)
- Create: `src/commands/query.ts`
- Create: `src/commands/find.ts`
- Create: `src/commands/deps.ts`
- Create: `src/commands/dependents.ts`
- Create: `src/commands/impact.ts`
- Create: `src/commands/boundaries.ts`
- Create: `src/commands/hubs.ts`
- Create: `src/commands/cycles.ts`
- Create: `src/commands/layers.ts`
- Create: `src/commands/gaps.ts`
- Create: `src/commands/coverage.ts`
- Create: `src/commands/recent.ts`
- Create: `src/commands/hotspots.ts`
- Create: `src/commands/stale.ts`
- Test: `test/unit/query/engine.test.ts`
- Test: `test/unit/query/patterns.test.ts`
- Test: `test/unit/query/traversal.test.ts`
- Test: `test/unit/utils/fuzzy.test.ts`
- Test: `test/integration/query.test.ts`

**Approach:**
- Query classification: tokenize input, match against patterns ("depends on X" → dependents query, "what uses X" → dependents, "endpoints for X" → route query, "valid values for X" → enum query, etc.)
- Fuzzy resolution: match query terms against node names using substring + Levenshtein distance. Rank by match quality.
- Traversal: BFS for `impact` (transitive dependents), DFS for `cycles`, direct SQL for `deps`/`dependents`
- All commands support `--json` (JSON output) and `--quiet` (minimal output) flags via shared output formatter
- `deps --tree` renders as indented tree view
- `hotspots` shows sparkline-style frequency indicators
- Colors: chalk for red (errors/risk), yellow (warnings), green (passing), blue (info)

**Test scenarios:**
- "what depends on auth" → classified as dependents query → returns correct files
- "valid values for UserRole" → classified as enum query → returns enum values
- "endpoints for billing" → classified as route query → returns routes
- FTS5 search for partial name returns ranked results
- Fuzzy match resolves "auth" to "auth.server.ts"
- Impact analysis follows transitive deps correctly
- Cycle detection finds known circular dependency
- `--json` flag outputs valid JSON for every command
- `--quiet` flag outputs minimal text

**Verification:**
- All query commands work on populated graph from fixture build
- Query response time < 200ms on fixture

---

- [ ] **Unit 10: Validation Engine (DiffGuard)**

**Goal:** All 12 check types, diff mode, fix suggestions, and terminal/CI/JSON reporters.

**Requirements:** R21, R22, R23, R24, R25

**Dependencies:** Unit 7 (needs populated graph), Unit 4 (needs tree-sitter for parsing checked files)

**Files:**
- Create: `src/check/checker.ts` (orchestrator: parse file → run checks → collect results)
- Create: `src/check/diff.ts` (git diff parsing, hunk extraction, changed-line filtering)
- Create: `src/check/checks/import-exists.ts`
- Create: `src/check/checks/export-exists.ts`
- Create: `src/check/checks/model-name.ts`
- Create: `src/check/checks/enum-value.ts`
- Create: `src/check/checks/fn-signature.ts`
- Create: `src/check/checks/fn-exists.ts`
- Create: `src/check/checks/type-field.ts`
- Create: `src/check/checks/boundary.ts`
- Create: `src/check/checks/test-exists.ts`
- Create: `src/check/checks/env-var.ts`
- Create: `src/check/checks/deprecated.ts`
- Create: `src/check/checks/route-handler.ts`
- Create: `src/check/reporter.ts` (terminal, CI annotation, JSON formatters)
- Create: `src/check/fixer.ts` (fuzzy-match fix suggestions)
- Create: `src/commands/check.ts` (CLI command with --diff, --ci, --fix, --quiet, --json flags)
- Test: `test/unit/check/checks/import-exists.test.ts`
- Test: `test/unit/check/checks/export-exists.test.ts`
- Test: `test/unit/check/checks/model-name.test.ts`
- Test: `test/unit/check/checks/enum-value.test.ts`
- Test: `test/unit/check/checks/fn-signature.test.ts`
- Test: `test/unit/check/checks/fn-exists.test.ts`
- Test: `test/unit/check/checks/type-field.test.ts`
- Test: `test/unit/check/checks/boundary.test.ts`
- Test: `test/unit/check/diff.test.ts`
- Test: `test/unit/check/fixer.test.ts`
- Test: `test/integration/check.test.ts`
- Create: `test/fixtures/hallucinated/` (files with known hallucination errors for testing)

**Approach:**
- Each check type is a module with `check(ast, graph, config) → CheckResult[]`
- Checker orchestrator: parse file with tree-sitter, run all applicable checks, aggregate results
- Diff mode: parse `git diff` output, extract hunks with line ranges, filter check results to only report issues on changed lines
- CI mode: format results as `::error file={path},line={line}::{message}` for GitHub Actions annotations. Exit code 1 if any errors.
- Fix suggestions: for each failure, fuzzy-match the incorrect value against known correct values in the graph. Output as human-readable suggestion.
- Severity configurable per check type via config `check.severity`
- Ignore patterns from config `check.ignore`

**Patterns to follow:**
- Each check is a pure function: AST + graph → results (easy to test)
- Reporter pattern: shared interface with terminal/CI/JSON implementations

**Test scenarios:**
- `import-exists`: detects import of non-existent file, passes for valid import
- `export-exists`: detects import of non-exported symbol, passes for exported symbol
- `model-name`: detects `db.preference` when model is `userPreference`, suggests correct name
- `enum-value`: detects `UserRole.USER` when valid values are ADMIN/MEMBER/VIEWER
- `fn-signature`: detects wrong param count in function call
- `fn-exists`: detects call to non-existent function
- `type-field`: detects access to non-existent field on type
- `boundary`: detects cross-feature import not in allowed list
- `test-exists`: reports missing test for source file
- Diff mode: only reports errors on changed lines, not pre-existing issues
- CI mode: outputs GitHub Actions annotation format
- Fix suggestions: "Did you mean 'userPreference'?" for model-name error
- Configurable severity: check marked as "info" doesn't fail CI
- Zero false positives on valid code in fixture

**Verification:**
- `kodegraf check test/fixtures/hallucinated/bad-import.ts` catches all planted errors
- `kodegraf check test/fixtures/minimal-ts/src/auth.ts` reports zero errors (valid code)
- CI mode exit code is 1 for errors, 0 for clean

---

### Phase 3: CI + More Languages (Week 5-6)

- [ ] **Unit 11: Incremental Sync + CI Integration**

**Goal:** `kodegraf sync` for incremental updates. CI workflow documentation. Pre/post-commit hook support.

**Requirements:** R28, R37, R38, R39

**Dependencies:** Unit 10

**Files:**
- Create: `src/commands/sync.ts` (incremental sync command)
- Create: `src/extract/incremental.ts` (diff-based selective re-parse)
- Create: `docs/ci-integration.md` (GitHub Action example)
- Create: `docs/getting-started.md`
- Test: `test/unit/extract/incremental.test.ts`
- Test: `test/integration/sync.test.ts`

**Approach:**
- Sync: `git diff --name-only` since last build commit (stored in `build_meta`). For each changed file: re-parse and upsert nodes/edges. For deleted files: remove nodes and their edges. Recompute features, risk, coverage for affected nodes only.
- If no git available, fall back to mtime comparison against `build_meta.last_build_time`
- CI docs: provide copy-paste GitHub Action YAML, explain caching strategy (cache `.kodegraf/graph.db` as artifact)
- Hook docs: provide husky pre-commit and post-commit hook examples

**Test scenarios:**
- Sync after adding a new file: new nodes appear in graph
- Sync after deleting a file: nodes and edges removed
- Sync after modifying a file: nodes updated, old edges removed, new edges added
- Sync is faster than full build (verify by timing)
- Sync without git falls back to mtime
- Sync records new commit hash in build_meta

**Verification:**
- Modify fixture file → `kodegraf sync` → graph reflects changes → `kodegraf check` validates correctly

---

- [ ] **Unit 12: Python Extractor**

**Goal:** Parse Python files using tree-sitter and extract functions, classes, imports, decorators (including FastAPI/Flask route decorators).

**Requirements:** R2

**Dependencies:** Unit 4 (tree-sitter), Unit 6 (graph store)

**Files:**
- Create: `src/extract/parsers/python.ts` (Python AST → nodes + edges)
- Create: `test/unit/extract/parsers/python.test.ts`
- Create: `test/fixtures/python-fastapi/` (Python fixture with FastAPI routes, Pydantic models)

**Approach:**
- Extract per PRD Section 6 Python extraction table:
  - `function_definition` → function node (name, params with type hints, return annotation, decorators)
  - `class_definition` → type node (name, methods, base classes → extends edge)
  - `import_statement` / `import_from_statement` → imports edge
  - `decorated_definition` with `@app.route`, `@app.get`, `@app.post` etc. → route node (FastAPI/Flask)
- Visibility: functions starting with `_` = private, otherwise public
- Detect `@dataclass` decorated classes as type nodes with typed fields

**Test scenarios:**
- Extracts function with type hints
- Extracts class with methods and base classes
- Extracts import statement and from-import
- Extracts FastAPI route from `@app.get("/path")` decorator
- Extracts Flask route from `@app.route("/path", methods=["POST"])`
- Extracts dataclass fields
- Handles `__init__` method params as class constructor

**Verification:**
- Parse Python fixture → correct node/edge counts
- Route nodes have correct HTTP method and path

---

- [ ] **Unit 13: Plugin System + Framework Detection + Heuristic Extractor**

**Goal:** Plugin loader, built-in plugins (Remix, Next.js, Prisma, Express), heuristic regex extractor, and framework-specific extraction.

**Requirements:** R7, R33, R34, R35, R36

**Dependencies:** Unit 5 (TS extractor), Unit 7 (build pipeline)

**Files:**
- Create: `src/plugins/loader.ts` (plugin discovery from config + node_modules)
- Create: `src/plugins/registry.ts` (built-in plugin registry)
- Create: `src/plugins/types.ts` (plugin interface: Extractor, Checker, VaultTemplate)
- Create: `src/extract/heuristic.ts` (config-driven regex pattern extraction)
- Create: `src/extract/framework-detect.ts` (tiered framework detection)
- Create: `plugins/kodegraf-plugin-remix/index.ts`
- Create: `plugins/kodegraf-plugin-nextjs/index.ts`
- Create: `plugins/kodegraf-plugin-prisma/index.ts`
- Create: `plugins/kodegraf-plugin-express/index.ts`
- Test: `test/unit/plugins/loader.test.ts`
- Test: `test/unit/extract/heuristic.test.ts`
- Test: `test/unit/extract/framework-detect.test.ts`
- Test: `test/unit/plugins/remix.test.ts`
- Test: `test/unit/plugins/prisma.test.ts`
- Create: `test/fixtures/remix-app/` (Remix routes + Prisma models)

**Approach:**
- Plugin interface as TypeScript types: `KodegrafPlugin { extractors?, checkers?, vault_templates? }`
- Loader: resolve plugin paths from config `plugins` array (npm package name or local path). Import dynamically. Validate against interface.
- Built-in plugins auto-registered when framework detected:
  - Remix: extract routes from `app/routes/` file naming + `loader`/`action` exports
  - Next.js: extract routes from `app/api/**/route.ts` + named exports (GET, POST)
  - Prisma: parse `prisma/schema.prisma` for models, enums, relations using line-by-line regex parsing (no tree-sitter — `tree-sitter-wasms` does not include a Prisma grammar, and the standalone `tree-sitter-prisma` package is native-only with no WASM build). Prisma schema syntax is regular enough for reliable regex extraction.
  - Express: detect `app.get('/path', handler)` patterns via tree-sitter call expression analysis
- Heuristic extractor: process `cross_language_edges` config entries. For each, apply regex to file contents, create nodes/edges from capture groups.
- Framework detection: reuse tiered detection from Unit 2 init command, but also used at build time to auto-enable built-in plugins.

**Test scenarios:**
- Plugin loader discovers and loads a valid plugin from file path
- Plugin loader rejects plugin missing required interface
- Remix plugin extracts GET/POST routes from file naming convention
- Prisma plugin extracts models, enums, and relations
- Express plugin extracts routes from `app.get()` patterns
- Heuristic extractor creates nodes from regex matches
- Framework auto-detection enables correct built-in plugins
- Custom plugin's extractor runs during build and adds nodes to graph

**Verification:**
- Build on `remix-app` fixture → route nodes and model nodes appear in graph
- Plugin errors are caught and logged without crashing build

---

### Phase 4: Validate + Polish (Week 7-8)

- [ ] **Unit 14: Export Commands + CLAUDE.md Generation**

**Goal:** All export formats: `--obsidian`, `--json`, `--mermaid`, `--csv`, `--claude-md`, `--agents-md`.

**Requirements:** R31

**Dependencies:** Unit 8 (vault generator), Unit 7 (graph)

**Files:**
- Create: `src/commands/export.ts` (export command with format flags)
- Create: `src/export/json.ts` (full graph as JSON, matching PRD Section 5 format)
- Create: `src/export/mermaid.ts` (architecture as Mermaid diagram)
- Create: `src/export/csv.ts` (nodes and edges as CSV)
- Create: `src/export/claude-md.ts` (minimal pointer-based CLAUDE.md)
- Create: `src/export/agents-md.ts` (minimal AGENTS.md)
- Test: `test/unit/export/json.test.ts`
- Test: `test/unit/export/mermaid.test.ts`
- Test: `test/unit/export/claude-md.test.ts`

**Approach:**
- JSON export matches PRD Section 5 `graph.json` format exactly
- Mermaid export: generate `graph TD` with nodes as modules, edges as dependency arrows. Group by feature cluster. Color by layer.
- CSV export: two files — `nodes.csv` and `edges.csv` with all columns
- CLAUDE.md: minimal pointer file (~50-100 tokens) listing hub files and common mistakes (from hallucinations table if populated, or from high-risk patterns)
- AGENTS.md: similar minimal format
- `--obsidian` delegates to vault generator (already built)

**Test scenarios:**
- JSON export produces valid JSON matching schema
- Mermaid export produces valid Mermaid syntax
- CSV export has correct column headers
- CLAUDE.md lists top 3 hub files and any known hallucination patterns
- Each export format works with `--output` path flag

**Verification:**
- `kodegraf export --json | jq .` succeeds
- `kodegraf export --mermaid` output renders in Mermaid live editor

---

- [ ] **Unit 15: LLM Validation Engine (Optional)**

**Goal:** `kodegraf validate` generates eval tasks from graph, sends to LLM, scores answers, stores hallucinations.

**Requirements:** R31 (validate feature from PRD Section 18)

**Dependencies:** Unit 7 (graph), Unit 8 (vault — for writing hallucination sections)

**Files:**
- Create: `src/validate/task-gen.ts` (generate eval tasks from graph nodes)
- Create: `src/validate/runner.ts` (send tasks to LLM API, collect responses)
- Create: `src/validate/scorer.ts` (deterministic scoring: exact match against graph truth)
- Create: `src/validate/reporter.ts` (accuracy report, comparison table)
- Create: `src/commands/validate.ts` (CLI command with `--provider`, `--model`, `--compare`)
- Test: `test/unit/validate/task-gen.test.ts`
- Test: `test/unit/validate/scorer.test.ts`

**Approach:**
- Task generation: for each function → "What params does X take?", for each enum → "What are valid values for X?", for each model → "What model handles X?"
- Runner: HTTP calls to Anthropic/OpenAI APIs. API key from env var only (never stored in config).
- Scorer: exact string match against graph truth. Partial credit for close matches.
- Hallucination logging: wrong answers stored in `hallucinations` table with provider, model, detected_at.
- Compare mode: run same tasks against multiple models, output comparison table.
- Vault update: regenerate hallucination sections in relevant vault files after validate run.

**Test scenarios:**
- Task generator produces correct expected answers from graph
- Scorer correctly identifies exact matches and mismatches
- Hallucination stored in database with correct metadata
- Compare mode outputs formatted comparison table
- Runner handles API errors gracefully (rate limits, auth failures)

**Verification:**
- `kodegraf validate --provider anthropic --model claude-sonnet-4-20250514` completes and produces accuracy report (requires API key)
- Hallucination data appears in vault files after validate

---

- [ ] **Unit 16: Performance Optimization + Edge Cases + Documentation**

**Goal:** Meet performance targets, handle edge cases, write documentation, prepare for npm publish.

**Requirements:** Performance criteria from origin, general polish

**Dependencies:** All previous units

**Files:**
- Modify: `src/extract/extractor.ts` (optimize hot paths)
- Modify: `src/core/graph.ts` (optimize queries)
- Create: `docs/configuration.md`
- Create: `docs/plugins.md`
- Create: `docs/architecture.md`
- Create: `CONTRIBUTING.md`
- Create: `CHANGELOG.md`
- Modify: `README.md` (full project README)
- Test: `test/integration/performance.test.ts`
- Create: `test/fixtures/edge-cases/` (circular deps, re-exports, barrel files, dynamic imports)

**Approach:**
- Benchmark `kodegraf build` on 1K-file fixture. If >10s, profile and optimize:
  - Ensure batch SQLite writes use transactions
  - Reduce redundant graph queries during post-processing
  - Consider worker_threads for parsing if single-threaded is the bottleneck
- Edge cases to handle:
  - Circular imports (already detected, ensure they don't infinite-loop traversal)
  - Re-exports / barrel files (`export * from`)
  - Dynamic imports (`import()`)
  - Files with syntax errors (skip, log warning)
  - Empty files
  - Files with no exports
  - Mixed TS/JS projects
- Documentation: Getting Started, Configuration reference, Plugin authoring guide, CI integration guide, Architecture overview
- README: pitch, quick start, feature list, CLI reference, badges

**Test scenarios:**
- Build on 1K-file fixture completes in <10s
- Circular imports don't cause infinite loops
- Re-exports create correct transitive edges
- Files with syntax errors are skipped with warning
- Dynamic imports are noted but don't create false edges

**Verification:**
- All performance targets from origin document met
- `npm pack` produces a clean distributable package
- `npx kodegraf --help` works from a fresh install

## System-Wide Impact

- **Interaction graph:** CLI entry point dispatches to commands. Commands share graph store and config. Build pipeline is the critical path — all other commands depend on a populated graph. If graph.db doesn't exist, all commands except `init`, `build`, and `doctor` should error with "No graph found. Run `kodegraf build` first."
- **Error propagation:** Parse errors on individual files should never crash the build. Each file processes independently. Errors collected and reported in summary. SQLite transactions ensure partial builds don't corrupt the graph. Git failures (not in a repo, git not installed) disable temporal features but don't block the build.
- **State lifecycle risks:**
  - `graph.db` is the single source of truth. Full rebuild (`kodegraf build`) clears and rebuilds entirely (drop + recreate, not incremental).
  - Incremental sync (`kodegraf sync`) must handle three cases correctly: (1) new files → insert nodes/edges, (2) modified files → delete old nodes/edges for that file, re-extract and insert, (3) deleted files → remove all nodes and edges originating from that file. Failure to handle case 3 causes phantom nodes.
  - Computed properties (feature clusters, risk scores, coverage mapping) must be recomputed after any sync, not just after full builds. A file deletion could change feature cluster boundaries.
- **Concurrent access:** WAL mode allows concurrent reads during a write, so `kodegraf query` can run while `kodegraf build` is in progress. However, two concurrent writes (e.g., two `kodegraf build` processes) will cause SQLite BUSY errors. Mitigation: acquire an exclusive file lock on `.kodegraf/graph.db.lock` at the start of any write operation (build, sync). Read-only commands do not need the lock.
- **Schema versioning:** `graph_version` in `build_meta` tracks schema compatibility. On open, if version doesn't match current code's expected version, all commands except `build` and `doctor` should error with "Graph schema outdated. Run `kodegraf build` to rebuild." No migration system in v1.
- **API surface parity:** Every CLI command that outputs text also supports `--json` and `--quiet`. This is the contract for machine consumption. `--json` output must be stable across minor versions (additions OK, removals/renames are breaking).
- **Integration coverage:** End-to-end tests on fixture codebases are critical. Unit tests per extractor/check are necessary but not sufficient — the pipeline integration is where bugs hide. Key integration test: build → modify fixture → sync → verify graph reflects changes → check → verify no false positives.

## Risks & Dependencies

- **tree-sitter AST node types:** The exact `.type` strings for tree-sitter nodes may differ from what the PRD assumes. Must verify against actual `web-tree-sitter` output during Unit 5 implementation. Mitigation: build comprehensive test fixtures and validate extraction against expected output.
- **`tree-sitter-wasms` coverage:** Verified — includes TypeScript, TSX, JavaScript, and Python. Does NOT include Prisma. Mitigation: Prisma plugin uses regex-based parsing (decision documented in Key Technical Decisions). TSX files must use `tree-sitter-tsx` grammar, not `tree-sitter-typescript` — the extractor must detect `.tsx` files and load the correct grammar.
- **better-sqlite3 on unusual platforms:** While prebuilt binaries cover major platforms, users on niche architectures (e.g., Linux ARM32) will need a C++ toolchain. Mitigation: document in README, suggest Node.js LTS for best compatibility.
- **Louvain on small graphs:** Louvain may produce poor clusters on very small codebases (< 10 files). Mitigation: fall back to directory-based grouping when fewer than 10 modules exist.
- **Performance at 10K files:** Single-threaded parsing may be slow for large codebases. Mitigation: benchmark in Phase 4, add worker_threads if needed.

## Documentation / Operational Notes

- **npm publish:** Configure `package.json` with `"files"` whitelist to exclude test fixtures, docs, and source from the published package. Include compiled `dist/`, `bin/`, vault `templates/`, and grammar references.
- **README structure:** Pitch → Quick start → Features → CLI reference → Configuration → Plugins → CI → Contributing → License
- **Versioning:** Semantic versioning. Phase 1 = v0.1.0, Phase 2 = v0.2.0, Phase 3 = v0.3.0, Phase 4 = v1.0.0.

## Sources & References

- **Origin document:** [docs/brainstorms/2026-03-28-kodegraf-v1-requirements.md](docs/brainstorms/2026-03-28-kodegraf-v1-requirements.md)
- **Full PRD:** [docs/PRD.md](docs/PRD.md)
- Related: web-tree-sitter docs, better-sqlite3 performance docs, graphology Louvain docs, Vercel framework detection source
