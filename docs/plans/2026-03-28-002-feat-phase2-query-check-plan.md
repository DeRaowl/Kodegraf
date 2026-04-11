---
title: "feat: Phase 2 — Query Engine + DiffGuard Validation"
type: feat
status: active
date: 2026-03-28
origin: docs/brainstorms/2026-03-28-kodegraf-v1-requirements.md
deepened: 2026-03-28
---

# feat: Phase 2 — Query Engine + DiffGuard Validation

## Overview

Add two subsystems to Kodegraf: (1) a CLI query engine that answers questions about the codebase graph instantly with zero LLM calls, and (2) a validation engine (DiffGuard) that checks code against the knowledge graph to catch AI hallucinations — wrong function names, invalid enum values, non-existent imports.

## Problem Frame

Phase 1 builds the knowledge graph and generates an Obsidian vault. But the graph is currently read-only — developers can't query it from the terminal, and Claude's output isn't validated against it. Phase 2 makes the graph actionable: query it instantly, and use it to catch AI hallucinations before they become bugs. (see origin: docs/brainstorms/2026-03-28-kodegraf-v1-requirements.md)

## Requirements Trace

From origin document R17-R25:

**Query Engine (R17-R20):**
- R17. Natural language query parsing with pattern classification and fuzzy symbol resolution
- R18. All query commands: `query`, `find`, `deps`, `dependents`, `impact`, `boundaries`, `hubs`, `cycles`, `layers`, `gaps`, `coverage`, `recent`, `hotspots`, `stale`
- R19. Full-text search via SQLite FTS5
- R20. Colored terminal output with tables, tree views. Every command supports `--json` and `--quiet`

**Validation Engine (R21-R25):**
- R21. All check types: import-exists, export-exists, model-name, enum-value, fn-signature, fn-exists, type-field, boundary, test-exists, env-var-defined, deprecated, route-handler
- R22. Diff mode: parse git diff, check only changed lines
- R23. CI mode: exit code 0/1, GitHub Actions annotations format
- R24. Fix suggestions: fuzzy-matched corrections, output as human-readable text
- R25. Configurable severity per check type and file-level ignore patterns

## Scope Boundaries

