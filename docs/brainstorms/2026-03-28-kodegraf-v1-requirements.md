---
date: 2026-03-28
topic: kodegraf-v1
---

# Kodegraf v1.0 — Requirements

## Problem Frame

AI coding assistants hallucinate internal APIs — they invent function names, guess enum values, and fabricate import paths. The industry response is to stuff more context into the prompt, which increases noise and worsens hallucination. Kodegraf takes the opposite approach: extract your codebase into a knowledge graph, then verify AI output against it. Zero tokens added to AI context. Three consumers from one extraction: humans (Obsidian vault), developers (CLI queries), and CI (hallucination validation).

## Requirements

### Core: Graph Extraction Engine

- R1. Parse TypeScript/JavaScript source files using tree-sitter (WASM) to extract functions, types, enums, constants, imports, exports, classes, and interfaces as graph nodes
- R2. Parse Python source files using tree-sitter to extract functions, classes, imports, and decorators as graph nodes
- R3. Build edges between nodes: imports, exports, calls (best-effort), implements/extends, contains, uses_type, uses_enum
- R4. Store the graph in SQLite (better-sqlite3) with the schema defined in PRD Section 5 — nodes, edges, features, build_meta, hallucinations tables
- R5. Walk the file tree respecting .gitignore and user-configured include/exclude patterns
- R6. Detect language from file extensions and load tree-sitter grammars on demand (auto-download + cache in `~/.kodegraf/grammars/`)
- R7. Detect framework-specific patterns: Remix/Next.js/Express/Hono routes, Prisma/Drizzle models, React components and hooks
- R8. Compute feature clusters using Louvain community detection on the import graph
- R9. Compute risk scores per node: weighted combination of dependent_count, change_frequency, and inverse test_coverage
- R10. Map test files to source files using configurable convention patterns
- R11. Integrate with git for: recent changes, change frequency, blame-based created_at timestamps, stale file detection
- R12. Detect circular dependencies and module boundary violations

### Mode 1: Obsidian Vault Generation

- R13. Generate a complete Obsidian vault from the graph with Handlebars templates for: modules, types, enums, models, routes, features, components, commands, README, architecture, hub-files, recent-changes, coverage-map, and gaps
- R14. Resolve `[[backlinks]]` across all vault files: file paths slugified, types/enums by name, features by detected name, ambiguous names qualified
- R15. Include frontmatter metadata for Obsidian graph view: type (for color), risk_score (for size), layer (for grouping), feature (for filtering)
- R16. Include Mermaid architecture diagrams in feature cards and architecture.md

### Mode 2: CLI Query Engine

- R17. Natural language query parsing: tokenize, classify against patterns (depends on, endpoints for, valid values, what changed, coverage gaps), fuzzy-resolve symbols, traverse graph, format output
- R18. Implement all query commands: `query`, `find`, `deps`, `dependents`, `impact`, `boundaries`, `hubs`, `cycles`, `layers`, `gaps`, `coverage`, `recent`, `hotspots`, `stale`
- R19. Full-text search via SQLite FTS5 on node names, qualified names, file paths, and feature clusters
- R20. Colored terminal output with tables, tree views, and sparklines. Every command supports `--json` and `--quiet` flags

### Mode 3: DiffGuard Validation Engine

- R21. Implement all check types: import-exists, export-exists, model-name, enum-value, fn-signature, fn-exists, type-field, boundary, test-exists, env-var-defined, deprecated, route-handler
- R22. Diff mode: parse git diff, run checks only on changed lines, use hunk information to distinguish new vs existing code
- R23. CI mode: exit code 0/1, GitHub Actions annotations format (`::error file=...::message`), optional PR comment via GitHub API
- R24. Fix suggestions: for each failure, suggest the correct value (fuzzy-matched from graph). Output as diff or JSON patch. Do NOT auto-apply.
- R25. Configurable severity per check type (error/warning/info) and file-level ignore patterns

### CLI & Configuration

- R26. `kodegraf init` — interactive setup: detect languages, framework, ORM, test framework; write `.kodegraf/config.json`; add graph.db to .gitignore
- R27. `kodegraf build` — full extraction pipeline: walk, parse, store, compute features/risk/coverage, generate vault
- R28. `kodegraf sync` — incremental update: only re-parse files changed since last build (git diff or mtime)
- R29. `kodegraf stats` — graph health overview: node/edge counts, language distribution, coverage %, hub files, boundary violations, circular deps, risk distribution
- R30. `kodegraf doctor` — verify setup: check grammar availability, config validity, SQLite health
- R31. `kodegraf export` — export graph as: `--obsidian`, `--json`, `--mermaid`, `--csv`, `--claude-md` (opt-in minimal pointer file), `--agents-md`
- R32. Configuration via `.kodegraf/config.json` with schema validation, covering: scan patterns, framework overrides, layer definitions, test mapping, boundary rules, check severities, vault options, git settings

