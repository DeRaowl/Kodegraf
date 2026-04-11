---
title: "feat: Codebase Intelligence Layer for Claude"
type: feat
status: active
date: 2026-03-28
origin: docs/brainstorms/2026-03-28-kodegraf-v2-intelligence-requirements.md
---

# feat: Codebase Intelligence Layer for Claude

## Overview

Transform Kodegraf from a search tool into a codebase brain that loads automatically when Claude starts working. Three compact, high-signal sections injected into CLAUDE.md (under 50 lines total): past mistakes Claude should avoid, coding conventions to follow, and a compact architecture map. Plus a post-write hook that catches new mistakes in real-time and feeds them back to the mistake memory.

## Problem Frame

Claude is amnesiac — every session starts from zero. It repeats the same mistakes (wrong function names, invalid enum values), doesn't know your coding patterns, and has no understanding of your architecture. Stuffing more context makes it worse (context rot). The solution: minimal, high-signal context that Claude actually reads, plus real-time feedback that catches and remembers mistakes. (see origin: docs/brainstorms/2026-03-28-kodegraf-v2-intelligence-requirements.md)

## Requirements Trace

- R1-R5: Mistake memory — store, learn, surface, expire, inject into CLAUDE.md
- R6-R9: Convention detection — detect from AST, surface consistent patterns, inject
- R10-R12: Architecture map — compact summary, hub files, dependency flow
- R13-R16: Smart CLAUDE.md generation with markers, auto-update
- R17-R21: Post-write hook — auto-check, concise output, feed to memory

## Scope Boundaries

- Under 50 lines of Kodegraf content in CLAUDE.md — quality over quantity
- No MCP server changes — hooks and CLAUDE.md only
- Convention detection is statistical (80%+ threshold) — don't codify rare patterns
- Mistake memory auto-expires after 30 days
- TypeScript/JavaScript only

## Context & Research

### Relevant Code and Patterns

- `src/core/graph.ts` — `hallucinations` table exists (8 columns) but has NO insert/query API. Need to add `addHallucination()`, `getTopHallucinations()`, `expireHallucinations()` methods.
- `src/check/types.ts` — `CheckResult` has `checkId`, `severity`, `status`, `file`, `message`, `suggestion`. Failed checks with suggestions are the source for mistake memory.
- `src/check/checker.ts` — `runChecks()` returns `Promise<CheckResult[]>`. The hook will call this.
- `CLAUDE.md` — currently MCP-focused content. Will be replaced with generated intelligence sections using markers.
- `src/core/config.ts` — no CLAUDE.md config exists. Need to add `intelligence` config section.
- `src/extract/parsers/typescript.ts` — AST extraction already captures function metadata (async, params), class patterns, import styles. Convention detection can reuse this data.

### Claude Code Hooks Integration

- Event: `PostToolUse` with matcher `Write|Edit`
- Hook receives JSON on stdin with `tool_input.file_path`
- Hook feeds back to Claude via stdout JSON: `{ "hookSpecificOutput": { "additionalContext": "..." } }`
- Settings file: `.claude/settings.json` (project-level, committable)
- Hook type: `command` with timeout

## Key Technical Decisions

- **Hallucination storage in existing table:** The `hallucinations` table already has the right schema (hallucinated_value, correct_value, detected_at). Add API methods to Graph class rather than a new storage mechanism. Add a `frequency` concept by counting occurrences of the same hallucinated_value.

- **CLAUDE.md markers for safe updates:** Use `<!-- kodegraf:start -->` / `<!-- kodegraf:end -->` to fence generated content. Everything outside the markers is preserved. If no markers exist, append at the end.

- **Hook outputs concise text, not full check results:** The hook filters to only failures, formats as 1 line per failure ("FAIL: UserRole.USER doesn't exist. Valid: ADMIN, MEMBER, VIEWER"), and returns via `additionalContext`. Claude sees it immediately and fixes.

- **Convention detection from graph metadata, not re-parsing:** The graph already stores function metadata (async, params, return types), visibility, naming. Query patterns across all nodes rather than re-parsing every file.

