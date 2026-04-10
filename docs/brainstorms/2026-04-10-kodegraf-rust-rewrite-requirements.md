---
date: 2026-04-10
topic: kodegraf-rust-rewrite
---

# Kodegraf — Rust Rewrite as Open Source Developer Tool

## Problem Frame

AI coding assistants (Claude Code, Cursor, Windsurf, Copilot) hallucinate internal APIs. They guess import paths, invent enum values, call functions with wrong signatures, and duplicate database columns under new names. Developers catch these mistakes in code review or CI, paste the error back, and the AI fixes it. This cycle repeats every session.

Existing tools like code-review-graph address part of this by building a structural graph of the codebase for context reduction. But they are **read-only** — they tell the AI "what's there" but don't validate what the AI writes and don't learn from mistakes.

Kodegraf is a Rust-based developer tool that builds a structural knowledge graph, validates AI-written code at write-time (catching hallucinations before files are saved), and self-improves by learning from every failure pattern. The write-time validation is the hook; the self-improving loop is the retention. Together they create a tool that gets smarter every session.

**Target user:** Any developer using an AI coding assistant on a non-trivial codebase (100+ files). Language-agnostic, platform-agnostic, local-first.

## Requirements

### Graph & Parser

- R1. Parse codebases using tree-sitter into a structural knowledge graph of nodes (files, classes, functions, types, enums, constants, tests) and edges (calls, imports, inherits, implements, contains, tested_by, depends_on).
- R2. Support 19 languages at the AST parsing level: Python, TypeScript/TSX, JavaScript/JSX, Vue, Go, Rust, Java, Scala, C#, Ruby, Kotlin, Swift, PHP, Solidity, C/C++, Dart, R, Perl, Lua. Plus Jupyter notebooks. All 19 get structural extraction (functions, classes, imports, calls, inheritance). Framework-specific deep extraction (R4, R5) ships for Rails and TypeScript initially — other ecosystems are added post-v0.1. Basic DiffGuard checks (import-exists, fn-exists, fn-signature) work across all languages; schema-aware checks (column-exists, model-field, type-field) require framework-specific extractors.
- R3. Extract symbol-level detail: function signatures (parameter names, types, return types), enum values, exported symbols, type/interface fields, class inheritance chains, decorator/annotation metadata.
- R4. For Ruby on Rails projects, extract schema-level data: table names, column names/types/defaults/constraints from `schema.rb`, ActiveRecord associations, scopes, model-level enums, route definitions.
- R5. For TypeScript projects, extract Redux slice state shapes, RTK Query endpoint names, component prop types, and resolve TypeScript path aliases via `tsconfig.json`.
- R6. Store the graph in a local SQLite database (WAL mode) at `.kodegraf/graph.db`. All file paths stored as **relative paths** from the repo root — never absolute paths.
- R7. Incremental updates: on git commit or file change, re-parse only changed files and their dependents (identified by import edges). Target <2 seconds for typical changes. Use SHA-256 file hashing to skip unchanged files.
- R8. Blast-radius analysis: given a set of changed files, compute all directly and transitively affected nodes via BFS on the edge graph. Configurable max depth (default 2 hops) and max nodes (default 500).
- R9. Full-text search via SQLite FTS5 on symbol names, qualified names, and file paths.

### DiffGuard (Write-Time Validation)

- R10. Validate AI-written code against the knowledge graph at write-time via PostToolUse hooks. When an AI assistant writes or edits a file, DiffGuard runs before the file is saved and returns structured errors.
- R11. Minimum 12 check types for v0.1:

  | Check | What it catches |
  |-------|----------------|
  | `import-exists` | Import paths that don't resolve to a file in the graph |
  | `export-exists` | Named imports of symbols not exported by the target module |
  | `fn-exists` | Calls to functions that don't exist in the referenced module |
  | `fn-signature` | Wrong parameter count or types vs. the graph's recorded signature |
  | `enum-value` | Enum/union values that aren't in the graph's known value set |
  | `type-field` | Access to fields/properties not defined on the type/interface |
  | `column-exists` | Database column references that don't match the schema graph |
  | `model-field` | ORM model field access that doesn't match known columns/associations |
  | `boundary` | Cross-module imports that violate configured architectural boundaries |
  | `deprecated` | Usage of symbols marked deprecated in the graph |
  | `route-exists` | Route/endpoint references that don't match the route graph |
  | `test-exists` | Modified source files with no corresponding test file in the graph |

