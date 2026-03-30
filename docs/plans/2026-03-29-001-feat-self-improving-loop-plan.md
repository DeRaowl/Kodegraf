---
title: "feat: Add self-improving loop — signal collection, analysis, and auto-rules"
type: feat
status: completed
date: 2026-03-29
origin: docs/brainstorms/2026-03-29-kodegraf-v2-orchestrator-requirements.md
deepened: 2026-03-29
---

# feat: Add Self-Improving Loop

## Overview

Add a self-improving feedback loop to Kodegraf that automatically collects signals from DiffGuard checks, CI outcomes, PR lifecycle data, and Claude Code session metadata, analyzes patterns across sessions, and generates targeted CLAUDE.md rules earned by measured failures. This is Phase 1 of the Kodegraf v2 Intelligent Orchestrator vision.

## Problem Frame

Kodegraf v1 generates CLAUDE.md rules speculatively (conventions detected from graph metadata, architecture dumps). This was proven harmful — Claude ignores large context blocks and the output quality is poor. The self-improving loop flips the model: observe real failures, detect patterns, generate only rules backed by data, and auto-expire rules that stop being relevant. Every session makes the next session better. (see origin: docs/brainstorms/2026-03-29-kodegraf-v2-orchestrator-requirements.md)

## Requirements Trace

- R1. Collect DiffGuard check results per file per session with category, severity, self-correction tracking
- R2. Collect CI outcomes from GitHub via `gh` (pass/fail, which checks failed, failure logs)
- R3. Collect PR lifecycle data (review cycles, time to merge, fix commits, auto vs human resolution)
- R5. Parse Claude Code session metadata from JSONL event files (model, tokens, duration, tool calls)
- R6. All signals stored in SQLite alongside the graph
- R7. Session scorecards: quality score, failure categories, fix cycle count, time efficiency
- R8. Pattern detection across sessions
- R9. Rank failure patterns by frequency x severity, surface top 10
- R10. Track improvement over time
- R11. Generate targeted CLAUDE.md rules from measured failures only (max 15, earned by data)
- R14. Auto-expire stale rules (no relevant failure in 30 days → remove)
- R15. `kodegraf insights` CLI command
- R16. `kodegraf insights --json`

**Deferred to later Phase 1 iteration:**
- R4. Compound learnings ingestion from `docs/solutions/*.md` — directory doesn't exist yet; depends on user adopting `/ce:compound` workflow
- R12. Auto-update hooks for problem areas — safety concerns around false positive loops; needs a feedback mechanism to detect over-tightening before implementation
- R13. Session primers — needs task classification mechanism at session start which doesn't exist; no payload from Claude Code's SessionStart hook

## Scope Boundaries

- No web dashboard — CLI only
- No real-time event watching — signal collection is triggered explicitly or via hooks
- No ML/clustering for pattern detection — simple frequency counting + SQL aggregation
- Signal tables are separate from graph tables — graph rebuilds do NOT destroy signals
- Claude Code session parsing is best-effort — graceful degradation on format changes
- `gh` CLI is optional — CI/PR signals skipped with warning if unavailable

## Context & Research

### Relevant Code and Patterns

- `src/core/graph.ts` — SQLite schema, `clearAll()` (line 419), `addHallucination()`, `getTopHallucinations()`
- `src/extract/extractor.ts` — `buildGraph()` calls `clearAll()` at line 72 (critical bug: wipes hallucinations)
- `src/hook-check.ts` — PostToolUse hook, records hallucinations, outputs failure context to Claude
- `src/hook-session.ts` — SessionStart hook, triggers full graph rebuild
- `src/intelligence/rules-generator.ts` — Generates CLAUDE.md with marker-based injection, 60-line budget
- `src/commands/learn.ts` — Manual hallucination recording, good template for new commands
- `src/commands/check.ts` — Complex command with multiple output formats (good template for `insights`)
- `src/commands/stats.ts` — Simple reporting command
- `src/cli.ts` — Command registration with Commander
- `src/mcp-server.ts` — MCP tool registration pattern with Zod schemas

### Institutional Learnings

- Context dumping is actively harmful — every rule must be EARNED by measured failure, max 15 rules, keep under 10 lines (memory: feedback_rethink_direction.md)
- `clearAll()` deletes hallucinations on every graph rebuild — this is a pre-existing bug that silently destroys signal data on every session start
- Claude Code session files: `~/.claude/projects/<encoded-path>/<session-uuid>.jsonl`, undocumented format with `system/user/assistant/file-history-snapshot/queue-operation/last-prompt` event types. Assistant messages include `model`, `usage` (input_tokens, output_tokens, cache tokens), `content` with tool_use blocks
- No `CLAUDE_SESSION_ID` env var exposed — session ID must be derived from JSONL filenames