- **Architecture map from graph stats, not a new analysis:** Feature clusters, hub files, dependency counts, and risk scores are already computed during build. The map is a formatted summary of existing data.

## Open Questions

### Resolved During Planning

- **Where to store hallucinations:** In the existing `hallucinations` table in graph.db. Add Graph API methods.
- **Hook configuration format:** `PostToolUse` event with `Write|Edit` matcher. Command hook runs `kodegraf check` and returns JSON.
- **CLAUDE.md update strategy:** Marker-based (`<!-- kodegraf:start/end -->`). Preserves user content.
- **Convention detection source:** Graph node metadata (already extracted). No re-parsing needed.

### Deferred to Implementation

- Exact convention detection thresholds — which patterns to detect and at what consistency threshold (start with 80%)
- Mistake ranking algorithm — frequency vs recency vs severity weighting
- Hook timeout tuning — start at 10 seconds, adjust based on real performance

## Implementation Units

- [ ] **Unit 1: Hallucination Storage API**

**Goal:** Add methods to the Graph class for storing, querying, and expiring hallucinations.

**Requirements:** R1, R4, R5

**Dependencies:** None — extends existing Graph class

**Files:**
- Modify: `src/core/graph.ts` (add hallucination CRUD methods)
- Test: `test/unit/core/graph-hallucinations.test.ts`

**Approach:**
- `addHallucination(entry: { hallucinatedValue, correctValue, checkId, filePath, provider?, model? })` — insert into hallucinations table with current timestamp
- `getTopHallucinations(limit: number): HallucinationRow[]` — query grouped by hallucinated_value, ordered by count descending
- `expireHallucinations(olderThanDays: number)` — delete rows where detected_at is older than threshold
- `getHallucinationCount(): number` — total count for stats
- When `kodegraf check` finds a failure with a suggestion, auto-store it as a hallucination (the `correct_value` comes from the suggestion)

**Patterns to follow:**
- Existing Graph class methods (getNode, getEdges, etc.) for consistent API style
- `setBuildMeta`/`getBuildMeta` pattern for simple CRUD

**Test scenarios:**
- Insert hallucination, retrieve it
- Insert same hallucinated_value 5 times, getTopHallucinations returns it ranked first
- expireHallucinations removes entries older than 30 days
- Entries newer than 30 days are preserved

**Verification:**
- Hallucinations can be stored and queried correctly
- Expiration removes only old entries

---

- [ ] **Unit 2: `kodegraf learn` Command**

**Goal:** Manual correction command — user records that Claude got something wrong.

**Requirements:** R2

**Dependencies:** Unit 1

**Files:**
- Create: `src/commands/learn.ts`
- Modify: `src/cli.ts` (wire learn command)
- Test: `test/unit/commands/learn.test.ts`

**Approach:**
- `kodegraf learn "authenticate(req,res)" "requireAuth(request)"` — stores first arg as hallucinated_value, second as correct_value
- `kodegraf learn --list` — shows all stored corrections
- `kodegraf learn --clear` — removes all corrections
- `kodegraf learn --expire` — removes corrections older than 30 days
- Source field set to 'manual' to distinguish from auto-detected

**Patterns to follow:**
- `src/commands/stats.ts` for command structure

**Test scenarios:**
- Learn stores a correction
- Learn --list shows stored corrections
- Learn --clear removes all
- Learn --expire removes only old entries

**Verification:**
- Manual corrections appear in hallucinations table
- `kodegraf learn --list` shows them

---

- [ ] **Unit 3: Convention Detection**

**Goal:** Analyze graph metadata to detect coding conventions used consistently across the codebase.

**Requirements:** R6, R7, R8, R9

**Dependencies:** Phase 1 graph (needs populated nodes with metadata)

**Files:**
- Create: `src/intelligence/conventions.ts`
- Test: `test/unit/intelligence/conventions.test.ts`

**Approach:**
Detect these conventions by querying graph node metadata:
- **Naming:** file naming (kebab-case, camelCase, PascalCase), function naming, class naming, constant naming (UPPER_CASE)
- **Async patterns:** what % of async functions use try/catch vs no error handling
- **Export style:** named exports vs default exports — which is dominant
- **Import style:** relative paths vs aliases, extension usage
- **Error handling:** custom error classes vs plain Error
- **Visibility:** what % of top-level declarations are exported