- R12. DiffGuard returns structured output: file path, line number, check type, severity (error/warning/info), the incorrect value, the suggested correct value, and confidence score.
- R13. Fuzzy matching for near-miss detection: when Claude writes `status` but the graph has `state` in the same table/type context, flag it with "Did you mean `state`?" using Levenshtein distance + substring matching.
- R14. Check results flow into the signal store (R18) automatically — every DiffGuard run produces signals whether or not errors were found.

### Self-Improving Loop

"Self-improving" means the tool generates better prevention rules over time by mining failure patterns across sessions — not that it auto-fixes code. DiffGuard flags errors; the AI or developer corrects them; the loop observes what keeps failing and generates CLAUDE.md rules so the same class of mistake stops recurring.

- R15. Collect signals from every coding session: DiffGuard results (what was caught, severity, self-correction), CI outcomes (pass/fail via `gh` CLI), and session metadata (files changed, check counts).
- R16. Store signals in dedicated SQLite tables alongside the graph database. Each signal has: timestamp, session_id, file_path, check_type, wrote_value, actual_value, severity, self_corrected (boolean).
- R17. Pattern detection: aggregate signals across sessions to identify recurring failure patterns. Group by check_type + file_path region + symbol. Example: "Claude hallucinates column names on the users table — 23 occurrences across 8 sessions."
- R18. Rank patterns by impact: frequency × severity. Surface the top N (configurable, default 15) patterns that would most reduce failures if fixed.
- R19. Auto-generate targeted rules from measured failures. Each rule is one line, addresses a specific measured problem, and includes the correct value. Rules are written to CLAUDE.md with `<!-- kodegraf:rules -->` markers.
- R20. Rules include a `last_hit` timestamp. Manual cleanup via `kodegraf rules prune`. Auto-expiry logic (30-day TTL) is a post-v0.1 enhancement.
- R21. `kodegraf insights` command shows: session history, quality trends over time, active rules with hit rates, top failure patterns, self-correction rate.
- R22. `kodegraf insights --json` for machine-readable output.

### MCP Server

- R23. Expose graph intelligence to AI assistants via MCP over stdio transport. Compatible with Claude Code, Cursor, Windsurf, Zed, Continue, and any MCP-compatible client.
- R24. Minimum 10 MCP tools for v0.1:

  | Tool | Purpose |
  |------|---------|
  | `kodegraf_build` | Build or incrementally update the graph |
  | `kodegraf_find` | Symbol lookup by name (fuzzy) |
  | `kodegraf_deps` | Show what a file/symbol depends on |
  | `kodegraf_dependents` | Show what depends on a file/symbol (reverse deps) |
  | `kodegraf_impact` | Blast-radius analysis for changed files |
  | `kodegraf_check` | Validate a file against the graph (DiffGuard) |
  | `kodegraf_exports` | List exports of a file/module |
  | `kodegraf_enum_values` | Get valid values of an enum/union type |
  | `kodegraf_search` | Full-text search across the graph |
  | `kodegraf_insights` | Quality metrics and failure patterns |

- R25. All tools return structured, token-efficient output. Default to minimal detail (~100-200 tokens) with a `detail_level` parameter for full output.
- R26. (Post-v0.1) MCP prompts for common workflows: `review_changes`, `debug_issue`, `onboard_developer`. Deferred — tools are sufficient for v0.1.

### CLI

- R27. Single binary (`kodegraf`) with subcommands. Ships as a self-contained binary with zero runtime dependencies.
- R28. Core commands:

  | Command | Purpose |
  |---------|---------|
  | `kodegraf init` | Auto-detect languages/frameworks, create config, configure hooks |
  | `kodegraf build` | Full graph parse |
  | `kodegraf update` | Incremental parse (changed files only) |
  | `kodegraf find <symbol>` | Symbol lookup |
  | `kodegraf deps <file>` | Show dependencies |
  | `kodegraf dependents <file>` | Show reverse dependencies |
  | `kodegraf impact` | Blast-radius for current changes |
  | `kodegraf check <file>` | DiffGuard validation |
  | `kodegraf insights` | Quality dashboard |
  | `kodegraf install` | Auto-detect and configure AI coding platforms |
  | `kodegraf serve` | Start MCP server |