- Query engine does NOT use LLMs — pure graph traversal and FTS5
- Check system validates against the existing graph — it does NOT rebuild the graph
- Fix suggestions are displayed, NOT auto-applied
- No PR comment posting in Phase 2 (that's Phase 3 CI integration)
- Only TypeScript/JavaScript files can be checked (Python comes in Phase 3)

## Context & Research

### Relevant Code and Patterns

- `src/core/graph.ts` — Graph class with `search()`, `getDependents()`, `getDependencies()`, `getNodesByType()`, `getEdges()`, `getNodeByName()`. Returns `NodeRow` and `EdgeRow` types.
- `src/extract/boundaries.ts` — `detectCircularDeps()` and `detectBoundaryViolations()` already implemented. Query commands should call these directly.
- `src/commands/build.ts` / `src/commands/stats.ts` — CLI command pattern: export `*Action()` function, import in `src/cli.ts`, resolve `projectRoot` from cwd.
- `src/extract/tree-sitter.ts` — `TreeSitterParser` class for re-parsing single files during checks.
- `src/extract/parsers/typescript.ts` — `extractTypeScript()` returns `{ nodes, edges }` with metadata about params, fields, enum members.
- `src/core/config.ts` — `CheckSeverityConfig` with all 11 check type severities. `config.check.ignore` for file-level ignore patterns.
- `src/utils/hash.ts` — `generateNodeId(type, qualifiedName)` for looking up nodes.
- `src/extract/git.ts` — `getFileChangeCounts()`, `getFileLastModified()` for temporal queries.

### Institutional Learnings

- Edge filtering in `extractor.ts` skips edges with dangling references — checks should account for this (some import edges may not exist in the graph even though the import statement exists in code)

## Key Technical Decisions

- **Query classification via pattern matching, not NLP:** Simple keyword/regex patterns ("depends on X", "what uses X", "valid values for X") are sufficient for v1. No NLP library needed. Classification is a switch on matched pattern → query type → graph traversal method.

- **Fuzzy matching via substring + Levenshtein:** For resolving "auth" to "src/auth.ts::requireAuth". Use simple substring first, fall back to Levenshtein distance for typo correction. No external fuzzy library needed — implement in ~30 lines.

- **Each check is a pure function:** `(graph: Graph, filePath: string, ast: Tree, source: string, config: KodegrafConfig) => CheckResult[]`. Easy to test in isolation, easy to add new checks later.

- **Diff mode parses git diff output directly:** Use `git diff --unified=0` to get changed line ranges per file. Filter check results to only include violations on changed lines. No git library needed — parse the unified diff format.

- **CI annotations via stdout formatting:** GitHub Actions annotations are just specially formatted `console.log()` calls: `::error file={path},line={line}::{message}`. No GitHub API needed.

- **Shared output formatter for all commands:** A single formatter module handles terminal (chalk colors + tables), JSON, and quiet modes. Every command delegates to it.

- **Stale graph warning:** Query and check commands compare `build_meta.last_build_time` against current time. If the graph is older than 1 hour, print a warning: "Graph is X hours old. Run `kodegraf build` or `kodegraf sync` to refresh." This is a warning only — commands still execute. The threshold is not configurable in v1.

- **Import path normalization for checks:** Both the extractor and checker must normalize import paths identically. The extractor's `resolveImportSource()` function (in `src/extract/parsers/typescript.ts`) strips extensions and resolves relative paths. The checker must import and reuse this exact function rather than reimplementing resolution. This eliminates the path mismatch risk.

## Open Questions

### Resolved During Planning

- **How to handle import path resolution for checks:** Import paths like `'./models'` are stored as edges with resolved target qualified names. The `import-exists` check should verify the edge's target node exists in the graph, not re-resolve the path.
- **How to handle checks on files not in the graph:** If `kodegraf check somefile.ts` is run on a file that wasn't included in the last build, re-parse it on the fly and check its imports/calls against the existing graph.

### Deferred to Implementation

- FTS5 tokenizer choice (unicode61 vs porter) — test query quality during implementation
- Exact Levenshtein distance threshold for "did you mean" suggestions — tune during implementation
- Whether `hotspots` sparklines use unicode block chars or ASCII — decide during formatter implementation

## Implementation Units

### Query Engine

- [ ] **Unit 1: Output Formatter + Shared Utilities**

**Goal:** Shared output formatting for all commands — terminal (colors, tables), JSON, quiet modes. Fuzzy matching utility.

**Requirements:** R20

**Dependencies:** None

**Files:**
- Create: `src/utils/formatter.ts` (output modes: terminal/json/quiet, table rendering, tree rendering)
- Create: `src/utils/fuzzy.ts` (substring match + Levenshtein distance for symbol resolution)
- Test: `test/unit/utils/formatter.test.ts`
- Test: `test/unit/utils/fuzzy.test.ts`

**Approach:**
- Formatter takes `{ json?: boolean; quiet?: boolean }` options and provides methods: `table(headers, rows)`, `tree(root, children)`, `heading(text)`, `success(text)`, `warning(text)`, `error(text)`, `raw(data)` for JSON mode
- Fuzzy match: `fuzzyMatch(query: string, candidates: string[]): { match: string; score: number }[]`. Score by: exact match (1.0) > starts-with (0.9) > substring (0.7) > Levenshtein distance < 3 (0.5)
- Chalk for colors in terminal mode, plain text in quiet mode, JSON object in json mode

**Patterns to follow:**
- `src/utils/logger.ts` for chalk usage pattern

**Test scenarios:**
- Table renders with aligned columns
- JSON mode outputs valid JSON
- Quiet mode outputs minimal text
- Fuzzy match finds "auth" → "src/auth.ts::requireAuth" with high score
- Fuzzy match handles typos: "requreAuth" → "requireAuth"
- Fuzzy match returns empty for completely unrelated queries

**Verification:**
- Formatter produces correct output in all three modes
- Fuzzy match resolves partial names against real fixture node names

---

- [ ] **Unit 2a: Query Engine Core + find, deps, dependents**

**Goal:** Shared query engine infrastructure (graph loading, target resolution, stale warning) and the three most fundamental query commands.

**Requirements:** R17, R18, R19

**Dependencies:** Unit 1

**Files:**
- Create: `src/query/engine.ts` (shared helpers: loadGraphForQuery, resolveTarget, checkStaleness)
- Create: `src/commands/find.ts`
- Create: `src/commands/deps.ts`
- Create: `src/commands/dependents.ts`
- Modify: `src/cli.ts` (wire find, deps, dependents)
- Test: `test/unit/query/engine.test.ts`
- Test: `test/integration/query-core.test.ts`

**Approach:**
- `loadGraphForQuery(projectRoot)`: opens graph.db, checks it exists, checks stale (>1h since last build → warning), returns Graph instance
- `resolveTarget(graph, query)`: fuzzy-match query against node names/paths/features, return best match or throw with "did you mean?" suggestions
- `find <name>`: FTS5 search + fuzzy match on name, return matching nodes with metadata
- `deps <target>`: resolve target → `graph.getDependencies()` → format as table
- `dependents <target>`: resolve target → `graph.getDependents()` → format as table

**Patterns to follow:**
- `src/commands/stats.ts` for command structure pattern
- `src/core/graph.ts` getDependents/getDependencies

**Test scenarios:**
- `find requireAuth` returns the function node
- `deps src/billing.ts` shows auth.ts as a dependency (via import edge)
- `dependents src/auth.ts` shows files that import auth
- Target not found: "did you mean?" with closest matches
- Stale graph (>1h) prints warning but still executes
- `--json` outputs valid JSON for each command

**Verification:**
- All 3 commands work on built graph from minimal-ts fixture
- Each supports `--json` and `--quiet`

---

- [ ] **Unit 2b: impact, hubs, gaps commands**

**Goal:** Transitive impact analysis, hub file detection, and test coverage gap reporting.

**Requirements:** R18

**Dependencies:** Unit 2a

**Files:**
- Create: `src/query/traversal.ts` (BFS for transitive impact analysis)
- Create: `src/commands/impact.ts`
- Create: `src/commands/hubs.ts`
- Create: `src/commands/gaps.ts`
- Modify: `src/cli.ts` (wire impact, hubs, gaps)
- Test: `test/unit/query/traversal.test.ts`
- Test: `test/integration/query-analysis.test.ts`

**Approach:**
- `impact <target>`: BFS from target following incoming edges (who depends on this, transitively). Track depth per node. Cap at max depth 10. Output as indented tree showing the dependency chain.
- `hubs`: query all module nodes, count incoming edges per module, sort descending, show top 10 with dependent count and risk score
- `gaps`: query all module nodes, filter to those without a `tests` edge, sort by risk score descending (highest-risk untested files first)
- BFS traversal: start from target node, follow `imports` edges in reverse (who imports this module), collect all reachable nodes with their depth

**Patterns to follow:**
- `src/extract/boundaries.ts` for DFS graph traversal pattern (adapt to BFS)

**Test scenarios:**
- `impact src/auth.ts` shows transitive chain: auth → billing → dashboard (if billing imports auth, dashboard imports billing)
- `impact` on a leaf node with no dependents returns just the node itself
- `hubs` returns modules sorted by dependent count
- `gaps` returns modules without test coverage, highest risk first
- `--json` outputs valid JSON

**Verification:**
- BFS traversal correctly follows transitive dependency chains
- All 3 commands work on fixture graph

---

- [ ] **Unit 3: Architecture Query Commands (boundaries, cycles, layers, coverage, stale, recent, hotspots)**

**Goal:** Architecture analysis and temporal query commands.

**Requirements:** R18

**Dependencies:** Unit 2

**Files:**
- Create: `src/commands/boundaries.ts` (CLI wrapper around existing `detectBoundaryViolations`)
- Create: `src/commands/cycles.ts` (CLI wrapper around existing `detectCircularDeps`)
- Create: `src/commands/layers.ts`
- Create: `src/commands/coverage.ts`
- Create: `src/commands/recent.ts`
- Create: `src/commands/hotspots.ts`
- Create: `src/commands/stale.ts`
- Modify: `src/cli.ts` (wire remaining commands)
- Test: `test/integration/query-arch.test.ts`

**Approach:**
- `boundaries`: call `detectBoundaryViolations(graph, config)` → format violations
- `cycles`: call `detectCircularDeps(graph)` → format cycles as paths
- `layers`: group modules by `layer` field from config → show layer membership
- `coverage [feature]`: count modules with/without `tests` edges, optionally filter by feature cluster
- `recent`: query modules where `last_modified` is within `config.git.recent_window_days` → sort by date
- `hotspots`: query modules sorted by `change_count` descending → show top 10
- `stale`: query modules where `last_modified` is older than `config.git.stale_threshold_days` → list

**Patterns to follow:**
- `src/extract/boundaries.ts` already has cycle/violation detection — wrap in CLI
- `src/commands/stats.ts` for date formatting

**Test scenarios:**
- `boundaries` reports violations when cross-cluster imports exist
- `cycles` reports circular dependencies
- `layers` groups modules correctly by config layer patterns
- `recent` shows recently modified files
- `hotspots` shows most-changed files
- `stale` shows files not touched in 90+ days
- All commands support `--json` and `--quiet`

**Verification:**
- Architecture commands produce correct output on fixture graph

---

- [ ] **Unit 4: Natural Language Query Command**

**Goal:** `kodegraf query "<text>"` parses natural language, classifies intent, and dispatches to the right graph query.

**Requirements:** R17, R19

**Dependencies:** Units 2, 3

**Files:**
- Create: `src/query/patterns.ts` (pattern matching rules for query classification)
- Create: `src/query/classifier.ts` (tokenize → classify → dispatch)
- Modify: `src/commands/query.ts` (wire to classifier)
- Test: `test/unit/query/classifier.test.ts`
- Test: `test/unit/query/patterns.test.ts`

**Approach:**
- Classification patterns (regex-based):
  - "depends on X" / "what uses X" / "who uses X" → dependents query
  - "what does X use" / "X depends on" / "imports of X" → deps query
  - "endpoints for X" / "routes in X" / "API for X" → filter nodes by type=route + feature
  - "valid values for X" / "enum values of X" → find enum, return values from metadata
  - "what changed" / "recent" → recent query
  - "no tests" / "untested" / "coverage gaps" → gaps query
  - Default: FTS5 search across all nodes
- Tokenize: split on spaces, lowercase
- Resolve X: fuzzy match the subject term against node names/paths/features
- Dispatch: call the appropriate query function from Units 2-3
- Format: use shared formatter

**Patterns to follow:**
- Simple switch/if-else classification, not a parser combinator library

**Test scenarios:**
- "what depends on auth" → classified as dependents → returns correct files
- "valid values for UserRole" → classified as enum query → returns ADMIN, MEMBER, VIEWER
- "what changed recently" → classified as recent → returns recent files
- "untested files" → classified as gaps → returns uncovered files
- "requireAuth" (plain search) → FTS5 search → returns matching nodes
- Ambiguous query → falls back to FTS5 search

**Verification:**
- `kodegraf query "what depends on auth"` returns correct results on fixture
- `kodegraf query "valid values for UserRole"` returns enum values

---

### DiffGuard Validation Engine

- [ ] **Unit 5: Check Infrastructure + Core Checks (import-exists, export-exists, fn-exists)**

**Goal:** Check orchestrator, diff parser, reporter, and the three most important checks that catch AI hallucinations.

**Requirements:** R21, R22, R23, R25

**Dependencies:** Phase 1 complete (graph populated)

**Files:**
- Create: `src/check/checker.ts` (orchestrator: load file → parse → run checks → collect results)
- Create: `src/check/diff.ts` (parse `git diff --unified=0` output, extract changed line ranges per file)
- Create: `src/check/reporter.ts` (terminal, CI annotation, JSON formatters)
- Create: `src/check/types.ts` (CheckResult, CheckSeverity, CheckContext interfaces)
- Create: `src/check/checks/import-exists.ts`
- Create: `src/check/checks/export-exists.ts`
- Create: `src/check/checks/fn-exists.ts`
- Create: `src/commands/check.ts` (CLI command with --diff, --ci, --fix, --json, --quiet)
- Modify: `src/cli.ts` (wire check command)
- Test: `test/unit/check/checker.test.ts`
- Test: `test/unit/check/diff.test.ts`
- Test: `test/unit/check/checks/import-exists.test.ts`
- Test: `test/unit/check/checks/export-exists.test.ts`
- Test: `test/unit/check/checks/fn-exists.test.ts`
- Create: `test/fixtures/hallucinated/bad-imports.ts` (file with known bad imports for testing)

**Approach:**
- Checker orchestrator:
  1. Load graph from `.kodegraf/graph.db`
  2. If `--diff` flag: run `git diff --unified=0 <range>`, parse to get changed files + line ranges
  3. For each file to check: read source, parse with tree-sitter, extract nodes/edges
  4. Run all enabled checks (filtered by config severity != disabled)
  5. If diff mode: filter results to only violations on changed lines
  6. If `--ci`: format as GitHub Actions annotations, exit code 1 if errors
  7. If `--fix`: include "did you mean?" suggestions
  8. Report results via reporter

- `import-exists` check: for each import statement in the AST, verify the import source resolves to a module node in the graph
- `export-exists` check: for each named import `{ foo } from './bar'`, verify that `foo` is exported by the target module (check for a node with that name in the target file)
- `fn-exists` check: for each call expression to a simple identifier, verify a function node with that name exists in the graph

- Reporter formats:
  - Terminal: `PASS`/`FAIL`/`WARN` with colored output, file path, line number, message
  - CI: `::error file={path},line={line}::{message}` for GitHub Actions
  - JSON: `{ results: [{ check, severity, file, line, message, suggestion? }] }`

**Test scenarios:**
- `import-exists`: fails for `import { x } from './nonexistent'`
- `import-exists`: passes for valid imports
- `export-exists`: fails for `import { nonExistent } from './auth'` when auth doesn't export it
- `export-exists`: passes for valid named imports
- `fn-exists`: fails for call to `authenticate()` when only `requireAuth` exists
- Diff mode: only reports errors on changed lines
- CI mode: outputs `::error` format
- Severity config: check marked as "info" doesn't cause exit code 1
- Ignore patterns: files matching `config.check.ignore` are skipped

**Verification:**
- `kodegraf check test/fixtures/hallucinated/bad-imports.ts` catches all planted errors
- `kodegraf check test/fixtures/minimal-ts/src/auth.ts` reports zero errors
- `kodegraf check --ci` exits with code 1 for errors, 0 for clean

---

- [ ] **Unit 6: Remaining Checks (enum-value, model-name, fn-signature, type-field, boundary, test-exists, env-var, deprecated)**

**Goal:** Complete all 12 check types.

**Requirements:** R21, R24

**Dependencies:** Unit 5

**Files:**
- Create: `src/check/checks/enum-value.ts`
- Create: `src/check/checks/model-name.ts`
- Create: `src/check/checks/fn-signature.ts`
- Create: `src/check/checks/type-field.ts`
- Create: `src/check/checks/boundary.ts`
- Create: `src/check/checks/test-exists.ts`
- Create: `src/check/checks/env-var.ts`
- Create: `src/check/checks/deprecated.ts`
- Create: `src/check/checks/route-handler.ts`
- Create: `src/check/fixer.ts` (fuzzy-match fix suggestions for all check types)
- Modify: `src/check/checker.ts` (register new checks)
- Test: `test/unit/check/checks/enum-value.test.ts`
- Test: `test/unit/check/checks/model-name.test.ts`
- Test: `test/unit/check/checks/boundary.test.ts`
- Test: `test/unit/check/fixer.test.ts`
- Create: `test/fixtures/hallucinated/bad-enums.ts` (file using wrong enum values)
- Create: `test/fixtures/hallucinated/bad-calls.ts` (file calling wrong functions)

**Approach:**
- `enum-value`: find enum references in AST (e.g., `UserRole.USER`), verify value exists in enum's metadata.members
- `model-name`: find `db.<model>.<method>()` patterns, verify model name exists as a model node
- `fn-signature`: for function calls, compare arg count against function node's metadata.params length
- `type-field`: find property access on typed variables, verify field exists in type's metadata.fields
- `boundary`: reuse `detectBoundaryViolations` from `src/extract/boundaries.ts`, filter to the checked file
- `test-exists`: check if current file has a corresponding test file per config patterns
- `env-var`: find `process.env.X` patterns, verify X exists as an env_var node
- `deprecated`: check if any referenced symbol has `superseded_by` set
- `route-handler`: verify route handler functions exist
- Fixer: for each failed check, fuzzy-match the wrong value against known correct values and suggest the closest match

**Test scenarios:**
- `enum-value`: `UserRole.USER` fails, suggests `MEMBER` or `VIEWER`
- `model-name`: `db.preference.findUnique()` fails, suggests `userPreference`
- `fn-signature`: calling `requireAuth()` with 0 args when it needs 1 → warning
- `boundary`: cross-cluster import not in allowed list → warning
- `test-exists`: file without matching test → info
- Fixer suggests correct values with "Did you mean?" format

**Verification:**
- All 12 check types pass on valid code, fail on hallucinated code
- Fix suggestions are accurate and helpful
- `kodegraf check --fix` shows suggestions for all failures

## System-Wide Impact

- **CLI surface parity:** All 14 query commands + check command support `--json` and `--quiet` flags. This is the contract for machine consumption. `--json` output structure must be consistent across commands (always an object with a `results` array or similar).
- **Graph dependency:** All query and check commands require a populated graph. If `graph.db` doesn't exist, error with "No graph found. Run `kodegraf build` first." The shared `loadGraphForQuery()` helper in `src/query/engine.ts` handles this for all commands.
- **Stale graph handling:** If `build_meta.last_build_time` is older than 1 hour, print a warning to stderr (not stdout, so JSON output is unaffected). Commands still execute — staleness is informational, not blocking.
- **Check does not modify the graph:** The check system is read-only. It parses the target file fresh and compares against the existing graph. No writes to graph.db.
- **Check on files outside the graph:** If `kodegraf check somefile.ts` targets a file not in the graph (e.g., a newly created file), the checker still parses it and runs checks against the graph. Import-exists and export-exists checks work because they look up target modules in the graph. Function-exists checks work because they look up called functions in the graph. The file itself doesn't need to be in the graph — its references to other things do.
- **Diff mode uses git:** If git is unavailable and `--diff` is specified, error with clear message. Non-diff checks work without git.
- **Exit codes:** `kodegraf check` exits 0 if no errors (warnings/info OK), exits 1 if any error-severity checks fail. This is the CI contract. Query commands always exit 0 (they report results, not pass/fail).
- **Import path resolution consistency:** The checker reuses `resolveImportSource()` from `src/extract/parsers/typescript.ts` to ensure import paths are resolved identically to how the graph was built. This prevents false positives from path normalization differences.

## Risks & Dependencies

- **Import path resolution mismatch:** The extractor stores import edges with resolved paths, but the checker re-parses fresh. Path resolution must be identical in both places. Mitigation: reuse `resolveImportSource` from the TypeScript extractor.
- **AST node types for enum/model/field checks:** The checker needs to find enum member access (`X.Y`), model usage (`db.X.method()`), and field access patterns in the AST. These patterns may be complex. Mitigation: start with the most common patterns, mark edge cases for post-v1.
- **False positives on valid code:** The hardest constraint. Every check must have zero false positives on the fixture codebase. Mitigation: comprehensive test fixtures with both valid and invalid code.

## Sources & References

- **Origin document:** [docs/brainstorms/2026-03-28-kodegraf-v1-requirements.md](docs/brainstorms/2026-03-28-kodegraf-v1-requirements.md) — R17-R25
- **V1 plan:** [docs/plans/2026-03-28-001-feat-kodegraf-v1-implementation-plan.md](docs/plans/2026-03-28-001-feat-kodegraf-v1-implementation-plan.md) — Units 9, 10
- **PRD Sections 8, 9:** Query system spec, validation engine spec
- Related code: `src/core/graph.ts`, `src/extract/boundaries.ts`, `src/extract/parsers/typescript.ts`