## Key Technical Decisions

- **Separate signal tables from graph tables:** New `sessions`, `check_signals`, `rules` tables are NOT cleared by graph rebuild. Introduce `clearGraph()` method that only clears nodes/edges/features/build_meta. `clearAll()` is preserved for full reset.
- **SignalStore class alongside Graph:** To avoid the Graph class becoming a god object (already 605 lines), signal CRUD lives in a separate `SignalStore` class (`src/signals/store.ts`) that shares the same SQLite `Database` instance. Same file, separate responsibility. Graph owns graph schema + operations; SignalStore owns signal schema + operations.
- **Session ID from JSONL filename with validation:** The PostToolUse hook derives the current session UUID by finding the most recently modified `.jsonl` file in `~/.claude/projects/<encoded-project-path>/`. To prevent cross-contamination from stale files or concurrent sessions, validate that the file's mtime is within the last 5 minutes. If no recent file found, use a synthetic session ID (`local-<timestamp>`) as fallback. Note: `encodeProjectPath()` in `claude-memory.ts` strips the leading `-` by design — `getMemoryDir()` re-adds it via template literal. For session detection, reuse the `getMemoryDir()` approach or build the encoded path directly. Do not modify `encodeProjectPath()` as `getMemoryDir()` depends on the current behavior.
- **Self-correction detection via subsequent pass:** When a file fails a DiffGuard check and later passes within the same session, mark the original failure as self-corrected. The hook-check already runs on every file write — it just needs to check for prior failures on the same file+session.
- **Simple frequency counting for pattern detection:** Group signals by category (check type, file path pattern, module), count occurrences, multiply by severity. SQL `GROUP BY` + `ORDER BY` is sufficient. No ML needed.
- **Rule expiry by category inactivity:** A rule is mapped to a failure category. If that category has zero new failures in 30 days, the rule auto-expires. This is a proxy for "prevention" — we can't directly measure what Claude *would have* done without the rule.
- **CI collection via explicit command:** `kodegraf collect` fetches CI and PR data via `gh`. Can be run manually, from a git hook, or from `kodegraf insights` as a lazy fetch. No background polling.
- **Rule refresh as standalone function:** `refreshRules(projectRoot, graph)` is an independent function (not buried in `buildGraph()`). This way `kodegraf build`, `kodegraf collect`, `kodegraf sync` (future incremental build), and `kodegraf insights --refresh` can all trigger rule updates.
- **Automatic signal pruning:** Signals older than 90 days are pruned during `buildGraph()`. Prevents unbounded database growth without requiring manual action.
- **Graceful JSONL parsing:** Try/catch per line, skip unparseable lines, aggregate what's available. Never fail the pipeline due to format changes.

## Open Questions

### Resolved During Planning

- **How to preserve signals across graph rebuilds?** → New `clearGraph()` method that skips signal tables. `buildGraph()` calls `clearGraph()` instead of `clearAll()`. `clearAll()` preserved for explicit full reset.
- **How to identify the current Claude Code session?** → Derive from most recently modified JSONL file in `~/.claude/projects/<encoded-project-path>/`. The encoded path format is the absolute project path with `/` replaced by `-`.
- **How to detect self-correction?** → Subsequent DiffGuard pass on same file within same session. Hook-check looks up prior failures for the file+session and marks them as self-corrected.
- **How to measure rule effectiveness for auto-expiry?** → Track failure category frequency. Rules expire when their associated check category has zero failures for 30 days.
- **Pattern detection approach?** → Simple SQL aggregation: `GROUP BY` check_type/file_pattern/module, `COUNT(*)`, multiply by severity weight. No ML.

### Deferred to Implementation

- Exact encoded project path format for Claude Code JSONL lookup — need to verify against real filesystem paths during implementation
- Whether `hallucinations_fts` virtual table needs recreation when schema changes — test during implementation
- Optimal severity weights for pattern ranking — start with equal weights, tune based on real data

## High-Level Technical Design

> *This illustrates the intended approach and is directional guidance for review, not implementation specification. The implementing agent should treat it as context, not code to reproduce.*

```
Signal Flow:
                                                          ┌─────────────┐
  PostToolUse hook ──→ check_signals table ──────────────→│             │
  (DiffGuard results, self-correction tracking)           │  Analysis   │
                                                          │  Engine     │
  `kodegraf collect` ──→ sessions table (CI/PR columns) ──→│             │
  (gh pr checks, gh pr view)                               │  (SQL       │
                                                          │   queries)  │
  Session JSONL parsing ──→ sessions table ──────────────→│             │
  (model, tokens, duration)                               └──────┬──────┘
                                                                 │
                                                                 ▼
                                                          ┌─────────────┐
                                                          │  Pattern    │
                                                          │  Ranking    │
                                                          │  (freq x    │
                                                          │   severity) │
                                                          └──────┬──────┘
                                                                 │
                                              ┌──────────────────┼──────────────┐
                                              ▼                  ▼              ▼
                                        ┌──────────┐     ┌────────────┐  ┌───────────┐
                                        │ CLAUDE.md│     │ kodegraf   │  │  rules    │
                                        │ rules    │     │ insights   │  │  table    │
                                        │ (max 15) │     │ CLI output │  │ (tracking)│
                                        └──────────┘     └────────────┘  └───────────┘
```