- R29. `kodegraf install` auto-detects installed AI platforms (Claude Code, Cursor, Windsurf, Zed, Continue) and writes the correct MCP configuration for each. Generates CLAUDE.md instructions and PostToolUse hooks.
- R30. `kodegraf init` creates `.kodegraf/config.toml` with auto-detected settings: languages, scan patterns (respecting .gitignore), check severities, boundary rules.

### Distribution & Portability

- R31. Primary distribution: pre-built binaries for macOS (arm64, x86_64), Linux (x86_64, arm64), Windows (x86_64) via GitHub Releases.
- R32. Secondary: `cargo install kodegraf`, homebrew tap, and npm wrapper (`npx kodegraf`).
- R33. All file paths in the graph database are stored relative to the repo root. The graph.db file is portable across machines for the same repo state.
- R34. CI artifact support: `kodegraf build --output graph.db` produces a graph that can be uploaded as a CI artifact. `kodegraf init --from <path>` bootstraps from a pre-built graph and applies incremental updates for the local branch delta.
- R35. Branch-aware: track the git ref (branch + commit SHA) the graph was built from. On `HEAD` change (branch switch, pull), auto-trigger incremental update.

### Open Source Structure

- R36. Rust workspace starting with 4 crates: `kodegraf-core` (graph, parser, checks, signals), `kodegraf-cli` (binary), `kodegraf-mcp` (MCP server binary), `kodegraf-checks` (DiffGuard check implementations). Split core into finer crates (graph, parser, signals) when any module exceeds ~2K lines.
- R37. Comprehensive documentation: README with quick start, CONTRIBUTING.md with development setup, ARCHITECTURE.md explaining the crate structure and data flow, docs/ with user guides.
- R38. CI via GitHub Actions: build + test on all 3 platforms, clippy lint, rustfmt check, binary release on tag push.
- R39. MIT license.
- R40. Semantic versioning. Pre-1.0 releases use 0.x.y.

## Success Criteria

- `kodegraf build` parses a 1,000-file TypeScript project in <5 seconds. Incremental updates in <2 seconds.
- `kodegraf check` catches a hallucinated import path, wrong enum value, or mismatched function signature in a file written by Claude — with the correct suggestion.
- After 10+ sessions with DiffGuard active, `kodegraf insights` shows measurable reduction in hallucination frequency for repeated failure categories.
- Generated CLAUDE.md rules are under 15 lines, every line backed by a measured failure.
- A developer goes from `cargo install kodegraf && kodegraf init && kodegraf build` to a working setup in under 60 seconds.
- The column duplication problem (AI creates `status` when `state` exists) is detected and blocked at write-time with a "Did you mean `state`?" suggestion.
- Binary size under 50MB. Memory usage under 100MB for a 5,000-file project.
- Graph.db file is portable: built on one machine, usable on another for the same repo/commit.

## Scope Boundaries

- **v0.1 is CLI + MCP + hooks.** No web dashboard, no VS Code extension (those come later).
- **Local-first.** No cloud services, no telemetry, no API keys required for core features. Optional `gh` CLI for CI signal collection.
- **No orchestration in v0.1.** Pipeline automation, parallel agents, and task decomposition are future phases. v0.1 is the intelligence layer.
- **No semantic embeddings in v0.1.** FTS5 keyword search only. Vector embeddings are a future enhancement.
- **DiffGuard is best-effort.** It catches common hallucination patterns, not all possible code errors. It is not a compiler or type checker — it validates against the structural graph.
- **Language support is parsing, not type-checking.** Tree-sitter extracts structure but doesn't resolve generics, infer types, or check type compatibility. Schema-level extraction (R4, R5) is framework-specific and ships for Rails and TypeScript initially.

## Key Decisions