For each convention, compute the consistency percentage. Only include in output if ≥80%.

Return a `Convention[]` array where each convention has: `name`, `pattern`, `consistency` (0-1), `example`.

Format as concise lines: "Always use named exports (95% of files)" or "Functions use camelCase (100%)"

**Patterns to follow:**
- `src/extract/features.ts` for querying graph metadata in batch

**Test scenarios:**
- Detects camelCase function naming from 100% consistent codebase
- Detects named export preference from 90% consistent codebase
- Does NOT report a convention if only 60% consistent
- Returns empty array for a codebase with no consistent patterns

**Verification:**
- Run on Kodegraf's own codebase and verify detected conventions match reality

---

- [ ] **Unit 4: Architecture Map Generator**

**Goal:** Generate a compact architecture summary from graph data — features, hubs, dependencies.

**Requirements:** R10, R11, R12

**Dependencies:** Phase 1 graph

**Files:**
- Create: `src/intelligence/architecture.ts`
- Test: `test/unit/intelligence/architecture.test.ts`

**Approach:**
Query existing graph data:
- Feature clusters: `graph.getFeatures()` → list features with module counts
- Hub files: top 5 modules by incoming edge count with dependent counts
- Dependency flow: for each feature, list which other features it depends on
- Tech stack: from `build_meta` language stats
- Total: node count, edge count, file count

Format as ~15-20 lines of concise text:
```
Codebase: 63 TypeScript files, 320 symbols, 4 features
Features: auth (8 files), billing (6 files), dashboard (4 files), shared (12 files)
Hub files (change carefully): auth.server.ts (14 deps), db.server.ts (22 deps)
Dependencies: billing → auth, dashboard → auth + billing
```

**Patterns to follow:**
- `src/commands/stats.ts` for querying graph data

**Test scenarios:**
- Generates summary from a populated graph
- Hub files are sorted by dependent count
- Feature dependencies show correct flow
- Output is under 20 lines

**Verification:**
- Run on Kodegraf's own graph, verify summary is accurate and compact

---

- [ ] **Unit 5: Smart CLAUDE.md Generator**

**Goal:** `kodegraf generate-rules` produces/updates CLAUDE.md with mistake memory, conventions, and architecture map — all under 50 lines.

**Requirements:** R13, R14, R15, R16

**Dependencies:** Units 1, 3, 4

**Files:**
- Create: `src/intelligence/rules-generator.ts` (orchestrates all three sections, writes CLAUDE.md)
- Create: `src/commands/generate-rules.ts`
- Modify: `src/cli.ts` (wire command)
- Modify: `src/core/config.ts` (add `intelligence` config section with `auto_generate_rules` boolean)
- Modify: `src/extract/extractor.ts` (optionally call generate-rules after build)
- Test: `test/unit/intelligence/rules-generator.test.ts`
- Test: `test/integration/generate-rules.test.ts`

**Approach:**
- Read existing CLAUDE.md if it exists
- Find `<!-- kodegraf:start -->` / `<!-- kodegraf:end -->` markers
- If markers exist, replace content between them
- If no markers, append at end with markers
- Generated content has 3 sections:
  1. **Common Mistakes** (~10 lines): from `getTopHallucinations(10)`, formatted as "Wrong: X → Correct: Y"
  2. **Coding Conventions** (~15 lines): from convention detector, formatted as concise rules
  3. **Architecture** (~15 lines): from architecture map, formatted as compact summary
- User-written content outside markers is preserved

**Patterns to follow:**
- `src/vault/generator.ts` for file generation pattern

**Test scenarios:**
- Generates CLAUDE.md from scratch when none exists
- Updates only Kodegraf sections when markers exist
- Preserves user content outside markers
- Total generated content is under 50 lines
- Empty mistake memory → section says "No common mistakes recorded yet"
- Running twice produces identical output (idempotent)

**Verification:**
- `kodegraf generate-rules` on the Kodegraf codebase produces a CLAUDE.md under 50 lines
- Existing user content is preserved after re-running

