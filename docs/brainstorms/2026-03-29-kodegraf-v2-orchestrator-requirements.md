---
date: 2026-03-29
topic: kodegraf-v2-intelligent-orchestrator
---

# Kodegraf v2 — The Intelligent Agent Orchestrator

## Problem Frame

AI coding agents can write code. The bottleneck is the human managing them — triggering workflow steps, checking CI, copy-pasting errors back, reviewing PRs, resolving conflicts. You've automated engineering and replaced it with bad project management.

Existing orchestrators (ComposioHQ/agent-orchestrator) solve the coordination problem but are **blind to your codebase**. They assign tasks without knowing which files conflict, which symbols agents will hallucinate, or what context would prevent failures.

Kodegraf already has the codebase intelligence (knowledge graph, DiffGuard validation, MCP tools). The pivot: evolve Kodegraf from a static analysis tool into **the only orchestrator that actually understands your code**. The graph becomes the brain; orchestration becomes the body.

**Target user:** Solo AI-first developer (you) running the compound-engineering workflow who wants to go from manually triggering each step to a fully automated, self-improving, parallel agent system.

## Vision

```
You describe a feature
    ↓
Kodegraf decomposes it using the dependency graph into parallel tasks
    ↓
Multiple Claude Code sessions work in isolated worktrees
    ↓
DiffGuard validates each agent's output in real-time
    ↓
Pipeline automation handles CI failures, PR comments, workflow transitions
    ↓
Self-improving loop learns what worked and adjusts for next time
    ↓
You make decisions. Everything else is automatic.
```

## Requirements

### System 1: Self-Improving Loop (Ship First)

**Signal Collection**
- R1. Automatically collect DiffGuard check results per file per session: what was caught, what category (enum, import, signature, etc.), severity, whether the agent self-corrected.
- R2. Collect CI outcomes from GitHub via `gh` after each PR push: pass/fail, which checks failed, failure logs.
- R3. Collect PR lifecycle data: number of review cycles, time to merge, number of fix commits, whether review comments were auto-resolved or needed human input.
- R4. Ingest compound learnings from `docs/solutions/*.md` — these are already structured post-mortems from `/ce:compound`.
- R5. Parse Claude Code session metadata from JSONL event files: model used, token count, tool call count, duration, number of retries.
- R6. All signals stored in the existing SQLite database (new tables alongside the graph).

**Analysis Engine**
- R7. Aggregate signals into a session scorecard: overall quality score, failure categories, fix cycle count, time efficiency.
- R8. Identify patterns across sessions: "enum-heavy files always need extra context", "cross-module changes fail CI 80% of the time on first push", "auth-related tasks take 3x longer."
- R9. Rank failure patterns by impact: frequency x severity. Surface the top 10 patterns that, if fixed, would most improve agent success rate.
- R10. Track improvement over time: "last week 60% first-pass CI success, this week 78%."

**Automatic Improvement**
- R11. Generate targeted CLAUDE.md rules from measured failures only. Every rule is earned by data, never speculative. Maximum 15 rules.
- R12. Auto-update hooks: if a file area consistently causes hallucinations, tighten DiffGuard checks for that area (e.g., always validate enum values in `src/models/`).
- R13. Generate "session primers" — pre-loaded context for common task types. If auth tasks always fail without seeing `src/auth/`, auto-include that context when an auth-related task starts.
- R14. Auto-expire stale rules: if a rule hasn't prevented a failure in 30 days, remove it. Rules must continuously earn their place.

**Observability**
- R15. `kodegraf insights` command shows the current state: session history, quality trends, active rules and their hit rates, top failure patterns.
- R16. `kodegraf insights --json` for programmatic access.

### System 2: Pipeline Automation + Reactions

**Workflow Automation**
- R17. Define workflows as composable pipelines in config (YAML or JSON). Default pipeline matches the compound-engineering flow: brainstorm → plan → work → QA → review → compound.
- R18. Each pipeline step can be: a compound-engineering skill invocation, a shell command, a Kodegraf command, or a custom script.
- R19. Pipeline steps can have conditions: "run QA only if /ce:work produced changes", "skip review if changes are docs-only."
- R20. Pipeline can be triggered manually (`kodegraf run <pipeline>`) or automatically via reactions.

