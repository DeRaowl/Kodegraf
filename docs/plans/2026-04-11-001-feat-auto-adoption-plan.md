---
title: "feat: Zero-manual-step auto-adoption — match and exceed code-review-graph"
type: feat
status: active
date: 2026-04-11
---

# Kodegraf Auto-Adoption — 5-Layer Reinforcement

## Goal

Make Claude automatically use Kodegraf tools with ZERO manual steps after `kodegraf install`.
Target: 50% more efficient than code-review-graph (7x-40x token reduction vs their 4.9x-27.3x).

## The 5 Layers (ported from code-review-graph, enhanced for Kodegraf)

### Layer 1: MCP Server Registration — DONE
`.mcp.json` with full path to `kodegraf-mcp`. Detected 4 platforms.

### Layer 2: CLAUDE.md/AGENTS.md Injection — TODO
The CRITICAL layer. `kodegraf install` must append a marker-guarded block to:
- `CLAUDE.md` — "ALWAYS use Kodegraf MCP tools BEFORE Grep/Glob/Read"
- `AGENTS.md` — same instruction for Cursor/other agents
- `.cursorrules` — same for Cursor legacy format
- `.windsurfrules` — same for Windsurf

This is NOT manual — the `install` command does it programmatically with idempotent markers.
code-review-graph uses `<!-- code-review-graph MCP tools -->` as marker.

### Layer 3: Claude Code Hooks — TODO
Write to `.claude/settings.json`:
```json
{
  "hooks": {
    "PostToolUse": [{
      "matcher": "Edit|Write|Bash",
      "command": "kodegraf update --fast",
      "timeout": 5000
    }],
    "SessionStart": [{
      "command": "kodegraf session-greeting",
      "timeout": 3000
    }]
  }
}
```

`session-greeting`: Prints graph stats + "Knowledge graph available. Use Kodegraf MCP tools."
This is what Claude reads at session start — without it, Claude doesn't know the graph exists.

`PostToolUse`: Auto-updates graph after every file edit. Graph is always fresh.

### Layer 4: Skills — TODO
Create `.claude/skills/` with 4 workflow skills:
- `explore-codebase.md` — Navigate architecture via graph
- `review-changes.md` — Risk-scored code review
- `debug-issue.md` — Trace call chains
- `refactor-safely.md` — Rename preview, dead code

### Layer 5: MCP Prompts + Hints — PARTIALLY DONE
Prompts registered. Need to add:
- `_hints` in every tool response: `next_steps`, `related`, `warnings`
- `get_minimal_context` tool that returns ~100 tokens + next_tool_suggestions
- Workflow adjacency graph for intelligent hint generation

## What Makes Us 50% Better Than code-review-graph

### Speed (Rust vs Python)
- code-review-graph: ~10s build for 500 files (Python)
- Kodegraf: ~5s build for 693 files already, target <2s with parallel I/O
- Their incremental: <2s. Ours: 0.5s already.

### DiffGuard (They Don't Have This)
- Write-time validation catches hallucinations BEFORE file is saved
- 12 check types with fuzzy "Did you mean?" suggestions
- This is our #1 differentiator — zero competition

### Self-Improving Loop (They Don't Have This)
- Signal collection → pattern detection → auto-generated CLAUDE.md rules
- Tool gets smarter every session — no other tool compounds knowledge

### Token Efficiency Target
- Their minimal context: ~100-200 tokens per tool response
- Ours should: ~50-100 tokens in minimal mode, with `detail_level` parameter
- Every tool response should include `_hints.next_steps` to prevent Claude from
  calling unnecessary follow-up tools

## Implementation Units

- [ ] **Unit 1: Programmatic CLAUDE.md/AGENTS.md injection**
  - Marker-guarded idempotent block
  - "ALWAYS use Kodegraf MCP tools BEFORE Grep/Glob/Read"
  - Tool reference table
  - Install writes it, not the user

- [ ] **Unit 2: PostToolUse + SessionStart hooks in .claude/settings.json**
  - PostToolUse: `kodegraf update --fast` on Edit|Write|Bash
  - SessionStart: Print graph stats + behavioral greeting
  - Merge with existing settings.json (don't overwrite)
  - Add `kodegraf session-greeting` CLI command

- [ ] **Unit 3: Skill files in .claude/skills/**
  - explore-codebase.md, review-changes.md, debug-issue.md, refactor-safely.md
  - Each skill specifies exact tool call sequence
  - Token efficiency preamble in every skill

- [ ] **Unit 4: Hints in every tool response**
  - `_hints.next_steps`: What tool to call next
  - `_hints.warnings`: Test gaps, risk scores
  - Workflow adjacency graph for intelligent suggestion
  - Filter out already-called tools

- [ ] **Unit 5: `get_minimal_context` tool**
  - Entry point tool that returns ~50 tokens
  - Includes: graph stats, task-relevant suggestions
  - `next_tool_suggestions` based on task description

- [ ] **Unit 6: `kodegraf update --fast` for hook usage**
  - Skip flows/communities, only update changed file nodes+edges
  - Target: <1s for single file change
  - Silent (no stdout) when called from hooks

- [ ] **Unit 7: Benchmark evaluation system**
  - Token counting: compare graph context vs naive file reading
  - Test against real repos: percy-api, frontend, percy-web
  - Automated benchmark report
  - Target metrics: 7x-40x token reduction

- [ ] **Unit 8: Complete 19-language support**
  - Upgrade tree-sitter to 0.26
  - Re-enable: PHP, Kotlin, Swift, Lua, R, Dart, Perl, Solidity
  - Vue SFC parsing
  - Jupyter notebook parsing