---

- [ ] **Unit 6: Post-Write Hook + Auto-Learn**

**Goal:** Configure a Claude Code hook that runs `kodegraf check` after every file write, feeds errors back to Claude, and stores new mistakes in memory.

**Requirements:** R17, R18, R19, R20, R21

**Dependencies:** Units 1, 5

**Files:**
- Create: `src/commands/hook-check.ts` (the hook handler script: reads stdin, runs check, outputs JSON)
- Modify: `src/commands/init.ts` (add hook configuration to `.claude/settings.json` during init)
- Test: `test/unit/commands/hook-check.test.ts`

**Approach:**
- The hook handler (`hook-check.ts`) is a standalone script that:
  1. Reads JSON from stdin (gets `tool_input.file_path`)
  2. Runs `runChecks` on that file against the graph
  3. Filters to failures only
  4. For each failure with a suggestion, stores a hallucination via `addHallucination()`
  5. Formats failures as concise text (1 line per failure)
  6. Outputs JSON: `{ "hookSpecificOutput": { "additionalContext": "Kodegraf check: ..." } }`
  7. If no failures, outputs nothing (don't clutter Claude's context with passes)

- `kodegraf init` adds to `.claude/settings.json`:
  ```json
  {
    "hooks": {
      "PostToolUse": [{
        "matcher": "Write|Edit",
        "hooks": [{
          "type": "command",
          "command": "node /path/to/kodegraf/dist/hook-check.js",
          "timeout": 10
        }]
      }]
    }
  }
  ```

- Add `hook-check.ts` as a new tsup entry point

**Patterns to follow:**
- Hook stdin/stdout JSON format from Claude Code docs
- `src/check/checker.ts` runChecks for the actual validation

**Test scenarios:**
- Hook receives file path from stdin JSON, runs checks, returns failures
- Hook stores failures as hallucinations
- Hook outputs nothing when all checks pass (no noise)
- Hook completes within 10 seconds on a typical file
- Hook handles missing graph gracefully (outputs warning, doesn't crash)

**Verification:**
- After setup, Claude writes a file with a bad import → hook fires → Claude sees "FAIL: import path doesn't exist" → Claude fixes it
- The bad import is stored in hallucination memory → next `generate-rules` includes it in "common mistakes"

## System-Wide Impact

- **CLAUDE.md is the integration surface:** All intelligence flows through CLAUDE.md. No MCP, no special tools. Claude reads it every session — that's the contract.
- **Hook is the feedback loop:** Post-write hook → check → store mistakes → regenerate rules → Claude reads updated rules next session. Self-improving cycle.
- **Graph is the data source:** All intelligence (conventions, architecture, mistakes) comes from the existing graph + hallucinations table. No new data stores.
- **Backward compatible:** Existing CLI commands (build, check, query, etc.) continue to work unchanged. The intelligence layer is additive.
- **Hook performance:** Must complete in <10 seconds. The check system already runs in <2 seconds for single files. The hook adds ~100ms for stdin parsing and hallucination storage.

## Risks & Dependencies

- **Hook reliability:** If the hook crashes, Claude Code may show an error. Mitigation: wrap everything in try/catch, always exit 0, output error as systemMessage not additionalContext.
- **CLAUDE.md context rot:** Even 50 lines might be too much if Claude's context is already large. Mitigation: keep each section under 15 lines, use concise formats, measure if Claude actually follows the rules.
- **Convention detection accuracy:** False convention detection could make Claude follow wrong patterns. Mitigation: 80% threshold, only surface obvious patterns, let users override via config.
- **Hook path hardcoding:** The hook command needs the absolute path to the hook script. Mitigation: `kodegraf init` writes the path based on current installation location.

## Sources & References

- **Origin document:** [docs/brainstorms/2026-03-28-kodegraf-v2-intelligence-requirements.md](docs/brainstorms/2026-03-28-kodegraf-v2-intelligence-requirements.md)
- Claude Code hooks docs (from update-config skill)
- Related code: `src/core/graph.ts`, `src/check/checker.ts`, `src/check/types.ts`, `src/extract/extractor.ts`