### Plugin Architecture

- R33. Plugin interface: extractors (custom node/edge extraction from AST), checkers (custom validation rules), vault_templates (custom Handlebars templates)
- R34. Plugins loaded from node_modules or local file paths. No remote loading. No eval.
- R35. Built-in plugins for: Remix routes, Next.js routes, Prisma models, Express routes
- R36. Heuristic extractor engine: config-driven regex patterns for cross-language and custom convention extraction

### CI/CD Integration

- R37. GitHub Action workflow example in docs
- R38. Pre-commit hook support (`kodegraf sync && kodegraf check --diff HEAD --quiet`)
- R39. Post-commit hook support (`kodegraf sync`)

## Success Criteria

- `npx kodegraf build` produces a correct, browsable Obsidian vault for a TypeScript project in under 10 seconds (1K files)
- `kodegraf check --diff HEAD~1` catches wrong model names, invalid enum values, and non-existent imports with zero false positives on valid code
- `kodegraf query` returns results in under 200ms with no LLM calls
- CI mode exits with correct code and produces GitHub Actions annotations
- Works on macOS, Linux, and Windows with Node.js >= 18

## Scope Boundaries

- **v1 only:** TypeScript/JavaScript and Python. Go/Rust/Java deferred to v1.1+
- **No watch mode in v1** — deferred to v1.1. Manual `kodegraf sync` covers the use case
- **No monorepo support in v1** — single-root projects only. Workspace detection deferred to v1.1
- **No telemetry** — measure adoption via npm downloads and GitHub stars
- **No SaaS / cloud features** — everything runs locally
- **Vault is gitignored by default** — users can opt to commit it
- **`kodegraf validate` (LLM benchmarking)** — included in Phase 4 but is an advanced/optional feature, not core
- **No auto-fix** — `kodegraf check --fix` suggests fixes but does NOT auto-apply them

## Key Decisions

- **TypeScript:** Written in TypeScript, compiled to ESM. Provides type safety for plugin API and better maintainability.
- **better-sqlite3:** Native SQLite for 10-50x better performance over WASM. Prebuilt binaries via prebuild-install for most platforms.
- **Louvain community detection:** For feature clustering from the start, not simple heuristic. Produces better feature groupings at the cost of more implementation complexity.
- **MIT license:** Maximum adoption, simplest terms.
- **Incremental shipping:** Vault (Phase 1) -> Query + Check (Phase 2) -> CI (Phase 3) -> Validate + Polish (Phase 4). Each phase builds on shared graph infrastructure.
- **Handlebars for vault templates:** Logic-less, fast, well-known. Plugin authors can provide custom templates.
- **Zero native deps except better-sqlite3:** tree-sitter via WASM, everything else pure JS/TS.

## Dependencies / Assumptions

- Node.js >= 18 available on target machines
- Git available for temporal features (graceful degradation if absent)
- tree-sitter WASM grammars available for download from GitHub releases
- better-sqlite3 prebuilt binaries cover macOS (arm64 + x64), Linux (x64), Windows (x64)
- Obsidian installed by user for vault browsing (vault is standard markdown, viewable without Obsidian too)

## Outstanding Questions

### Deferred to Planning
- [Affects R6][Needs research] What is the best source for tree-sitter WASM grammar binaries? npm packages (e.g., tree-sitter-typescript) vs GitHub releases vs a CDN?
- [Affects R8][Technical] Louvain implementation: use an existing npm package (e.g., `graphology` + `graphology-communities-louvain`) or implement from scratch?
- [Affects R4][Technical] Should graph.db schema use WAL mode by default for better concurrent read performance during builds?
- [Affects R27][Technical] Build parallelism strategy: worker_threads for tree-sitter parsing, or is single-threaded with batch SQLite writes fast enough for v1?
- [Affects R7][Needs research] What's the most reliable way to detect framework (Remix vs Next.js vs Express) from project files without false positives?
- [Affects R33][Technical] Plugin sandboxing: is "no network calls" enforceable without a VM, or is it just a convention documented in the plugin API?

## Next Steps

-> `/ce:plan` for structured implementation planning