**Event Reactions**
- R21. React to CI failures: automatically spawn an agent session with failure logs injected as context. Agent reads logs and pushes fixes.
- R22. React to PR review comments: route comments to the agent session that created the PR, with full context. Agent addresses each comment and pushes.
- R23. React to PR approval: notify via configured channel (terminal, system notification, or webhook).
- R24. React to merge conflicts: detect conflicts early using the dependency graph, alert before agents collide.
- R25. Reactions are configurable in `kodegraf.config.yaml` with sensible defaults.

**GitHub Integration**
- R26. Watch for GitHub events via polling (`gh` CLI) or webhooks (optional, for faster response).
- R27. Enrich PRs with Kodegraf context: impact analysis (what files are affected), dependency warnings, DiffGuard results as PR comments.

### System 3: Parallel Agents + Smart Decomposition

**Task Decomposition**
- R28. Given a feature description, use the dependency graph to identify which files/modules will be touched.
- R29. Partition the work into parallelizable sub-tasks where no two tasks modify the same files or closely-coupled modules.
- R30. For each sub-task, generate a focused prompt that includes: the task description, relevant file context (from the graph), boundary constraints ("do not modify files outside src/auth/"), and known pitfalls (from the self-improving loop).
- R31. `kodegraf decompose "feature description"` shows the proposed task breakdown before execution.

**Session Management**
- R32. Spawn multiple Claude Code sessions, each in an isolated git worktree.
- R33. Each session gets its own branch, its own worktree, and its own Kodegraf context (DiffGuard runs per-session).
- R34. Monitor session status: active, idle, waiting for CI, errored, completed.
- R35. `kodegraf sessions` shows all active sessions with status, current file, last activity.
- R36. `kodegraf session <id>` attaches to a session (via tmux or process).

**Conflict Prevention**
- R37. Before spawning parallel tasks, check the dependency graph for potential conflicts: files imported by both tasks, shared types, circular dependencies.
- R38. If conflicts are detected, either serialize those tasks or add explicit coordination prompts ("task A will create the interface, task B will consume it — wait for task A's PR to merge first").

### System 4: Semantic Retrieval (Context Engine)

- R39. During `kodegraf build`, chunk codebase into semantic units (function-level, with surrounding imports and type context).
- R40. Generate embeddings using a local model (onnx/all-MiniLM-L6-v2 or similar). Zero API cost, CPU-only.
- R41. Store embeddings alongside the graph database.
- R42. `kodegraf retrieve "query"` returns the top-K most relevant code chunks with file paths and line numbers.
- R43. Expose as MCP tool (`kodegraf_retrieve`) for agents to call on demand.
- R44. Used by the self-improving loop: session primers auto-retrieve relevant context based on task description.
- R45. Retrieval latency < 500ms for codebases up to 5000 chunks.

## Success Criteria

**Self-Improving Loop (Phase 1):**
- `kodegraf insights` shows a clear quality trend across sessions
- Generated CLAUDE.md rules are under 15 lines, every line backed by data
- After 10+ sessions, measurable improvement in first-pass CI success rate
- Rules auto-expire when no longer needed

**Pipeline Automation (Phase 2):**
- CI failure → agent auto-fix → push works end-to-end without human intervention
- PR review comment → auto-address → push works end-to-end
- Full compound-engineering pipeline runs with zero manual step triggers

**Parallel Agents (Phase 3):**
- 3-5 agents running simultaneously on isolated worktrees without merge conflicts
- Kodegraf correctly identifies non-conflicting tasks from a feature description
- Session dashboard shows real-time status of all active agents

**Semantic Retrieval (Phase 4):**
- `kodegraf retrieve "auth"` returns actual auth functions in < 500ms
- Session primers automatically include relevant context, reducing hallucination rates

## Scope Boundaries

- **CLI-first.** No web dashboard in v2. Web dashboard is a future phase.
- **Claude Code only.** No Aider, Codex, or other agent runtime support initially. Plugin architecture allows adding these later.
- **GitHub only.** No Linear, Jira, or other tracker support initially.
- **TypeScript/JavaScript parsing only.** Other languages come later via tree-sitter parsers.
- **Local only.** No cloud services, no API keys required (except GitHub token for `gh`). Embeddings are local.
- **Single machine.** No Docker/K8s runtimes. tmux/process-based sessions on your dev machine.
- **Evolve, don't rewrite.** Keep v1's graph extraction, DiffGuard, MCP tools, hooks. Refactor architecture to be more modular/event-driven. Add new systems incrementally.