```
Signal Schema (new tables, not cleared by graph rebuild):

sessions
  id TEXT PRIMARY KEY          -- Claude Code session UUID
  project_path TEXT            -- project root path
  started_at TEXT              -- first event timestamp
  ended_at TEXT                -- last event timestamp (nullable)
  model TEXT                   -- primary model used
  total_input_tokens INTEGER
  total_output_tokens INTEGER
  total_tool_calls INTEGER
  pr_number INTEGER            -- associated PR (nullable)
  ci_passed BOOLEAN            -- final CI status (nullable)
  ci_fix_cycles INTEGER        -- how many CI fail→fix rounds
  review_cycles INTEGER        -- how many review rounds
  quality_score REAL           -- computed scorecard (nullable)

check_signals
  id INTEGER PRIMARY KEY
  session_id TEXT REFERENCES sessions(id)
  file_path TEXT
  check_type TEXT              -- e.g., 'import-exists', 'enum-value'
  severity TEXT                -- 'error', 'warning'
  message TEXT
  suggestion TEXT
  self_corrected BOOLEAN DEFAULT 0
  detected_at TEXT

rules
  id INTEGER PRIMARY KEY
  category TEXT                -- check type or pattern category
  rule_text TEXT               -- the actual rule line for CLAUDE.md
  source_pattern TEXT          -- what data pattern generated this rule
  hit_count INTEGER DEFAULT 0  -- times the category had a new failure
  last_hit_at TEXT             -- last time category had a failure
  created_at TEXT
  expires_at TEXT              -- auto-expire date (created + 30 days, rolling)
  active BOOLEAN DEFAULT 1
```

## Implementation Units

