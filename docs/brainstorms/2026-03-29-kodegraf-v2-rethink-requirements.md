---
date: 2026-03-29
topic: kodegraf-v2-rethink
---

# Kodegraf v2 — Measure, Learn, Retrieve

## Problem Frame

AI coding assistants hallucinate internal APIs. The current Kodegraf approach (dump architecture/conventions into CLAUDE.md) doesn't work — the output quality is poor and Claude ignores large context. We need a fundamentally different approach:

1. **Measure** where Claude specifically fails on YOUR codebase (not generic failures — YOUR enum values, YOUR function names)
2. **Learn** from those failures — generate only the rules that fix measured problems
3. **Retrieve** relevant code context on demand — not upfront dumps, but semantic search when Claude needs it

## Requirements

### System 1: Failure Profiler

- R1. Generate eval tasks from the knowledge graph: "What params does `requireAuth` take?", "What are valid UserRole values?", "What model handles preferences?" — one task per significant symbol.
- R2. Run eval tasks via Claude CLI (`claude --print`). No API key needed — uses existing Claude subscription.
- R3. Score responses deterministically against graph ground truth. Exact match for enum values, substring match for function names, param count for signatures.
- R4. Build a failure profile: per-symbol accuracy, per-category accuracy (enums, functions, imports, types), overall accuracy percentage.
- R5. Identify the top N failures — the specific things Claude gets wrong most often on this codebase.
- R6. Run in 3 rounds like LLM-fit: (1) baseline (no context), (2) with compact codebase summary, (3) with detailed vault content. The delta shows whether providing context helps.
- R7. `kodegraf profile` command runs the full evaluation and generates a failure report.
- R8. `kodegraf profile --compare` runs against multiple models if configured.

### System 2: Targeted Rules (from measured failures)

- R9. From the failure profile, generate ONLY rules for things Claude gets wrong. No speculative rules.
- R10. Each rule is one line: "UserRole values: ADMIN, MEMBER, VIEWER (not USER, MODERATOR)" — earned by a measured failure.
- R11. Maximum 10-15 rules. If Claude gets 50 things wrong, show the 15 most impactful.
- R12. Rules go into CLAUDE.md with markers. Auto-updated after each `kodegraf profile` run.
- R13. Rules also written to Claude memory system for cross-session persistence.
- R14. As Claude improves (or codebase changes), stale rules auto-expire.

### System 3: Semantic Retrieval

- R15. During `kodegraf build`, chunk codebase into semantic units (function-level: each function/class/type is a chunk with its surrounding context).
- R16. Generate embeddings using a local model (onnx/all-MiniLM-L6-v2, ~80MB, CPU-only). Zero API cost.
- R17. Store embeddings in a local vector store alongside the graph database.
- R18. `kodegraf retrieve "billing authentication"` returns the 5 most relevant code chunks with file paths and line numbers.
- R19. Expose retrieval as an MCP tool (`kodegraf_retrieve`) so Claude can call it on demand while writing code.
- R20. Retrieval is fast (<500ms for a query against 1000+ chunks).

### Integration

- R21. `kodegraf build` = extract graph + generate embeddings + generate vault (unchanged)
- R22. `kodegraf profile` = run eval + build failure profile + generate targeted rules + update CLAUDE.md
- R23. Post-write hook continues to work: check files, store failures, feed back to Claude
- R24. SessionStart hook: sync graph only (no more dumping architecture into CLAUDE.md)
- R25. MCP server exposes `kodegraf_retrieve` for semantic search alongside existing tools

## Success Criteria

- `kodegraf profile` produces a clear report: "Claude gets 72% right on this codebase. Biggest failures: enum values (40% accuracy), import paths (65% accuracy)"
- Generated CLAUDE.md rules are under 15 lines and every line addresses a measured failure
- `kodegraf retrieve "auth"` returns the actual auth functions with full context in <500ms
- After running `profile` + generating rules, re-running profile shows measurable improvement (delta)
- Works fully local — no API keys, no cloud services

## Scope Boundaries

- Local embeddings only (no API embedding calls)
- Claude CLI for eval (no API key requirement)
- Still TypeScript/JavaScript focus for v2
- MCP is supplementary (retrieval tool), not primary integration
- The primary integration is CLAUDE.md rules (which Claude reads automatically)
- No UI — CLI only

## Key Decisions

- **Measure then fix, not guess then dump:** Every rule in CLAUDE.md is backed by data from `kodegraf profile`. No speculative convention detection.
- **Claude CLI for eval:** Uses `claude --print` like LLM-fit's claude-code provider. Zero API cost. Uses existing subscription.
- **Local embeddings:** onnx/all-MiniLM-L6-v2 for zero-cost semantic retrieval. ~80MB model, runs on CPU.
- **Function-level chunks for embeddings:** Each function/class/type is a chunk (not file-level, not line-level). Includes surrounding imports and type definitions for context.
- **3-round evaluation:** Baseline → with summary → with full context. Measures the ROI of providing context.
- **Keep the working parts:** graph extraction, vault generation, check system, post-write hook all stay. Only the CLAUDE.md content generation changes.

## Dependencies / Assumptions

- Claude CLI installed (`claude` command available)
- Node.js >= 18
- ~80MB disk space for the embedding model (auto-downloaded on first use)
- Existing Kodegraf graph infrastructure (Phase 1-2 already built)

## Outstanding Questions

### Deferred to Planning
- [Affects R16][Needs research] Best local embedding model for code: all-MiniLM-L6-v2 vs code-specific models (e.g., codebert). Need to test retrieval quality.
- [Affects R17][Technical] Vector store implementation: use sqlite-vss (SQLite extension for vector search) or a simple flat file with brute-force cosine similarity?
- [Affects R2][Technical] Claude CLI rate limiting: how many eval tasks can we run per minute? LLM-fit uses 500ms delay.
- [Affects R6][Technical] What context to provide in round 2 (compact summary) vs round 3 (full API)? Round 2 could be the vault README, round 3 could be relevant vault files.
- [Affects R15][Technical] Chunk size and overlap strategy for code embeddings.

## Next Steps

-> `/ce:plan` for implementation planning