## Key Decisions

- **Self-improving loop first:** This is the highest-leverage investment. It compounds — every session makes future sessions better. And it builds on v1's existing hallucination tracking and DiffGuard.
- **Evolve v1, don't rewrite:** The knowledge graph, DiffGuard, MCP tools, and hooks are working infrastructure. Modularize and extend, don't throw away.
- **Fully automatic improvement:** Signals collected silently, rules generated automatically, stale rules auto-expire. No manual intervention required for the loop to work.
- **Dependency graph is the differentiator:** Smart decomposition (knowing which tasks can parallelize safely) and conflict prevention are things no other orchestrator does. This is Kodegraf's moat.
- **Subsumes v2 rethink:** The failure profiler idea (R1-R8 from the rethink doc) is absorbed into the self-improving loop with richer, real-world signals instead of synthetic evals. Semantic retrieval stays as System 4.
- **Compound-engineering integration:** This enhances the existing workflow, not replaces it. Pipeline automation wraps `/ce:brainstorm → /ce:plan → /ce:work → /qa-loop → /ce:review → /ce:compound` into an automatable pipeline.

## Phased Shipping Plan

| Phase | System | Dependencies | Approximate Scope |
|-------|--------|-------------|-------------------|
| 1 | Self-Improving Loop | v1 graph + DiffGuard | Signal collection, analysis, auto-rules |
| 2 | Pipeline Automation + Reactions | Phase 1 (for smart reactions) | Workflow engine, GitHub event handling |
| 3 | Parallel Agents + Smart Decomposition | Phase 1 + 2 (for monitoring) | Worktree management, task splitting, session management |
| 4 | Semantic Retrieval | Phase 1 (for auto-context) | Local embeddings, vector search, MCP tool |

Each phase is independently valuable. Phase 1 makes your current single-agent workflow better. Phase 2 automates it. Phase 3 parallelizes it. Phase 4 makes every agent smarter.

## Dependencies / Assumptions

- Claude Code installed and available as `claude` CLI command
- Claude Code writes JSONL event files that are parseable for session metadata
- `gh` CLI installed and authenticated for GitHub integration
- tmux available for parallel session management
- Node.js >= 18
- ~80MB disk space for embedding model (Phase 4)
- Existing Kodegraf v1 graph infrastructure (graph extraction, DiffGuard, MCP, hooks)

## Outstanding Questions

### Resolve Before Planning
(None — all blocking questions resolved.)

### Deferred to Planning
- [Affects R5][Resolved context] Claude Code session files are at `~/.claude/projects/<encoded-path>/<session-uuid>.jsonl`. Format: one JSON object per line. Types: `system`, `user`, `assistant`, `file-history-snapshot`, `queue-operation`, `last-prompt`. Assistant messages include `model`, `usage` (input_tokens, output_tokens, cache tokens), `content` (with tool_use blocks). Subagent sessions in `<session-uuid>/subagents/`. This is an undocumented internal format — plan should handle schema changes gracefully.
- [Affects R6][Technical] Schema design for signal storage: extend existing SQLite tables or add new ones? Need to balance query performance with graph integrity.
- [Affects R8][Needs research] What ML/statistical approach for pattern detection across sessions? Simple frequency counting may suffice initially vs. more sophisticated clustering.
- [Affects R17][Technical] Pipeline config format: YAML vs extending the existing `kodegraf.config.json`? Need to evaluate what's most natural for defining workflow steps.
- [Affects R26][Technical] GitHub event watching: `gh` polling interval vs. webhook setup. Polling is simpler but has latency; webhooks need a local server.
- [Affects R32][Needs research] Claude Code session spawning: can we programmatically start `claude` in a tmux session and inject an initial prompt? Need to verify CLI flags.
- [Affects R40][Needs research] Best local embedding model for code: all-MiniLM-L6-v2 vs code-specific models (CodeBERT, StarEncoder). Need to test retrieval quality on real code.
- [Affects R37][Technical] Conflict detection granularity: file-level (simple) vs function-level (precise but complex). File-level may be good enough for v2.

## Next Steps

→ `/ce:plan` for Phase 1 (Self-Improving Loop) implementation planning
