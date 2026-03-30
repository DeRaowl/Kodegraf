# Kodegraf

A self-improving codebase intelligence layer for AI coding agents. Kodegraf builds a knowledge graph from your code, validates agent output in real-time, and automatically learns what your AI gets wrong — then fixes it.

## The Problem

AI coding agents hallucinate. They guess import paths, invent enum values, call functions that don't exist. You catch these mistakes in code review, CI fails, you paste the error back, the agent fixes it. Repeat.

Kodegraf breaks this cycle. It builds a queryable graph of every function, type, enum, import, and export in your codebase. When an agent writes code, Kodegraf validates it against the graph in real-time. When mistakes happen, Kodegraf records them, detects patterns, and generates targeted rules so the agent stops making them.

Every session makes the next one better.

## How It Works

```
Your codebase
    |
    v
kodegraf build        Parse with tree-sitter, build knowledge graph
    |
    v
Claude Code writes    Agent writes code in your project
    |
    v
PostToolUse hook      DiffGuard validates every Write/Edit against the graph
    |
    v
Signal collection     Failures recorded with session, file, check type
    |
    v
Pattern detection     "Import hallucinations in src/auth/ — 23 times"
    |
    v
Auto-generated rules  CLAUDE.md updated: "Verify imports from src/auth/"
    |
    v
Agent reads rules     Next session, fewer mistakes. Loop compounds.
```

## Quick Start

```bash
# Install
npm install -g kodegraf

# Initialize in your project
cd your-project
kodegraf init

# Build the knowledge graph
kodegraf build

# Start using Claude Code — Kodegraf works automatically via hooks
```

`kodegraf init` sets up everything:
- `.kodegraf/config.json` with auto-detected languages, frameworks, scan patterns
- `.claude/settings.json` with PostToolUse and SessionStart hooks
- `.kodegraf/graph.db` added to `.gitignore`

## Features

### Knowledge Graph

Parses your codebase with tree-sitter and builds a SQLite graph of every symbol:

```bash
kodegraf find UserRole           # Find any symbol by name
kodegraf enum-values UserRole    # Get valid enum values
kodegraf exports src/auth.ts     # What does this file export?
kodegraf deps src/routes/api.ts  # What does this file depend on?
kodegraf dependents src/auth.ts  # What breaks if I change this?
```

### DiffGuard Validation

12 check types that catch hallucinations in real-time:

| Check | What it catches |
|-------|----------------|
| `import-exists` | Import paths that don't exist |
| `enum-value` | Enum values that aren't valid |
| `fn-exists` | Function calls to non-existent functions |
| `fn-signature` | Wrong parameter counts or types |
| `export-exists` | Exports that don't exist in the module |
| `type-field` | Type/interface fields that don't exist |
| `boundary` | Cross-boundary imports that violate module rules |
| `deprecated` | Usage of deprecated symbols |
| `model-name` | Invalid model/class names |
| `env-var-defined` | Environment variables not in `.env` |
| `route-handler` | Invalid route handler references |
| `test-exists` | Test files that should exist but don't |

### Self-Improving Loop

Kodegraf automatically collects signals from every coding session:

- **DiffGuard results** — what was caught, self-corrections tracked
- **CI outcomes** — pass/fail via `gh` CLI
- **PR lifecycle** — review cycles, time to merge
- **Session metadata** — model, tokens, duration from Claude Code

These signals feed an analysis engine that detects patterns and generates targeted CLAUDE.md rules:

```bash
kodegraf insights              # Quality dashboard
kodegraf insights --json       # Machine-readable output
kodegraf collect --recent      # Pull CI/PR data from GitHub
kodegraf collect --sessions    # Parse Claude Code session files
```

Rules are earned by data (max 15), auto-expire after 30 days of inactivity, and continuously evolve as your codebase changes.

### MCP Server

7 tools exposed to Claude Code via the Model Context Protocol:

| Tool | Purpose |
|------|---------|
| `kodegraf_find` | Symbol lookup by name |
| `kodegraf_enum_values` | Get valid enum values |
| `kodegraf_exports` | List file exports |
| `kodegraf_deps` | Show file dependencies |
| `kodegraf_dependents` | Show reverse dependencies |
| `kodegraf_check` | Validate a file against the graph |
| `kodegraf_insights` | Get quality metrics and failure patterns |

Add to `.mcp.json`:
```json
{
  "mcpServers": {
    "kodegraf": {
      "command": "npx",
      "args": ["kodegraf-mcp"]
    }
  }
}
```

### Obsidian Vault

Generates a browsable vault of your codebase at `.kodegraf/vault/`:

- One page per module, type, and enum
- Backlinks and cross-references
- Mermaid dependency diagrams
- Feature clustering via Louvain community detection
- Risk scores and hub file detection

### Codebase Analysis

```bash
kodegraf query "auth functions"  # Natural language search
kodegraf hubs                    # High-coupling files
kodegraf cycles                  # Circular dependencies
kodegraf boundaries              # Module boundary violations
kodegraf hotspots                # Most-changed files (git history)
kodegraf gaps                    # Files missing test coverage
kodegraf stale                   # Files untouched for 3+ months
kodegraf stats                   # Graph health overview
```

## Architecture

```
src/
  core/           Graph database (SQLite), config, file walking
  extract/        Tree-sitter parsing, feature detection, risk scoring
  check/          DiffGuard validation engine (12 check types)
  signals/        Self-improving loop: signal store, analyzer, rule engine
  intelligence/   CLAUDE.md generation, Claude memory integration
  query/          Natural language query engine
  vault/          Obsidian vault generator
  commands/       CLI command handlers
```

**Stack:** TypeScript, better-sqlite3, tree-sitter (WASM), Commander, Zod

## Requirements

- Node.js >= 18
- A TypeScript or JavaScript codebase (more languages coming)
- Claude Code (for hooks and MCP integration)
- `gh` CLI (optional, for CI/PR signal collection)

## Configuration

`.kodegraf/config.json` is auto-generated by `kodegraf init`. Key options:

```jsonc
{
  "scan": {
    "include": ["src/**"],        // What to scan
    "exclude": ["node_modules"],  // What to skip
    "languages": ["typescript"]   // Detected languages
  },
  "checks": {
    "severities": {
      "import-exists": "error",   // Per-check severity
      "enum-value": "error",
      "boundary": "warning"
    }
  },
  "vault": {
    "output_dir": ".kodegraf/vault",
    "include_mermaid": true
  }
}
```

## Roadmap

Kodegraf v2 is being built in phases:

- [x] **Phase 1: Self-Improving Loop** — Signal collection, pattern detection, data-driven rules
- [ ] **Phase 2: Pipeline Automation** — Automated workflow transitions, CI/PR reactions
- [ ] **Phase 3: Parallel Agents** — Multi-agent orchestration with dependency-aware task decomposition
- [ ] **Phase 4: Semantic Retrieval** — Local embeddings for on-demand code context

## Contributing

Contributions welcome. The codebase is TypeScript with vitest for testing.

```bash
git clone https://github.com/yourusername/kodegraf.git
cd kodegraf
npm install
npm run build
npm test
```

To use your local build in another project:
```bash
npm link                     # From the Kodegraf directory
cd /path/to/other-project
kodegraf init && kodegraf build
```

## License

MIT