- [x] **Unit 1: Fix clearAll() — preserve signals across graph rebuilds**

  **Goal:** Fix the critical bug where `clearAll()` wipes hallucinations on every `buildGraph()` call. Introduce `clearGraph()` that only clears graph-specific tables.

  **Requirements:** R6 (signals persist)

  **Dependencies:** None — must be done first

  **Files:**
  - Modify: `src/core/graph.ts`
  - Modify: `src/extract/extractor.ts`
  - Test: `test/unit/core/graph.test.ts`

  **Approach:**
  - Add `clearGraph()` method to `Graph` class that deletes from `nodes`, `edges`, `features`, `build_meta` only (not `hallucinations`, not future signal tables)
  - Change `buildGraph()` to call `graph.clearGraph()` instead of `graph.clearAll()`
  - Keep `clearAll()` as an explicit full-reset option (used by `kodegraf init --force` or similar)

  **Patterns to follow:**
  - Existing `clearAll()` method at `src/core/graph.ts:419`
  - `buildGraph()` at `src/extract/extractor.ts:72`

  **Test scenarios:**
  - Happy path: `clearGraph()` deletes nodes, edges, features, build_meta but preserves hallucinations
  - Happy path: `clearAll()` still deletes everything including hallucinations
  - Integration: `buildGraph()` preserves hallucination data across rebuilds (insert hallucination, rebuild, verify it's still there)

  **Verification:**
  - Hallucination data survives a full `buildGraph()` cycle
  - Graph data (nodes/edges) is still properly cleared and rebuilt

- [x] **Unit 2: Signal schema — sessions, check_signals, rules tables**

  **Goal:** Add new SQLite tables for signal storage that persist across graph rebuilds.

  **Requirements:** R6

  **Dependencies:** Unit 1 (clearGraph must exist so new tables aren't wiped)

  **Files:**
  - Create: `src/signals/store.ts` — SignalStore class with schema + CRUD
  - Modify: `src/core/graph.ts` — expose `db` property (or accept db injection) so SignalStore shares the connection
  - Test: `test/unit/signals/store.test.ts`

  **Approach:**
  - Create `SignalStore` class in `src/signals/store.ts` that takes a `Database.Database` instance (shared with Graph)
  - SignalStore owns its own schema: `SIGNAL_SCHEMA_SQL` with `sessions`, `check_signals`, `rules` tables + indexes
  - Schema created in SignalStore constructor via `CREATE TABLE IF NOT EXISTS`
  - Add corresponding TypeScript row interfaces: `SessionRow`, `CheckSignalRow`, `RuleRow`
  - Add CRUD methods: `createSession()`, `updateSession()`, `getSession()`, `addCheckSignal()`, `getCheckSignals()`, `createRule()`, `getActiveRules()`, `expireStaleRules()`, `getRecentSessions()`, `pruneOldSignals(days)`
  - Graph exposes its `Database` instance so SignalStore can be created: `new SignalStore(graph.getDb())`
  - `clearGraph()` (in Graph) does NOT touch signal tables. `clearAll()` (in Graph) additionally executes `DELETE FROM check_signals; DELETE FROM rules; DELETE FROM sessions;` (separate statements, check_signals first due to REFERENCES clause).

  **Patterns to follow:**
  - Existing `SCHEMA_SQL` constant and `INDEX_SQL` at `src/core/graph.ts:81-148`
  - Existing `HallucinationRow` interface and `addHallucination()` method
  - Prepared statement pattern used throughout the Graph class

  **Test scenarios:**
  - Happy path: Create a session, verify it's retrievable
  - Happy path: Add check signals linked to a session, query by session ID
  - Happy path: Create, query, and expire rules
  - Edge case: Create session with nullable fields (no PR, no CI data)
  - Edge case: `expireStaleRules()` expires rules older than 30 days with no hits, keeps active ones
  - Edge case: `clearGraph()` preserves sessions, check_signals, and rules
  - Edge case: `clearAll()` does clear sessions, check_signals, and rules

  **Verification:**
  - All CRUD methods work with in-memory database
  - Signal tables survive `clearGraph()` but not `clearAll()`

- [x] **Unit 3: Session detection — derive Claude Code session ID**

  **Goal:** Build a utility that identifies the current Claude Code session UUID from the JSONL filesystem, for use by hooks and the collect command.

  **Requirements:** R1, R5 (session correlation)

  **Dependencies:** Unit 2 (sessions table)

  **Files:**
  - Create: `src/signals/session-detector.ts`
  - Test: `test/unit/signals/session-detector.test.ts`

  **Approach:**
  - Encode the project root path: absolute path with `/` replaced by `-`, leading `-` PRESERVED (e.g., `/Users/rahulm/Documents/workspace/Kodegraf` → `-Users-rahulm-Documents-workspace-Kodegraf`). Note: existing `encodeProjectPath()` in `claude-memory.ts` strips the leading `-` by design — `getMemoryDir()` re-adds it via template literal. For session detection, either reuse `getMemoryDir()` logic (which constructs the correct path) or build the encoded path directly without stripping the leading `-`. Do NOT modify `encodeProjectPath()` as `getMemoryDir()` depends on the current behavior
  - Look up `~/.claude/projects/<encoded-path>/` directory
  - Find the most recently modified `*.jsonl` file (not in `subagents/` subdirectory)
  - Validate the file's mtime is within the last 5 minutes — if stale, fall back to synthetic ID
  - Extract the UUID from the filename (strip `.jsonl` extension)
  - If no recent JSONL found, return a synthetic session ID: `local-<ISO-timestamp>`
  - Expose `getCurrentSessionId(projectRoot: string): { id: string; source: 'claude' | 'synthetic'; jsonlPath?: string }`
  - Expose `getSessionJsonlPath(projectRoot: string, sessionId: string): string | null`

  **Patterns to follow:**
  - Existing path utilities in `src/utils/`
  - Defensive coding pattern from hook files (never throw, return null)

  **Test scenarios:**
  - Happy path: Correctly encodes project path and finds most recent JSONL file
  - Edge case: No `.claude/projects/` directory → returns synthetic session ID (`local-<timestamp>`)
  - Edge case: Empty project directory (no JSONL files) → returns synthetic session ID
  - Edge case: Multiple JSONL files → selects most recently modified
  - Edge case: Project path with special characters

  **Verification:**
  - Works against the real filesystem in integration test (using the actual `~/.claude/projects/` directory for the Kodegraf project)

- [x] **Unit 4: DiffGuard signal collection — extend hook-check**

  **Goal:** Extend the PostToolUse hook to record structured check signals with session correlation and self-correction tracking.

  **Requirements:** R1

  **Dependencies:** Unit 2 (check_signals table), Unit 3 (session detection)

  **Files:**
  - Modify: `src/hook-check.ts`
  - Modify: `src/signals/store.ts` — add `markSelfCorrected()` method to SignalStore
  - Test: `test/unit/hook-check.test.ts`
  - Test: `test/integration/hook-check.test.ts`

  **Approach:**
  - At hook start, call `getCurrentSessionId()` to get the session UUID
  - Ensure a session record exists (create if first signal for this session)
  - For each DiffGuard failure: record a `check_signal` row with session_id, file_path, check_type, severity, message, suggestion
  - **Self-correction detection (behavioral change to hook):** The current hook only executes logic when there are failures. For self-correction tracking, the hook must ALSO run signal logic on the pass path. When DiffGuard returns zero failures for a file, query `check_signals` for prior failures on the same file+session. If found, call `markSelfCorrected()` on those signals. This is a behavioral change — the hook now always opens the DB and checks for prior signals, even on pass.
  - Continue recording hallucinations as before on failures (backwards compatibility)
  - All new logic wrapped in try/catch — must never crash the hook. Hook output to Claude remains unchanged (only outputs on failures).

  **Patterns to follow:**
  - Existing `hook-check.ts` structure (stdin JSON parsing, try/catch everything, always exit 0)
  - Existing `addHallucination()` call pattern

  **Test scenarios:**
  - Happy path: DiffGuard failure records a check_signal with correct session_id, check_type, severity
  - Happy path: Still records hallucination (backward compat)
  - Happy path: File fails then passes → prior signal marked self_corrected
  - Edge case: No Claude session detected → records signal with synthetic session_id (never null)
  - Edge case: Multiple failures on same file → all recorded, all marked self-corrected if file later passes
  - Error path: Session detection fails → signal still recorded, hook doesn't crash

  **Verification:**
  - Hook outputs remain identical (no change to Claude-facing behavior)
  - check_signals table populated after hook runs
  - Self-correction detection works across multiple hook invocations

- [x] **Unit 5: CI and PR signal collection — `kodegraf collect` command**

  **Goal:** Add a CLI command that fetches CI outcomes and PR lifecycle data from GitHub via `gh` and stores them in the sessions table.

  **Requirements:** R2, R3

  **Dependencies:** Unit 2 (sessions table)

  **Files:**
  - Create: `src/commands/collect.ts`
  - Create: `src/signals/github-collector.ts`
  - Modify: `src/cli.ts` — register the command
  - Test: `test/unit/signals/github-collector.test.ts`
  - Test: `test/unit/commands/collect.test.ts`

  **Approach:**
  - `kodegraf collect` command with options: `--pr <number>` (specific PR), `--recent` (last N PRs, default 5), `--session <id>` (link to session)
  - `github-collector.ts` wraps `gh` CLI calls:
    - `gh pr list --json number,state,createdAt,mergedAt,additions,deletions,reviews,commits` for PR data
    - `gh pr checks <number> --json name,state,conclusion` for CI status
    - `gh pr view <number> --json reviewDecision,reviews,comments` for review data
  - Check for `gh` availability via `which gh` — skip with warning if not found
  - Parse and store: pr_number, ci_passed, ci_fix_cycles (count of failed→passed check transitions), review_cycles (count of "changes_requested" reviews)
  - Update existing session records if session_id provided, otherwise create new session records keyed by PR

  **Patterns to follow:**
  - `src/commands/learn.ts` for command structure
  - `src/extract/git.ts` for subprocess execution patterns (if any)

  **Test scenarios:**
  - Happy path: `kodegraf collect --pr 5` fetches and stores CI + PR data for PR #5
  - Happy path: `kodegraf collect --recent` fetches last 5 PRs
  - Edge case: `gh` not installed → prints warning, exits cleanly
  - Edge case: `gh` not authenticated → prints helpful error message
  - Edge case: PR has no CI checks → stores with ci_passed=null
  - Edge case: PR not found → prints error, continues to next PR
  - Error path: GitHub API rate limit → reports and exits gracefully

  **Verification:**
  - Sessions table populated with PR data after running collect
  - Command works with `--json` output for scripting

- [x] **Unit 6: Session metadata parsing — Claude Code JSONL**

  **Goal:** Parse Claude Code session JSONL files to extract model, token usage, tool call count, and duration for session records.

  **Requirements:** R5

  **Dependencies:** Unit 2 (sessions table), Unit 3 (session detection)

  **Files:**
  - Create: `src/signals/session-parser.ts`
  - Modify: `src/commands/collect.ts` — add `--sessions` flag
  - Test: `test/unit/signals/session-parser.test.ts`

  **Approach:**
  - Read JSONL file line by line (streaming, not loading entire file — these can be multi-MB)
  - Try/catch per line — skip unparseable lines, count skipped
  - Extract from `assistant` type events: model, usage.input_tokens, usage.output_tokens
  - Count `tool_use` content blocks across all assistant messages for tool_call_count
  - Derive duration from first and last event timestamps
  - Aggregate: sum tokens across all assistant messages, take most common model
  - Return a structured `SessionMetadata` object
  - `kodegraf collect --sessions` triggers parsing of recent session files
  - Integrated into `kodegraf collect` default flow

  **Patterns to follow:**
  - Defensive parsing from `hook-check.ts` (never throw on bad input)
  - Line-by-line processing to handle large files

  **Test scenarios:**
  - Happy path: Parse a well-formed JSONL file, extract correct token totals, model, duration
  - Happy path: Multiple assistant messages → tokens summed correctly
  - Edge case: Corrupt line in middle of file → skipped, rest parsed
  - Edge case: Empty file → returns null/empty metadata
  - Edge case: File with only system/user events (no assistant) → returns metadata with zero tokens
  - Edge case: Unknown event types → silently ignored
  - Error path: File doesn't exist → returns null
  - Error path: Permission denied → returns null with warning

  **Verification:**
  - Can parse real JSONL files from `~/.claude/projects/` in integration test
  - Graceful degradation: never crashes, always returns partial data

- [x] **Unit 7: Analysis engine — session scorecards and pattern detection**

  **Goal:** Build the analysis engine that aggregates signals into session scorecards, detects failure patterns, and ranks them by impact.

  **Requirements:** R7, R8, R9, R10

  **Dependencies:** Unit 2 (signal tables), Unit 4 (check signals populated), Unit 5 (CI/PR data)

  **Files:**
  - Create: `src/signals/analyzer.ts`
  - Test: `test/unit/signals/analyzer.test.ts`

  **Approach:**
  - `computeScorecard(signalStore, sessionId)`: Queries check_signals for the session. Computes:
    - Total checks run, failures, self-corrections
    - Failure rate by category (check_type)
    - CI pass/fail from sessions table
    - Quality score: dynamically weighted based on available data. Base components: (1 - failure_rate), self_correction_rate, ci_pass (0 or 1). When CI data is null, redistribute its weight to the other components. When zero check signals exist (no failures to self-correct), self_correction_rate defaults to 1.0 (no failures = perfect). Formula normalizes weights to always sum to 1.0.
  - `detectPatterns(signalStore, options?)`: Queries check_signals across sessions. Groups by check_type, file path pattern (directory level), module. For each group: count, frequency, average severity. Sort by count * severity_weight. Return top 10.
  - `getQualityTrend(signalStore, days?)`: Query sessions ordered by started_at, compute rolling average of quality_score. Return data points for trend visualization.
  - `getImprovementDelta(signalStore)`: Compare average quality score of last 5 sessions vs previous 5. Return percentage change.
  - All queries are plain SQL via SignalStore — no external dependencies.

  **Patterns to follow:**
  - `src/query/engine.ts` for complex SQL query patterns
  - `src/extract/risk.ts` for scoring/ranking logic

  **Test scenarios:**
  - Happy path: Scorecard for session with mixed pass/fail signals returns correct quality score (0.0 to 1.0)
  - Happy path: Scorecard with null CI data → weights redistribute, score comparable to sessions with CI
  - Edge case: Session with zero check signals → self_correction_rate defaults to 1.0, quality score reflects no failures
  - Happy path: Pattern detection finds top failures across 5 sessions
  - Happy path: Quality trend returns data points showing improvement
  - Edge case: Session with zero signals → scorecard with neutral score
  - Edge case: Only one session → no trend, no delta
  - Edge case: All signals are self-corrected → high quality score
  - Edge case: Pattern detection with ties → stable ordering
  - Integration: End-to-end: insert signals across multiple sessions, verify patterns emerge

  **Verification:**
  - Scorecard formula produces sensible scores (0.0 to 1.0 range)
  - Pattern ranking correctly prioritizes high-frequency, high-severity failures

- [x] **Unit 8: Targeted rule generation — data-driven CLAUDE.md rules with auto-expiry**

  **Goal:** Replace speculative rule generation with data-driven rules earned by measured failure patterns. Add auto-expiry for stale rules.

  **Requirements:** R11, R14

  **Dependencies:** Unit 7 (analysis engine provides patterns), Unit 2 (rules table)

  **Files:**
  - Modify: `src/intelligence/rules-generator.ts`
  - Create: `src/signals/rule-engine.ts`
  - Test: `test/unit/signals/rule-engine.test.ts`
  - Test: `test/unit/intelligence/rules-generator.test.ts`

  **Approach:**
  - `rule-engine.ts`:
    - `generateRulesFromPatterns(graph)`: Takes top failure patterns from analyzer, generates rule text for each. E.g., pattern "enum-value failures on UserRole" → rule "UserRole values: ADMIN, MEMBER, VIEWER (not USER, MODERATOR)"
    - `syncRules(graph)`: Compare generated rules vs existing active rules. Add new, deactivate rules whose patterns no longer appear in top failures. Cap at 15 active rules.
    - `expireStaleRules(graph)`: Deactivate rules whose `category` has had zero new check_signals in 30 days. Update `rules.active = 0`.
    - `recordRuleHit(graph, category)`: When a new check_signal arrives with a category matching an active rule, update the rule's `hit_count` and `last_hit_at`. Called from hook-check.
  - Modify `rules-generator.ts`:
    - Replace "Common Mistakes" section (currently from `getTopHallucinations()`) with data-driven rules from `getActiveRules()`
    - Keep "Coding Conventions" and "Architecture" sections but deprioritize — rules section gets more budget
    - Each rule is one line, max 15 rules, total CLAUDE.md content stays under 60 lines
  - Rule text format: `- When working with <context>: <rule>. (Seen <N> times)`
  - Expose a top-level `refreshRules(projectRoot, graph, signalStore)` function that runs `syncRules()` + `expireStaleRules()` + `generateRules()`. This is callable independently from `buildGraph()`, `kodegraf collect`, and future `kodegraf sync`

  **Patterns to follow:**
  - Existing `generateRules()` in `src/intelligence/rules-generator.ts`
  - Existing `getTopHallucinations()` query pattern

  **Test scenarios:**
  - Happy path: Top 3 failure patterns generate 3 corresponding rules
  - Happy path: Rules appear in CLAUDE.md "Common Mistakes" section
  - Happy path: Stale rule (no failures in 30 days) gets deactivated
  - Happy path: Rule hit recorded when matching signal arrives
  - Edge case: More than 15 patterns → only top 15 become rules
  - Edge case: No patterns (fresh install) → no rules generated, section says "No failures recorded yet"
  - Edge case: Rule expiry with exactly 30 days boundary
  - Edge case: Pattern disappears from top 10 → rule deactivated, not deleted (preserves history)
  - Integration: Full cycle: insert signals → generate rules → verify CLAUDE.md content → expire → verify removal

  **Verification:**
  - CLAUDE.md contains only data-driven rules (no speculative conventions in the rules section)
  - Rule count never exceeds 15
  - Expired rules don't appear in CLAUDE.md

- [x] **Unit 9: `kodegraf insights` command — observability CLI**

  **Goal:** Add the `kodegraf insights` command that shows session history, quality trends, active rules, and top failure patterns.

  **Requirements:** R15, R16

  **Dependencies:** Unit 7 (analysis engine), Unit 8 (rules)

  **Files:**
  - Create: `src/commands/insights.ts`
  - Modify: `src/cli.ts` — register the command
  - Test: `test/unit/commands/insights.test.ts`

  **Approach:**
  - `kodegraf insights` default output (terminal-friendly):
    - **Sessions summary:** Last N sessions with date, model, quality score, CI status (table format)
    - **Quality trend:** Last 10 sessions as a simple ASCII sparkline or bar
    - **Top failure patterns:** Top 5 patterns with count, category, example
    - **Active rules:** Current rules with hit count and days until expiry
    - **Improvement delta:** "Quality improved 15% over last 10 sessions" or "Not enough data yet"
  - `kodegraf insights --json` outputs everything as structured JSON
  - `kodegraf insights --sessions` shows detailed session list
  - `kodegraf insights --rules` shows detailed rule list with history
  - Uses `chalk` for colored terminal output, `ora` for any loading spinners

  **Patterns to follow:**
  - `src/commands/stats.ts` for simple reporting command structure
  - `src/commands/check.ts` for `--json` output pattern
  - `src/check/reporter.ts` for formatted terminal output patterns

  **Test scenarios:**
  - Happy path: `insights` with populated data shows all sections
  - Happy path: `--json` outputs valid JSON with all data
  - Edge case: No sessions yet → shows "No sessions recorded. Start using Kodegraf with Claude Code to begin collecting data."
  - Edge case: Sessions exist but no CI data → CI column shows "—"
  - Edge case: Only 1 session → no trend, no delta, shows what's available

  **Verification:**
  - Terminal output is readable and well-formatted
  - JSON output is parseable and contains all data from the analysis engine
  - Command runs quickly (< 1 second for 100 sessions)

- [x] **Unit 10: Integration — wire signals into build pipeline and hooks**

  **Goal:** Connect all signal systems into the existing build pipeline and hook lifecycle so the self-improving loop runs automatically.

  **Requirements:** R6 (all signals stored), R11 (auto-generate rules), R14 (auto-expire)

  **Dependencies:** Units 1-9

  **Files:**
  - Modify: `src/extract/extractor.ts` — add rule sync + expiry to build pipeline
  - Modify: `src/hook-check.ts` — add rule hit recording
  - Modify: `src/hook-session.ts` — add session metadata collection on session start
  - Modify: `src/mcp-server.ts` — add `kodegraf_insights` MCP tool
  - Test: `test/integration/self-improving-loop.test.ts`

  **Approach:**
  - **Build pipeline** (`extractor.ts`): After graph rebuild, call `signalStore.pruneOldSignals(90)` then `refreshRules(projectRoot, graph, signalStore)`. This ensures stale signals are cleaned up and CLAUDE.md always has the latest data-driven rules.
  - **PostToolUse hook** (`hook-check.ts`): After recording check signals, call `recordRuleHit(graph, checkType)` for each failure that matches an active rule's category. This keeps rule hit tracking up to date.
  - **SessionStart hook** (`hook-session.ts`): After graph rebuild, trigger session metadata parsing for the current session (if identifiable). Do NOT run `kodegraf collect` from the hook — GitHub API calls add unbounded network latency to session start. CI/PR collection stays explicit via `kodegraf collect` or `kodegraf insights --refresh`.
  - **MCP server** (`mcp-server.ts`): Add `kodegraf_insights` tool that returns the JSON output of the analysis engine. Agents can query their own quality metrics.
  - All integrations wrapped in try/catch — never crash existing functionality.

  **Patterns to follow:**
  - Existing build pipeline steps in `src/extract/extractor.ts`
  - Existing hook error swallowing pattern
  - Existing MCP tool registration pattern

  **Test scenarios:**
  - Integration: Full build cycle generates rules from signal data
  - Integration: PostToolUse hook records check signal AND updates rule hit count
  - Integration: SessionStart triggers metadata collection without crashing
  - Integration: MCP `kodegraf_insights` tool returns valid JSON
  - Error path: Signal collection failure doesn't break graph rebuild
  - Error path: `gh` unavailable during SessionStart hook → silently skipped

  **Verification:**
  - End-to-end: insert check signals → build → verify CLAUDE.md has data-driven rules
  - Hooks continue to work as before (no regression in Claude-facing behavior)
  - MCP server still starts and all existing tools work

## System-Wide Impact

- **Interaction graph:** PostToolUse hook now writes to both hallucinations and check_signals tables. SessionStart hook triggers metadata collection in addition to graph rebuild. Build pipeline now includes rule sync/expiry before CLAUDE.md generation. MCP server gains a new tool.
- **Error propagation:** All new signal collection is wrapped in try/catch. Signal failures must never propagate to graph operations, hook outputs, or build pipeline success/failure.
- **State lifecycle risks:** Signal tables persist across graph rebuilds (by design). `clearAll()` still clears everything. No orphaned data risk — check_signals reference sessions by ID but with no foreign key enforcement (intentional — sessions may be created lazily).
- **API surface parity:** New `kodegraf_insights` MCP tool matches `kodegraf insights --json` CLI output.
- **Unchanged invariants:** All existing MCP tools (find, enum_values, exports, deps, dependents, check) remain unchanged. Existing CLI commands remain unchanged. Hook output format to Claude remains unchanged. The only change to CLAUDE.md content is the "Common Mistakes" section now being data-driven instead of hallucination-frequency-based.

## Risks & Dependencies

| Risk | Mitigation |
|------|------------|
| Claude Code JSONL format changes | Graceful degradation — try/catch per line, skip unparseable, log warning in `insights`. Never fail pipeline. |
| `gh` CLI not available or not authenticated | Check availability on first use, skip CI/PR collection with one-time warning. All other signals still work. |
| Signal tables grow unbounded | Signals older than 90 days are pruned automatically during graph rebuild (`buildGraph()` calls `signalStore.pruneOldSignals(90)`). No manual action required. |
| `clearAll()` still called accidentally | Only exposed via `kodegraf init --force`. Normal build flow uses `clearGraph()`. |
| Rule generation produces unhelpful rules | Max 15, auto-expire after 30 days of inactivity. User can always edit CLAUDE.md outside the markers. |
| Performance impact on hooks | Signal collection adds 1-2 SQLite writes per hook invocation. Negligible on WAL mode. Session detection adds one `readdir` + `stat` call. |

## Documentation / Operational Notes

- Update CLAUDE.md project rules to mention `kodegraf insights` and `kodegraf collect` commands
- Update `kodegraf doctor` to check for signal tables and report signal collection health
- `kodegraf stats` could be extended to show signal counts alongside graph stats

## Sources & References

- **Origin document:** [docs/brainstorms/2026-03-29-kodegraf-v2-orchestrator-requirements.md](docs/brainstorms/2026-03-29-kodegraf-v2-orchestrator-requirements.md)
- Related code: `src/core/graph.ts` (schema, clearAll), `src/hook-check.ts`, `src/hook-session.ts`, `src/intelligence/rules-generator.ts`
- Related memory: `feedback_rethink_direction.md` (measure-then-fix principle)
- Claude Code session files: `~/.claude/projects/<encoded-path>/<uuid>.jsonl`