- **Rust, not Python or TypeScript:** Single binary distribution (zero dependencies), native tree-sitter performance, 10x faster parsing, low memory footprint. The distribution story alone justifies the rewrite — `pip install` with Python version conflicts vs. downloading one binary.
- **Relative paths from day one:** Every file path in the database is relative to the repo root. This makes the graph portable across machines and enables CI-built graph artifacts. Directly addresses the team concern from RCA-1232 postmortem.
- **CI artifact support by design:** The graph can be built in CI on merge to main, published as an artifact, and consumed by developers. Developers run `kodegraf init --from <artifact>` and get a pre-built graph patched for their branch in seconds. Addresses Ninad's "every dev shouldn't have to do this separately" concern.
- **Validate + Learn, not just Index:** code-review-graph is a read-only index. Kodegraf validates at write-time (DiffGuard) and learns from failures (self-improving loop). This is the core differentiator.
- **Start with 4 crates, split when earned:** Approach A (focused workspace) ships faster. Split `kodegraf-core` into domain-specific crates when any module exceeds ~2K lines. This is how ripgrep evolved.
- **All 19 languages at launch:** Feature parity on parsing eliminates the "doesn't support my language" objection. Tree-sitter grammars exist for all of them — the work is mapping node types per language, not writing parsers.
- **TOML for config:** Rust-native, readable, well-supported by serde. `.kodegraf/config.toml` committed to the repo, shared across the team.

## Alternatives Considered

- **Evolve the TypeScript v1:** Rejected. TypeScript requires Node.js runtime, npm install friction, no single-binary distribution. The Rust rewrite is justified by distribution alone.
- **Python (matching code-review-graph):** Rejected. Same distribution problems as TypeScript. Python version conflicts, venv management, pip dependency resolution. Rust binary has zero runtime dependencies.
- **Hybrid Rust core + TypeScript CLI:** Rejected as premature complexity. A single Rust binary is simpler to distribute, test, and maintain. If a TypeScript ecosystem integration is needed later, it can wrap the binary.

## Dependencies / Assumptions

- Tree-sitter Rust crate (`tree-sitter`) and language grammars are stable and performant for all 19 languages
- `rusqlite` provides adequate SQLite performance with WAL mode
- `clap` for CLI argument parsing
- `serde` + `toml` for configuration
- MCP stdio transport is sufficient for all target platforms (Claude Code, Cursor, Windsurf, Zed, Continue)
- Developers have `gh` CLI installed for CI signal collection (optional, graceful degradation without it)

## Outstanding Questions

### Deferred to Planning

- [Affects R2][Needs research] Which tree-sitter grammar crates to use per language? Some languages have multiple competing grammars (e.g., `tree-sitter-typescript` vs `tree-sitter-language-pack`). Need to evaluate completeness and maintenance status.
- [Affects R4][Technical] Rails schema.rb parsing: use tree-sitter Ruby grammar and extract from AST, or write a dedicated schema parser? Schema.rb is generated Ruby code with a very predictable structure — a regex/line parser may be simpler and more robust.
- [Affects R13][Needs research] Fuzzy matching threshold: what Levenshtein distance + context similarity score is the right cutoff for "Did you mean X?" suggestions? Too aggressive = false positives, too conservative = misses real hallucinations.
- [Affects R23][Needs research] Rust MCP library: evaluate `rmcp` crate maturity vs. implementing a minimal stdio MCP server directly. MCP protocol is simple enough that a custom implementation may be more reliable than depending on a young crate.
- [Affects R31][Technical] Cross-compilation strategy: use `cross` for Linux ARM builds, GitHub Actions matrix for macOS/Windows, or a different approach?
- [Affects R34][Technical] CI artifact format and hosting: raw `graph.db` upload vs. compressed archive? S3/GCS vs. GitHub release assets vs. build artifact storage?
- [Affects R36][Technical] When to split `kodegraf-core`: define specific LOC thresholds and module boundaries upfront, or decide organically as code grows?
- [Affects R7][Technical] File watcher implementation: use `notify` crate with debouncing, or rely purely on git hooks? `notify` gives real-time updates but adds complexity.

## Next Steps

-> `/ce:plan` for Phase 1 implementation planning (crate setup, parser, graph store, CLI skeleton)
