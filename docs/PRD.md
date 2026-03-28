# Kodegraf — The Living Codebase Knowledge Graph

## Product Requirements Document v4

---

## One-liner

An open-source CLI that builds a living knowledge graph from your codebase — browsable in Obsidian, queryable via CLI, and used by CI to catch AI hallucinations — without feeding a single extra token to any AI tool.

---

## Table of Contents

1. [Problem Statement & Key Insight](#1-problem-statement--key-insight)
2. [User Personas & Use Cases](#2-user-personas--use-cases)
3. [Three Modes of Operation](#3-three-modes-of-operation)
4. [Knowledge Graph Specification](#4-knowledge-graph-specification)
5. [Data Model & Schema](#5-data-model--schema)
6. [Tree-sitter Extraction Spec](#6-tree-sitter-extraction-spec)
7. [Obsidian Vault Generation](#7-obsidian-vault-generation)
8. [CLI Query System](#8-cli-query-system)
9. [Validation Engine (DiffGuard)](#9-validation-engine-diffguard)
10. [CI/CD Integration](#10-cicd-integration)
11. [Configuration System](#11-configuration-system)
12. [Plugin Architecture](#12-plugin-architecture)
13. [Performance Requirements](#13-performance-requirements)
14. [Error Handling Strategy](#14-error-handling-strategy)
15. [Security Considerations](#15-security-considerations)
16. [Testing Strategy (for Kodegraf itself)](#16-testing-strategy)
17. [Distribution & Packaging](#17-distribution--packaging)
18. [Advanced Features](#18-advanced-features)
19. [Architecture & Codebase Layout](#19-architecture--codebase-layout)
20. [Competitive Landscape](#20-competitive-landscape)
21. [Metrics & Success Criteria](#21-metrics--success-criteria)
22. [Build Plan & Milestones](#22-build-plan--milestones)
23. [Open Questions & Decisions](#23-open-questions--decisions)
24. [Future Roadmap (Post-v1)](#24-future-roadmap)

---

## 1. Problem Statement & Key Insight

### The problem

AI coding assistants hallucinate internal APIs. They invent function names, guess enum values, fabricate import paths. The industry response: "stuff more context into the prompt." This makes it worse. More context -> more noise -> more hallucination (context rot, empirically proven).

### The key insight

**Don't feed Claude more. Verify Claude's output.**

```
                    +----------------+
                    |  Your code     |
                    +-------+--------+
                            |
                    +-------v--------+
                    |   Kodegraf     |
                    |  (extracts)    |
                    +-------+--------+
                            |
                +-----------v-----------+
                |   Knowledge Graph     |
                |  (local, on disk)     |
                +--+--------+--------+--+
                   |        |        |
            +------v--+ +--v----+ +-v----------+
            |Obsidian  | | CLI   | | CI/CD      |
            |(humans   | |query  | |(validates  |
            | browse)  | |       | | AI output) |
            +----------+ +------+ +------------+

            Claude's context: UNCHANGED. Zero tokens added.
```

### The secondary insight

Your codebase IS a knowledge graph — every function, type, import, and test creates nodes and edges. Nobody extracts it. Kodegraf does. Once extracted, it's useful for humans (onboarding, architecture understanding), for developers (instant queries), AND for CI (hallucination catching). Three users from one extraction.

---

## 2. User Personas & Use Cases

### Persona 1: Solo AI-first developer (primary — this is us)

**Profile:** Ships fast with Claude Code / Cursor / Copilot. Small codebase (10-50 files), iterates rapidly. No team to catch hallucinations.

**Pain points:**
- Claude invents model names, wrong enum values, non-existent imports
- Spends 30-60 min/day debugging AI hallucinations
- No documentation because solo — context is in their head
- Forgets their own API surface after 2 weeks of not touching a module

**Use cases:**
- `kodegraf build` -> opens Obsidian -> instantly recalls architecture they forgot
- `kodegraf check --diff HEAD~1` -> catches Claude's hallucinations before they become bugs
- `kodegraf query "what endpoints exist for billing"` -> instant answer instead of grep

### Persona 2: Tech lead / senior eng on a small team (3-10 devs)

**Profile:** Reviews PRs from juniors and AI-assisted code. Maintains architectural standards.

**Pain points:**
- Can't review every line — AI-generated code slips through with subtle errors
- New hires take 2-4 weeks to understand the codebase
- Architecture decisions erode as people add cross-boundary imports
- No living documentation — wiki is stale, READMEs are outdated

**Use cases:**
- `kodegraf check --ci` in GitHub Actions -> auto-catches hallucinations in PRs
- New hire opens Obsidian vault -> understands architecture in hours, not weeks
- `kodegraf boundaries` -> spots boundary violations in weekly architecture review
- `kodegraf impact auth.server.ts` -> knows what to test before approving PR

### Persona 3: Open source maintainer

**Profile:** Maintains a project with external contributors. Can't assume contributors know the codebase.

**Pain points:**
- Contributors submit PRs with wrong function signatures, invalid enum values
- Documents go stale — contributors don't read them anyway
- Reviewing PRs for internal API correctness is tedious

**Use cases:**
- `kodegraf check --ci` in GitHub Actions -> auto-validates contributor PRs
- Vault published as GitHub Pages -> contributors browse before contributing
- CONTRIBUTING.md links to Kodegraf vault for API reference

### Persona 4: Engineering manager / CTO

**Profile:** Needs visibility into AI-assisted development quality without reading code.

**Use cases:**
- `kodegraf validate --compare` -> measures AI accuracy across models
- `kodegraf stats` -> codebase health dashboard (coverage gaps, hub files, boundary violations)
- Weekly report: "85% AI accuracy this week, 3 hallucinations caught in CI"

---

## 3. Three Modes of Operation

### Mode 1: Knowledge graph (for humans)

```bash
npx kodegraf build
```

Scans codebase with tree-sitter. Builds a knowledge graph. Outputs as Obsidian vault with backlinks, graph view, full-text search.

**Your project's documentation, auto-generated from source code, always current.** Not for Claude — for YOU and your team.

### Mode 2: CLI query (for developers)

```bash
npx kodegraf query "how do we handle auth"
npx kodegraf query "what depends on auth.server.ts"
npx kodegraf impact auth.server.ts
```

Instant answers from the knowledge graph. Zero LLM calls. Zero tokens. Zero cost.

### Mode 3: Validation (for CI/CD)

```bash
npx kodegraf check ./src/new-feature.ts
npx kodegraf check --diff HEAD~1
npx kodegraf check --ci --diff origin/main...HEAD
```

Validates code against the knowledge graph. Catches: non-existent imports, wrong function signatures, invalid enum values, broken composition patterns. No LLM needed — pure graph lookup.

---

## 4. Knowledge Graph Specification

### Node types (things that exist)

| Node Type | Extracted From | Key Properties |
|---|---|---|
| `function` | Function/method declarations | name, params (name, type, default), return_type, visibility (public/private/export), async, generator |
| `type` | Interface/type/struct/class declarations | name, fields (name, type, optional), methods, generic_params |
| `enum` | Enum declarations | name, values (name, value), is_const |
| `constant` | Top-level const/let/var, config values | name, value, type |
| `module` | File-level | path, exports[], language, layer (frontend/backend/shared/test/config) |
| `route` | HTTP route handlers, API endpoints | method, path, handler_fn, middleware[], params[], response_type |
| `component` | React/Vue/Svelte components | name, props (name, type, required, default), hooks_used[], children |
| `model` | Database models (Prisma, Drizzle, SQLAlchemy, etc.) | name, fields (name, type, constraints), relations[] |
| `script` | package.json scripts, Makefile targets, CI steps | name, command, description |
| `test` | Test suites/cases | name, type (unit/integration/e2e), covers_file, assertion_count |
| `env_var` | .env files, process.env references | name, required, default_value, used_in[] |
| `hook` | React hooks (custom) | name, params, return_type, dependencies[] |
| `middleware` | Express/Remix/Next middleware | name, applies_to[], order |
| `event` | Event emitters/handlers, pub-sub patterns | name, payload_type, emitters[], handlers[] |
| `error` | Custom error classes/types | name, code, message_template, extends |

### Edge types (how things connect)

| Edge Type | From -> To | Meaning |
|---|---|---|
| `imports` | module -> module | File A imports from file B |
| `exports` | module -> function/type/enum/constant | Module exports this symbol |
| `calls` | function -> function | Function A calls function B (static analysis, best-effort) |
| `implements` | type -> type | Type A implements/extends interface B |
| `contains` | module -> function/type/enum | Module contains this declaration |
| `tests` | test -> module | Test file covers this source file |
| `uses_type` | function -> type | Function parameter or return uses this type |
| `uses_enum` | function -> enum | Function references this enum's values |
| `handles_route` | route -> function | Route handler maps to this function |
| `has_middleware` | route -> middleware | Route uses this middleware |
| `has_field` | type/model -> type | Type's field is of another type |
| `relates_to` | model -> model | Database relation (1:1, 1:N, N:M) |
| `triggers` | function -> event | Function emits this event |
| `handles` | function -> event | Function handles this event |
| `depends_on` | module -> module | Transitive dependency (computed) |
| `feature_member` | feature -> module | Module belongs to this feature cluster |

### Computed properties (derived from graph)

| Property | Computed From | Purpose |
|---|---|---|
| `dependent_count` | Count of incoming `imports` edges | Risk assessment — high count = hub file |
| `dependency_count` | Count of outgoing `imports` edges | Coupling assessment |
| `test_coverage` | Presence of `tests` edge | Coverage gap detection |
| `change_frequency` | Git log analysis | Stability assessment |
| `feature_cluster` | Import pattern analysis (community detection) | Auto-grouping into features |
| `layer` | File path + import direction analysis | frontend/backend/shared/test/config |
| `risk_score` | Weighted: dependent_count x change_frequency x (1 - test_coverage) | Prioritization |
| `boundary_violations` | Cross-cluster imports that shouldn't exist | Architecture hygiene |
| `circular_deps` | Cycle detection in import graph | Code smell detection |

---

## 5. Data Model & Schema

### SQLite schema (`graph.db`)

```sql
-- Core tables

CREATE TABLE nodes (
  id TEXT PRIMARY KEY,                    -- deterministic: sha256(type + qualified_name)
  type TEXT NOT NULL,                      -- function, type, enum, module, route, etc.
  name TEXT NOT NULL,                      -- symbol name
  qualified_name TEXT NOT NULL,            -- fully qualified: module_path::name
  file_path TEXT NOT NULL,                 -- relative path from project root
  start_line INTEGER,                      -- source location
  end_line INTEGER,
  language TEXT NOT NULL,                  -- typescript, python, go, etc.
  layer TEXT,                              -- frontend, backend, shared, test, config
  visibility TEXT,                         -- public, private, export, internal
  metadata JSON NOT NULL DEFAULT '{}',     -- type-specific data (params, fields, values, etc.)
  created_at TEXT NOT NULL,                -- first seen (git blame or current time)
  last_modified TEXT NOT NULL,             -- last git commit that touched this
  change_count INTEGER DEFAULT 0,          -- total commits touching this node
  risk_score REAL DEFAULT 0.0,             -- computed risk (0.0 - 1.0)
  feature_cluster TEXT,                    -- auto-detected feature group
  superseded_by TEXT,                      -- if renamed/replaced, points to new node ID
  UNIQUE(type, qualified_name)
);

CREATE TABLE edges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id TEXT NOT NULL REFERENCES nodes(id),
  target_id TEXT NOT NULL REFERENCES nodes(id),
  type TEXT NOT NULL,                      -- imports, calls, implements, tests, etc.
  metadata JSON NOT NULL DEFAULT '{}',     -- edge-specific data
  confidence REAL DEFAULT 1.0,             -- 0.0-1.0 for heuristic edges (e.g., call detection)
  UNIQUE(source_id, target_id, type)
);

CREATE TABLE features (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  module_count INTEGER DEFAULT 0,
  primary_modules JSON DEFAULT '[]',       -- ordered list of core module paths
  detected_via TEXT DEFAULT 'import_analysis'
);

CREATE TABLE build_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- Keys: last_build_time, last_commit_hash, graph_version, language_stats, etc.

CREATE TABLE hallucinations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  node_id TEXT REFERENCES nodes(id),
  hallucinated_value TEXT NOT NULL,         -- what the AI generated
  correct_value TEXT NOT NULL,              -- what it should have been
  provider TEXT,                            -- anthropic, openai, etc.
  model TEXT,                               -- claude-sonnet-4-20250514, gpt-4o, etc.
  detected_at TEXT NOT NULL,
  source TEXT DEFAULT 'validate'            -- validate or check
);

-- Indexes for query performance

CREATE INDEX idx_nodes_type ON nodes(type);
CREATE INDEX idx_nodes_file_path ON nodes(file_path);
CREATE INDEX idx_nodes_name ON nodes(name);
CREATE INDEX idx_nodes_feature ON nodes(feature_cluster);
CREATE INDEX idx_nodes_layer ON nodes(layer);
CREATE INDEX idx_edges_source ON edges(source_id);
CREATE INDEX idx_edges_target ON edges(target_id);
CREATE INDEX idx_edges_type ON edges(type);

-- FTS for natural language queries

CREATE VIRTUAL TABLE nodes_fts USING fts5(
  name, qualified_name, file_path, feature_cluster,
  content=nodes,
  content_rowid=rowid
);
```

### JSON export format (`graph.json`)

```json
{
  "version": "1.0.0",
  "generated_at": "2026-03-28T10:00:00Z",
  "project": {
    "name": "storank",
    "root": "/Users/rahul/storank",
    "languages": { "typescript": 45, "python": 3 },
    "total_nodes": 342,
    "total_edges": 1205
  },
  "nodes": [
    {
      "id": "abc123...",
      "type": "function",
      "name": "requireAuth",
      "qualified_name": "src/lib/auth.server.ts::requireAuth",
      "file_path": "src/lib/auth.server.ts",
      "language": "typescript",
      "layer": "backend",
      "metadata": {
        "params": [
          { "name": "request", "type": "Request" }
        ],
        "return_type": "Promise<User>",
        "async": true,
        "exported": true
      },
      "risk_score": 0.85,
      "feature_cluster": "auth"
    }
  ],
  "edges": [
    {
      "source": "abc123...",
      "target": "def456...",
      "type": "imports",
      "metadata": {}
    }
  ],
  "features": [
    {
      "name": "auth",
      "modules": ["src/lib/auth.server.ts", "src/routes/api.auth.ts"],
      "description": "Authentication and session management"
    }
  ]
}
```

---

## 6. Tree-sitter Extraction Spec

### WASM-based approach (zero native dependencies)

Kodegraf uses `web-tree-sitter` (WASM) — no native compilation required. Grammars are auto-downloaded on first use per language and cached in `~/.kodegraf/grammars/`.

### Extraction rules per language

#### Phase 1 languages: TypeScript/JavaScript, Python

**TypeScript/JavaScript extraction:**

| AST Node Type | Maps To | Extraction Logic |
|---|---|---|
| `function_declaration` | `function` node | Name, params (from `formal_parameters`), return type annotation, `export` keyword presence |
| `arrow_function` (assigned to const) | `function` node | Variable name becomes function name, same param/return extraction |
| `class_declaration` | `type` node | Name, methods (as child function nodes), `implements` clause -> edge, `extends` clause -> edge |
| `interface_declaration` | `type` node | Name, property signatures (as fields), extends -> edge |
| `type_alias_declaration` | `type` node | Name, resolve object types to fields |
| `enum_declaration` | `enum` node | Name, members with initializers |
| `import_statement` | `imports` edge | Source module, imported names -> individual edges |
| `export_statement` | `exports` edge | What symbol is being exported |
| `call_expression` | `calls` edge (best-effort) | Function name -> resolve to known node |
| `jsx_element` / `jsx_self_closing_element` | `component` usage | Component name -> resolve to component node |
| `variable_declaration` (top-level const) | `constant` node | Name, value, type annotation |

**Route detection (framework-specific):**

| Framework | Pattern | Extraction |
|---|---|---|
| Remix | `app/routes/api.*.ts` file naming + `loader`/`action` exports | method from export name, path from file path |
| Next.js | `app/api/**/route.ts` + named exports (GET, POST, etc.) | method from export name, path from file path |
| Express | `app.get('/path', handler)` / `router.post(...)` | method + path from call expression args |
| Fastify | `fastify.route({ method, url, handler })` | method + url from object literal |
| Hono | `app.get('/path', handler)` | method + path from call expression args |

**Prisma/Drizzle model detection:**

| ORM | Pattern | Extraction |
|---|---|---|
| Prisma | `schema.prisma` -> `model X { ... }` | model node, fields, relations, enums |
| Drizzle | `pgTable('name', { ... })` | model node from table definition |
| TypeORM | `@Entity() class X { @Column() ... }` | model node from decorated class |

**Python extraction:**

| AST Node Type | Maps To | Extraction Logic |
|---|---|---|
| `function_definition` | `function` node | Name, params (with type hints), return annotation, decorators |
| `class_definition` | `type` node | Name, methods, base classes -> extends edge, decorators |
| `import_statement` / `import_from_statement` | `imports` edge | Module path, imported names |
| `decorated_definition` (with `@app.route`) | `route` node | Flask/FastAPI route extraction |

#### Phase 2 languages: Go, Rust, Java

**Go extraction:**

| AST Node Type | Maps To |
|---|---|
| `function_declaration` | `function` node (exported if capitalized) |
| `method_declaration` | `function` node with receiver type |
| `type_declaration` (struct) | `type` node with fields |
| `type_declaration` (interface) | `type` node with method signatures |
| `import_declaration` | `imports` edge |
| `const_declaration` / `var_declaration` | `constant` node |

**Rust extraction:**

| AST Node Type | Maps To |
|---|---|
| `function_item` | `function` node (pub = exported) |
| `impl_item` | methods -> function nodes, trait impl -> implements edge |
| `struct_item` | `type` node with fields |
| `enum_item` | `enum` node with variants |
| `trait_item` | `type` node (interface equivalent) |
| `use_declaration` | `imports` edge |
| `mod_item` | `module` node |

**Java extraction:**

| AST Node Type | Maps To |
|---|---|
| `method_declaration` | `function` node |
| `class_declaration` | `type` node, `extends` -> edge, `implements` -> edge |
| `interface_declaration` | `type` node |
| `enum_declaration` | `enum` node |
| `import_declaration` | `imports` edge |
| `annotation` (@RestController, @GetMapping, etc.) | `route` node |

#### Phase 3 languages: Ruby, C#, PHP, Kotlin, Swift

Same pattern: define AST node -> graph node mapping per language. Tree-sitter grammars exist for all.

### Heuristic extraction (config-based, any language)

For patterns tree-sitter can't natively detect (cross-language calls, custom conventions):

```json
// .kodegraf/extractors.json
{
  "custom_extractors": [
    {
      "name": "remix_route_from_filename",
      "file_pattern": "app/routes/**/*.ts",
      "node_type": "route",
      "extract": {
        "method": "from_export_name",
        "path": "from_file_path",
        "rules": {
          "loader": "GET",
          "action": "POST"
        }
      }
    },
    {
      "name": "env_var_usage",
      "pattern": "process\\.env\\.(\\w+)",
      "node_type": "env_var",
      "extract": {
        "name": "$1"
      }
    },
    {
      "name": "prisma_model_usage",
      "pattern": "db\\.(\\w+)\\.(\\w+)\\(",
      "context_type": "function_body",
      "creates_edge": {
        "type": "uses_model",
        "target_node_type": "model",
        "target_name": "$1",
        "method": "$2"
      }
    }
  ]
}
```

---

## 7. Obsidian Vault Generation

### Vault structure

```
.kodegraf/vault/
├── README.md                    # Project overview: stats, health, quick links
├── features/                    # Auto-detected feature groups
│   ├── auth.md
│   ├── billing.md
│   └── ...
├── modules/                     # Per-file knowledge cards
│   ├── src-lib-auth.server.ts.md
│   ├── src-lib-db.server.ts.md
│   └── ...
├── types/                       # All types/interfaces
│   ├── User.md
│   └── ...
├── enums/                       # All enums with valid values
│   ├── UserRole.md
│   └── ...
├── models/                      # Database models
│   ├── User.md
│   └── ...
├── endpoints/                   # API endpoints
│   ├── POST-api-billing-create-charge.md
│   └── ...
├── components/                  # UI components (React/Vue/Svelte)
│   ├── Dashboard.md
│   └── ...
├── commands/                    # Scripts and commands
│   ├── dev.md
│   └── ...
├── tests/
│   ├── coverage-map.md          # Source -> test file mapping
│   └── gaps.md                  # Uncovered files
├── architecture.md              # Module boundaries + mermaid diagram
├── hub-files.md                 # High-coupling risk files
├── recent-changes.md            # This week's changes from git
├── env-vars.md                  # All environment variables
├── errors.md                    # Custom error types
└── hallucinations.md            # Common AI hallucinations (from validate)
```

### Markdown template: Module card

```markdown
---
type: module
path: src/lib/auth.server.ts
language: typescript
layer: backend
exports: 3
dependents: 14
dependencies: 2
test_coverage: true
change_frequency: weekly
risk_score: 0.85
feature: auth
last_modified: 2026-03-26
---

# auth.server.ts

> HIGH RISK — 14 dependents across 4 features. Test before changing.

## Exports

| Symbol | Signature | Type |
|---|---|---|
| `requireAuth` | `(request: Request) -> Promise<[[User]]>` | async function |
| `createSession` | `(userId: string) -> Promise<[[Session]]>` | async function |
| `refreshToken` | `(token: string) -> Promise<string>` | async function |

## Imports from
- [[src-lib-db.server.ts]] — Prisma client
- `@supabase/supabase-js` (external)

## Imported by (14 files)
- [[src-routes-api.billing.create-charge.ts]]
- [[src-routes-api.preferences.ts]]
- [[src-routes-api.dashboard.ts]]
- [[src-middleware.ts]]
- ...10 more (see [[auth]] feature)

## Features
- [[auth]] (primary module)
- [[billing]] (depends on auth)
- [[dashboard]] (depends on auth)
- [[settings]] (depends on auth)

## Test coverage
- [[auth.spec.ts]] — 12 tests
- Billing flow NOT tested against auth changes

## Git activity
- **This week:** 3 commits (token refresh rewritten)
- **Last month:** 7 commits
- **Trend:** increasing activity

## Known AI hallucinations
> From `kodegraf validate` — these are what AI models commonly get wrong:
- `authenticate(req, res)` -> correct: `requireAuth(request)`
- `getSession(token)` -> correct: `createSession(userId)`
- Import from `@/auth` -> correct: `@/lib/auth.server`
```

### Markdown template: Enum card

```markdown
---
type: enum
name: UserRole
source: prisma/schema.prisma
values: [ADMIN, MEMBER, VIEWER]
usage_count: 5
---

# UserRole

## Valid values

| Value | Description |
|---|---|
| `ADMIN` | Full access |
| `MEMBER` | Standard access |
| `VIEWER` | Read-only access |

**Common AI hallucinations:**
- `"admin"` (lowercase) — use `ADMIN`
- `"USER"` — not a valid value
- `"MODERATOR"` — does not exist
- `"EDITOR"` — does not exist

## Used in
- [[User]] model -> `role` field
- [[src-routes-api.billing.create-charge.ts]] -> admin-only check
- [[src-middleware.ts]] -> role-based routing
- [[src-lib-permissions.ts]] -> permission matrix
```

### Markdown template: Feature card

```markdown
---
type: feature
name: billing
module_count: 6
test_coverage: 83%
boundary_violations: 1
hub_file: billing.server.ts
---

# Billing

## Overview
6 modules handling payment processing, charge creation, and billing history.

## Core modules
1. [[src-lib-billing.server.ts]] — Business logic (hub, 8 dependents)
2. [[src-routes-api.billing.create-charge.ts]] — Charge endpoint
3. [[src-routes-api.billing.history.ts]] — History endpoint
4. [[src-lib-stripe.server.ts]] — Stripe integration
5. [[src-components-BillingDashboard.tsx]] — UI component
6. [[src-lib-billing-utils.ts]] — Helpers

## Endpoints
- `POST /api/billing/create-charge` -> [[src-routes-api.billing.create-charge.ts]]
- `GET /api/billing/history` -> [[src-routes-api.billing.history.ts]]

## Dependencies on other features
- [[auth]] — all endpoints require `requireAuth`
- [[database]] — Prisma models

## Types used
- [[BillingEvent]] — charge event record
- [[PaymentMethod]] — payment method enum
- [[User]] — customer reference

## Test coverage
- billing.spec.ts — 18 tests
- stripe.spec.ts — 8 tests
- BillingDashboard — 0 tests (component)
- **Overall: 83%** (4/6 modules covered)

## Boundary violations
- `api.dashboard.ts` imports `billing/utils.ts` — should go through billing API
```

### Backlink resolution rules

1. Every node reference in markdown uses `[[qualified-name]]` format
2. File paths are slugified: `src/lib/auth.server.ts` -> `src-lib-auth.server.ts`
3. Types/enums/models use their name: `[[User]]`, `[[UserRole]]`
4. Features use their detected name: `[[auth]]`, `[[billing]]`
5. Ambiguous names get qualified: `[[User (model)]]` vs `[[User (type)]]`
6. External dependencies are NOT linked (they're marked as "(external)")

### Obsidian graph view metadata

Each vault file includes frontmatter that Obsidian uses for graph view customization:
- `type` -> node color (modules=blue, types=green, enums=orange, routes=purple, tests=yellow)
- `risk_score` -> node size (higher risk = larger node)
- `layer` -> group (frontend, backend, shared, test, config)
- `feature` -> filter group

---

## 8. CLI Query System

### Query types and resolution

```bash
# Natural language -> graph traversal
kodegraf query "what depends on auth"
```

**Query resolution pipeline:**

1. **Tokenize** — split query into tokens
2. **Classify** — match against query patterns:
   - "depends on X" / "what uses X" -> dependents query
   - "X depends on" / "what does X use" -> dependencies query
   - "endpoints for X" / "routes in X" -> route query scoped to feature
   - "valid values for X" -> enum values query
   - "how do we X" -> search for X in function names, routes, scripts
   - "what changed" / "recent" -> git-based temporal query
   - "no tests" / "coverage gaps" -> coverage query
3. **Resolve X** — fuzzy match X against node names, file paths, feature names
4. **Traverse** — execute graph query
5. **Format** — output as structured terminal text with colors

### All query commands

```bash
# Search (full-text + graph)
kodegraf query "<natural language>"        # Semantic search across graph
kodegraf find <name>                       # Exact symbol lookup

# Dependency analysis
kodegraf deps <file|symbol>                # What does this depend on?
kodegraf dependents <file|symbol>          # What depends on this?
kodegraf impact <file|symbol>              # Transitive impact analysis

# Architecture
kodegraf boundaries                        # Module boundary report
kodegraf hubs                              # Files with most dependents
kodegraf cycles                            # Circular dependency detection
kodegraf layers                            # Layer diagram (frontend -> backend -> db)

# Coverage
kodegraf gaps                              # Files with no test coverage
kodegraf coverage <feature>                # Coverage for a feature

# Temporal
kodegraf recent                            # What changed this week
kodegraf recent --since "2 weeks ago"      # What changed in time range
kodegraf hotspots                          # Most frequently changed files
kodegraf stale                             # Files not touched in 3+ months

# Validation
kodegraf check <file>                      # Validate one file
kodegraf check --diff HEAD~1               # Validate git diff
kodegraf check --ci                        # CI mode (exit code + annotations)
kodegraf check --fix                       # Auto-suggest fixes for failures

# Export
kodegraf export --obsidian <dir>           # Export vault
kodegraf export --json                     # Full graph as JSON
kodegraf export --mermaid                  # Architecture as mermaid
kodegraf export --claude-md                # Minimal CLAUDE.md (opt-in)
kodegraf export --agents-md                # Minimal AGENTS.md (opt-in)
kodegraf export --csv                      # Nodes and edges as CSV

# Stats
kodegraf stats                             # Graph health overview
kodegraf stats --json                      # Machine-readable stats

# Config
kodegraf init                              # Create .kodegraf/config.json
kodegraf doctor                            # Verify setup, check grammar availability
```

### Output formatting

Terminal output uses:
- **Colors:** red for errors/risks, yellow for warnings, green for passing, blue for info
- **Tables:** aligned columns for structured data (deps, exports, etc.)
- **Tree view:** for dependency trees (`kodegraf deps --tree`)
- **Sparklines:** for change frequency in `kodegraf hotspots`
- **JSON flag:** every command supports `--json` for machine-readable output
- **Quiet flag:** every command supports `--quiet` for minimal output (CI-friendly)

---

## 9. Validation Engine (DiffGuard)

### Check types

| Check ID | What it catches | Severity | How it works |
|---|---|---|---|
| `import-exists` | Import path resolves to a real file | ERROR | Graph: file node must exist |
| `export-exists` | Imported symbol exists in target module | ERROR | Graph: target module must export this name |
| `model-name` | ORM model name is valid | ERROR | Graph: model node name match |
| `enum-value` | Enum value is valid | ERROR | Graph: enum node -> values array contains value |
| `fn-signature` | Function called with correct params | WARNING | Graph: function node -> params count/types |
| `fn-exists` | Called function exists | ERROR | Graph: function node exists with this name |
| `type-field` | Accessed field exists on type | WARNING | Graph: type node -> fields contains field name |
| `boundary` | Import doesn't cross module boundary | WARNING | Graph: source and target in same or allowed feature |
| `test-exists` | File has corresponding test | INFO | Graph: tests edge exists |
| `env-var-defined` | Environment variable is defined | WARNING | Graph: env_var node exists |
| `deprecated` | Symbol isn't marked as superseded | WARNING | Graph: node.superseded_by is null |
| `route-handler` | Route handler function exists | ERROR | Graph: route -> handler function edge |

### Validation output format

```
$ kodegraf check src/routes/api.preferences.ts

  Checking against knowledge graph (.kodegraf/graph.db)

  PASS  import-exists    '@/lib/auth.server' -> file exists
  PASS  export-exists    'requireAuth' exported from auth.server.ts
  PASS  import-exists    '@/lib/db.server' -> file exists
  FAIL  model-name       db.preference.findUnique()
                         Model 'preference' does not exist.
                         Did you mean: 'userPreference'?
                         Source: prisma/schema.prisma line 45
  FAIL  enum-value       UserRole.USER
                         'USER' is not a valid UserRole value.
                         Valid: ADMIN, MEMBER, VIEWER
                         Source: prisma/schema.prisma line 12
  WARN  test-exists      No test file found for this route.
                         Expected: __tests__/api.preferences.spec.ts

  Results: 2 errors, 1 warning, 2 passed
  Exit code: 1
```

### Diff mode

```bash
kodegraf check --diff HEAD~1
```

1. Gets changed files from `git diff`
2. For each changed file, runs all applicable checks
3. Only reports issues in CHANGED lines (not pre-existing issues)
4. Uses git diff hunk information to identify new vs existing code

### CI mode

```bash
kodegraf check --ci --diff origin/main...HEAD
```

- Exit code: 0 if no errors, 1 if errors found
- Output: GitHub Actions annotations format (`::error file=...::message`)
- Optional: PR comment via GitHub API (requires `GITHUB_TOKEN`)
- Configurable: which checks are errors vs warnings vs ignored

### Fix suggestions

```bash
kodegraf check --fix src/routes/api.preferences.ts
```

For each failure, suggests a fix:
- Wrong model name -> "Replace `db.preference` with `db.userPreference`"
- Wrong enum value -> "Replace `UserRole.USER` with `UserRole.MEMBER`"
- Wrong import path -> "Replace `@/auth` with `@/lib/auth.server`"
- Wrong function signature -> "Add missing param: `request: Request`"

Does NOT auto-apply (safety). Outputs as a diff or as a JSON patch.

---

## 10. CI/CD Integration

### GitHub Action

```yaml
# .github/workflows/kodegraf.yml
name: Kodegraf Validation
on:
  pull_request:
    types: [opened, synchronize]

jobs:
  validate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0  # full history for diff

      - uses: actions/setup-node@v4
        with:
          node-version: '20'

      - name: Install Kodegraf
        run: npm install -g kodegraf

      - name: Build knowledge graph
        run: kodegraf build

      - name: Validate PR diff
        run: kodegraf check --ci --diff origin/main...HEAD
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

### Pre-built GitHub Action (Phase 3)

```yaml
# Simplified usage
- uses: kodegraf/kodegraf-action@v1
  with:
    check-mode: 'diff'            # diff | full
    fail-on: 'error'              # error | warning | never
    comment-on-pr: true           # post results as PR comment
    cache-graph: true             # cache .kodegraf/ between runs
```

### Pre-commit hook

```bash
# .husky/pre-commit
npx kodegraf sync && npx kodegraf check --diff HEAD --quiet
```

### Post-commit hook (graph freshness)

```bash
# .husky/post-commit
npx kodegraf sync
```

---

## 11. Configuration System

### Config file: `.kodegraf/config.json`

```json
{
  "$schema": "https://kodegraf.dev/schema/config.v1.json",
  "version": "1.0",

  "project": {
    "name": "storank",
    "root": ".",
    "description": "AI visibility platform for Shopify merchants"
  },

  "scan": {
    "include": ["src/**", "app/**", "prisma/**", "package.json"],
    "exclude": ["node_modules", "dist", ".next", "coverage", "*.test.*"],
    "languages": ["typescript", "javascript", "prisma"],
    "max_file_size_kb": 500,
    "follow_symlinks": false
  },

  "frameworks": {
    "detect": true,
    "overrides": {
      "router": "remix",
      "orm": "prisma",
      "testing": "vitest",
      "ui": "react"
    }
  },

  "features": {
    "detection": "import_analysis",
    "manual_overrides": {
      "auth": ["src/lib/auth.*", "src/routes/api.auth.*"],
      "billing": ["src/lib/billing.*", "src/routes/api.billing.*"]
    }
  },

  "layers": {
    "frontend": ["src/components/**", "src/routes/*.tsx"],
    "backend": ["src/lib/*.server.*", "src/routes/api.*"],
    "shared": ["src/types/**", "src/utils/**"],
    "test": ["__tests__/**", "*.spec.*", "*.test.*"],
    "config": ["prisma/**", "*.config.*", "package.json"]
  },

  "test_mapping": {
    "convention": "co-located",
    "patterns": [
      { "source": "src/{path}/{name}.ts", "test": "__tests__/{path}/{name}.spec.ts" },
      { "source": "src/{path}/{name}.tsx", "test": "__tests__/{path}/{name}.spec.tsx" }
    ]
  },

  "boundaries": {
    "enforce": true,
    "allowed_cross_imports": [
      { "from": "billing", "to": "auth", "reason": "auth is a shared service" },
      { "from": "*", "to": "shared", "reason": "shared is accessible by all" }
    ]
  },

  "check": {
    "severity": {
      "import-exists": "error",
      "export-exists": "error",
      "model-name": "error",
      "enum-value": "error",
      "fn-signature": "warning",
      "fn-exists": "warning",
      "type-field": "warning",
      "boundary": "warning",
      "test-exists": "info",
      "env-var-defined": "info",
      "deprecated": "warning"
    },
    "ignore": [
      "src/legacy/**"
    ]
  },

  "vault": {
    "output_dir": ".kodegraf/vault",
    "include_mermaid": true,
    "include_hallucinations": true,
    "slug_style": "dash"
  },

  "git": {
    "use_blame": true,
    "recent_window_days": 7,
    "stale_threshold_days": 90
  },

  "cross_language_edges": [
    {
      "name": "api_fetch_to_route",
      "source_pattern": "fetch\\(['\"](/api/[^'\"]+)['\"]\\)",
      "target_resolver": "remix_route",
      "edge_type": "calls_api"
    }
  ],

  "plugins": []
}
```

### Config generation

```bash
kodegraf init
```

Interactive setup:
1. Detects languages in project
2. Detects framework (Remix, Next, Express, etc.)
3. Detects ORM (Prisma, Drizzle, etc.)
4. Detects test framework (Vitest, Jest, Pytest, etc.)
5. Asks for feature grouping preferences
6. Writes `.kodegraf/config.json`
7. Adds `.kodegraf/graph.db` to `.gitignore`
8. Optionally adds `.kodegraf/vault/` to `.gitignore` or keeps it committed

---

## 12. Plugin Architecture

### Why plugins

Kodegraf can't know every framework, ORM, and convention. Plugins let the community extend extraction without forking.

### Plugin interface

```typescript
// kodegraf-plugin.d.ts
interface KodegrafPlugin {
  name: string;
  version: string;

  // Called during `kodegraf build` — add custom nodes/edges
  extractors?: Extractor[];

  // Called during `kodegraf check` — add custom validations
  checkers?: Checker[];

  // Called during vault generation — add custom templates
  vault_templates?: VaultTemplate[];
}

interface Extractor {
  name: string;
  file_pattern: string;            // glob
  language?: string;               // filter by language
  extract(ast: TreeSitterNode, filePath: string, graph: GraphWriter): void;
}

interface Checker {
  id: string;
  name: string;
  severity: 'error' | 'warning' | 'info';
  check(file: ParsedFile, graph: GraphReader): CheckResult[];
}

interface VaultTemplate {
  node_type: string;               // which node types this template handles
  template: string;                // Handlebars template
}
```

### Example plugin: `kodegraf-plugin-remix`

```javascript
// kodegraf-plugin-remix/index.mjs
export default {
  name: 'kodegraf-plugin-remix',
  version: '1.0.0',

  extractors: [{
    name: 'remix-routes',
    file_pattern: 'app/routes/**/*.{ts,tsx}',
    extract(ast, filePath, graph) {
      // Extract loader -> GET route
      const loaderExport = findExport(ast, 'loader');
      if (loaderExport) {
        graph.addNode({
          type: 'route',
          name: `GET ${pathFromFileName(filePath)}`,
          metadata: { method: 'GET', path: pathFromFileName(filePath), handler: 'loader' }
        });
      }
      // Extract action -> POST route
      const actionExport = findExport(ast, 'action');
      if (actionExport) {
        graph.addNode({
          type: 'route',
          name: `POST ${pathFromFileName(filePath)}`,
          metadata: { method: 'POST', path: pathFromFileName(filePath), handler: 'action' }
        });
      }
    }
  }],

  checkers: [{
    id: 'remix-loader-type',
    name: 'Remix loader return type',
    severity: 'warning',
    check(file, graph) {
      // Verify loader returns json() or Response
    }
  }]
};
```

### Plugin loading

```json
// .kodegraf/config.json
{
  "plugins": [
    "kodegraf-plugin-remix",
    "kodegraf-plugin-prisma",
    "./custom-plugins/my-convention.mjs"
  ]
}
```

Plugins are loaded from node_modules or local paths. No remote loading. No eval.

---

## 13. Performance Requirements

| Operation | Target (10K files) | Target (1K files) | Method |
|---|---|---|---|
| `kodegraf build` | < 60s | < 10s | Parallel tree-sitter parsing, batch SQLite writes |
| `kodegraf sync` | < 5s | < 2s | Only parse changed files (git diff) |
| `kodegraf query` | < 200ms | < 50ms | SQLite indexed queries + FTS5 |
| `kodegraf check <file>` | < 500ms | < 100ms | Single file parse + graph lookups |
| `kodegraf check --diff` | < 5s | < 2s | Parse changed files + graph lookups |
| `kodegraf impact` | < 1s | < 200ms | BFS/DFS graph traversal |
| Vault generation | < 30s | < 5s | Template rendering + file writes |
| Grammar download (first run) | < 10s per language | — | CDN download + cache |

### Optimization strategies

1. **Parallel parsing** — Parse files concurrently using worker threads (tree-sitter WASM is thread-safe)
2. **Batch SQLite writes** — Buffer inserts, write in transactions of 1000 rows
3. **Incremental sync** — Only re-parse files with changed mtime or git status
4. **Lazy grammar loading** — Only download grammars for languages detected in project
5. **Cached vault generation** — Only regenerate vault files for nodes that changed
6. **Memory-mapped graph** — Use SQLite WAL mode for concurrent read access

---

## 14. Error Handling Strategy

### Error categories

| Category | Example | Handling |
|---|---|---|
| **Parse error** | Tree-sitter fails on a file (syntax error) | Skip file, log warning, continue. Report in `kodegraf stats`. |
| **Grammar missing** | Language detected but no grammar available | Log warning, skip language. Suggest `kodegraf doctor`. |
| **Git unavailable** | No git repo, or git not installed | Disable temporal features. Build graph without git data. |
| **Permission error** | Can't read file, can't write to .kodegraf/ | Error with clear message. Suggest fix. |
| **Config error** | Invalid config.json | Validate on load, report specific field error, fall back to defaults. |
| **SQLite error** | Corrupt graph.db | Detect on open, offer `kodegraf rebuild`. |
| **Plugin error** | Plugin throws during extraction | Catch, log, skip plugin. Report which plugin failed. |
| **Large file** | File exceeds max_file_size_kb | Skip, log info. User can increase limit in config. |

### User-facing error format

```
$ kodegraf build

  Warning: Could not parse src/legacy/old-code.js (syntax error at line 45)
    -> Skipping file. Fix syntax or add to exclude list.

  Warning: No tree-sitter grammar for .rs files
    -> Run: kodegraf doctor --install rust

  Built knowledge graph: 342 nodes, 1205 edges
     Skipped: 1 file (parse error), 3 files (no grammar)
     Time: 4.2s
```

---

## 15. Security Considerations

### Threat model

Kodegraf processes source code locally. No network calls except:
1. Grammar download (HTTPS from GitHub releases / CDN)
2. Optional: `kodegraf validate` calls an LLM API (user provides key)
3. Optional: GitHub Action posts PR comments (uses GITHUB_TOKEN)

### Security measures

| Concern | Mitigation |
|---|---|
| Source code exfiltration | Zero network calls during build/query/check. All processing local. |
| Grammar supply chain | Pin grammar versions in lockfile. Verify checksums. |
| Plugin safety | Plugins run in-process but cannot make network calls during extraction. No eval. |
| API key handling | For `validate` mode — key read from env var only, never stored in config. |
| SQLite injection | All queries use parameterized statements. |
| Path traversal | All file paths resolved relative to project root. Symlinks configurable. |
| .kodegraf/ in git | `.gitignore` template generated by `kodegraf init`. graph.db excluded by default. |
| Vault in public repos | Vault contains function signatures and types. User decides if vault is committed. |

---

## 16. Testing Strategy

### For Kodegraf itself

| Test Type | What | Tool | Count (target) |
|---|---|---|---|
| Unit | Individual extractors per language per AST node type | Vitest | 200+ |
| Unit | Graph operations (add node, add edge, query, traverse) | Vitest | 50+ |
| Unit | Vault generator (template rendering, backlinks) | Vitest | 30+ |
| Unit | Check validators (each check type) | Vitest | 50+ |
| Unit | Query parser and resolver | Vitest | 40+ |
| Integration | Full build pipeline on fixture codebases | Vitest | 20+ |
| Integration | Incremental sync correctness | Vitest | 10+ |
| Snapshot | Vault output for fixture codebases | Vitest snapshots | 10+ |
| E2E | `npx kodegraf build` on real OSS repos | Custom runner | 5+ |
| Benchmark | Performance on 1K, 5K, 10K file repos | Custom | 3 sizes |

### Fixture codebases

Maintain fixture directories in `test/fixtures/`:
- `minimal-ts/` — 5 files, basic TypeScript project
- `remix-app/` — Remix routes, Prisma models, auth
- `express-api/` — Express routes, middleware, controllers
- `python-fastapi/` — FastAPI routes, Pydantic models
- `monorepo/` — Multiple packages with cross-references
- `edge-cases/` — Circular deps, re-exports, barrel files, dynamic imports

---

## 17. Distribution & Packaging

### Primary: npm

```bash
npm install -g kodegraf
# or
npx kodegraf build
```

- Package name: `kodegraf` (check availability, fallback: `@kodegraf/cli`)
- Zero native dependencies (tree-sitter WASM, sql.js)
- Node.js >= 18 required

### Secondary: Homebrew (post-v1)

```bash
brew install kodegraf
```

### Binary distribution (post-v1)

Compile to standalone binary using `pkg` or `bun build --compile`:
- `kodegraf-linux-x64`
- `kodegraf-darwin-arm64`
- `kodegraf-darwin-x64`
- `kodegraf-win-x64`

### GitHub Action (Phase 3)

Published as `kodegraf/kodegraf-action@v1` on GitHub Marketplace.

---

## 18. Advanced Features

### Temporal tracking

Every node tracks time:
- `created_at` — first git commit that introduced this symbol
- `last_modified` — most recent git commit touching this symbol
- `change_count` — total commits affecting this symbol
- `change_frequency` — computed: weekly / monthly / quarterly / rarely
- `superseded_by` — if renamed/replaced, points to successor

Enables:
```bash
kodegraf recent                              # what changed this week
kodegraf hotspots                            # most frequently changed files
kodegraf stale                               # untouched for 3+ months
kodegraf query "what was renamed recently"   # catches AI using old names
kodegraf check --warn-deprecated             # flag usage of superseded symbols
```

### Architecture boundary detection

Auto-detects module boundaries using community detection on the import graph (Louvain algorithm on the adjacency matrix). Identifies:
- **Feature clusters** — tightly connected groups of files
- **Boundary violations** — imports that cross cluster boundaries unexpectedly
- **Circular dependencies** — import cycles
- **Hub-spoke patterns** — files everything depends on
- **Layer violations** — frontend importing from backend directly

### Multi-language, multi-repo support

Tree-sitter handles 100+ languages. The graph is language-agnostic. Cross-language edges are configured:

```json
{
  "cross_language_edges": [
    {
      "name": "frontend_api_call",
      "source_pattern": "fetch\\(['\"](/api/[^'\"]+)['\"]\\)",
      "source_language": "typescript",
      "target_resolver": "remix_route",
      "edge_type": "calls_api"
    },
    {
      "name": "protobuf_service",
      "source_pattern": "proto\\.(\\w+)\\.Client",
      "target_pattern": "service $1",
      "target_language": "protobuf",
      "edge_type": "uses_proto"
    },
    {
      "name": "graphql_resolver",
      "source_pattern": "resolvers\\.(\\w+)",
      "target_resolver": "graphql_type",
      "edge_type": "resolves"
    }
  ]
}
```

### Watch mode

```bash
kodegraf watch
```

Runs `kodegraf sync` on file changes (using chokidar/fs.watch). Keeps graph.db always current. Optionally regenerates vault on change. Useful during active development.

### Optional LLM benchmarking (`kodegraf validate`)

```bash
kodegraf validate --provider anthropic --model claude-sonnet-4-20250514
```

1. **Task generation** — generates eval tasks from graph:
   - "What does `requireAuth` take as params?" -> expected: `(request: Request)`
   - "What are valid UserRole values?" -> expected: `ADMIN, MEMBER, VIEWER`
   - "What model handles user preferences?" -> expected: `userPreference`
2. **LLM execution** — sends tasks to specified model with NO extra context
3. **Deterministic scoring** — exact match against graph truth
4. **Hallucination logging** — wrong answers stored in `hallucinations` table
5. **Report** — accuracy %, common hallucination patterns per symbol
6. **Written to vault** — "Common AI hallucinations" sections in relevant vault files

```bash
kodegraf validate --compare   # Compare across models
```

Outputs a comparison table:
```
Model               Accuracy   Avg Confidence   Top Hallucination
claude-sonnet-4     72%        0.85             UserRole values
gpt-4o              68%        0.79             Import paths
claude-haiku        54%        0.72             Function signatures
```

### Smart CLAUDE.md / AGENTS.md generation (opt-in)

```bash
kodegraf export --claude-md
```

Generates a MINIMAL context file (~50-100 tokens):

```markdown
# CLAUDE.md
When you need to verify any internal API, type, enum, or function signature,
read the relevant file in .kodegraf/vault/ before using it in code.

Hub files (check before modifying):
- auth.server.ts (14 dependents)
- db.server.ts (22 dependents)
- billing.server.ts (8 dependents)

Common mistakes to avoid:
- Model is `userPreference`, not `preference`
- UserRole values: ADMIN, MEMBER, VIEWER (not USER, MODERATOR)
- Auth function: `requireAuth(request)`, not `authenticate(req, res)`
```

That's pointer-based, not content-based. Tells the AI WHERE to look, not WHAT the answer is.

---

## 19. Architecture & Codebase Layout

```
kodegraf/
├── bin/
│   └── kodegraf.mjs                      # CLI entry point (commander.js)
├── src/
│   ├── core/
│   │   ├── graph.mjs                     # Graph data structure + SQLite operations
│   │   ├── sqlite.mjs                    # SQLite wrapper (sql.js WASM)
│   │   ├── walker.mjs                    # File walker with gitignore + config filtering
│   │   ├── language.mjs                  # Language detection from extensions
│   │   └── config.mjs                    # Config loader + validator
│   │
│   ├── extract/
│   │   ├── extractor.mjs                 # Orchestrator: walk files -> parse -> write graph
│   │   ├── tree-sitter.mjs              # tree-sitter WASM loader + grammar cache
│   │   ├── parsers/
│   │   │   ├── typescript.mjs            # TS/JS AST -> nodes + edges
│   │   │   ├── python.mjs               # Python AST -> nodes + edges
│   │   │   ├── go.mjs                   # Go AST -> nodes + edges (Phase 2)
│   │   │   ├── rust.mjs                 # Rust AST -> nodes + edges (Phase 2)
│   │   │   ├── java.mjs                 # Java AST -> nodes + edges (Phase 2)
│   │   │   └── prisma.mjs              # Prisma schema -> model nodes
│   │   ├── heuristic.mjs               # Regex-based pattern extraction (config-driven)
│   │   ├── features.mjs                # Feature cluster detection (Louvain)
│   │   ├── coverage.mjs                # Test file <-> source file mapping
│   │   ├── risk.mjs                    # Risk score computation
│   │   ├── boundaries.mjs              # Module boundary detection
│   │   └── git.mjs                     # Git log, diff, blame integration
│   │
│   ├── query/
│   │   ├── engine.mjs                   # Query parser, classifier, executor
│   │   ├── patterns.mjs                # Query pattern matching rules
│   │   ├── traversal.mjs               # BFS/DFS graph traversal for impact analysis
│   │   └── search.mjs                  # FTS5 full-text search
│   │
│   ├── check/
│   │   ├── checker.mjs                  # Orchestrator: parse file -> run checks -> report
│   │   ├── diff.mjs                    # Git diff parsing, changed-lines filtering
│   │   ├── checks/
│   │   │   ├── import-exists.mjs        # Do import paths resolve?
│   │   │   ├── export-exists.mjs        # Do imported symbols exist in target?
│   │   │   ├── model-name.mjs           # Are ORM model names valid?
│   │   │   ├── enum-value.mjs           # Are enum values valid?
│   │   │   ├── fn-signature.mjs         # Are function calls correct?
│   │   │   ├── fn-exists.mjs            # Does called function exist?
│   │   │   ├── type-field.mjs           # Does accessed field exist on type?
│   │   │   ├── boundary.mjs             # Are module boundaries respected?
│   │   │   ├── test-exists.mjs          # Does file have tests?
│   │   │   ├── env-var.mjs              # Are env vars defined?
│   │   │   └── deprecated.mjs           # Are superseded symbols used?
│   │   ├── reporter.mjs                # Format output (terminal, CI, JSON)
│   │   └── fixer.mjs                   # Generate fix suggestions
│   │
│   ├── vault/
│   │   ├── generator.mjs               # Orchestrator: graph -> vault files
│   │   ├── templates/
│   │   │   ├── module.hbs              # Module card template
│   │   │   ├── type.hbs                # Type/interface card template
│   │   │   ├── enum.hbs                # Enum card template
│   │   │   ├── model.hbs              # Database model card template
│   │   │   ├── route.hbs               # Endpoint card template
│   │   │   ├── feature.hbs             # Feature overview template
│   │   │   ├── component.hbs           # UI component card template
│   │   │   ├── readme.hbs              # Project overview template
│   │   │   ├── architecture.hbs        # Architecture + mermaid template
│   │   │   ├── hub-files.hbs           # Hub files template
│   │   │   ├── recent-changes.hbs      # Recent changes template
│   │   │   ├── coverage-map.hbs        # Test coverage template
│   │   │   └── gaps.hbs               # Coverage gaps template
│   │   ├── backlinks.mjs              # Resolve [[wiki-links]]
│   │   └── slug.mjs                   # File path -> vault slug
│   │
│   ├── validate/
│   │   ├── task-gen.mjs                # Generate eval tasks from graph
│   │   ├── runner.mjs                  # Execute tasks against LLM APIs
│   │   ├── scorer.mjs                  # Deterministic scoring
│   │   └── reporter.mjs               # Accuracy reports + hallucination table
│   │
│   ├── plugins/
│   │   ├── loader.mjs                  # Plugin discovery + loading
│   │   └── registry.mjs               # Built-in plugin registry
│   │
│   └── utils/
│       ├── logger.mjs                  # Structured logging (levels, colors)
│       ├── spinner.mjs                 # Terminal spinner for long ops
│       ├── table.mjs                   # Table formatting
│       ├── fuzzy.mjs                   # Fuzzy matching for symbol resolution
│       └── hash.mjs                    # Deterministic ID generation
│
├── plugins/
│   ├── kodegraf-plugin-remix/          # Built-in: Remix route extraction
│   ├── kodegraf-plugin-nextjs/         # Built-in: Next.js route extraction
│   ├── kodegraf-plugin-prisma/         # Built-in: Prisma model extraction
│   └── kodegraf-plugin-express/        # Built-in: Express route extraction
│
├── grammars/                           # Auto-downloaded tree-sitter WASM grammars
│   └── .gitkeep
│
├── test/
│   ├── unit/                           # Unit tests mirror src/ structure
│   ├── integration/                    # Full pipeline tests
│   ├── fixtures/                       # Fixture codebases
│   │   ├── minimal-ts/
│   │   ├── remix-app/
│   │   ├── express-api/
│   │   ├── python-fastapi/
│   │   ├── monorepo/
│   │   └── edge-cases/
│   └── snapshots/                      # Vault output snapshots
│
├── docs/
│   ├── getting-started.md
│   ├── configuration.md
│   ├── plugins.md
│   ├── ci-integration.md
│   └── architecture.md
│
├── .github/
│   ├── workflows/
│   │   ├── ci.yml                     # Test + lint on PR
│   │   └── release.yml                # npm publish on tag
│   └── ISSUE_TEMPLATE/
│
├── package.json
├── vitest.config.ts
├── tsconfig.json                      # If using TypeScript (compile to .mjs)
├── LICENSE                            # MIT
├── README.md
├── CONTRIBUTING.md
└── CHANGELOG.md
```

### Key dependency decisions

| Dependency | Purpose | Why this one |
|---|---|---|
| `web-tree-sitter` | AST parsing | WASM, no native deps, 100+ languages |
| `sql.js` | SQLite | WASM, no native deps (better-sqlite3 needs compilation) |
| `commander` | CLI framework | Standard, lightweight, great DX |
| `chalk` | Terminal colors | Standard, lightweight |
| `handlebars` | Vault templates | Logic-less, fast, well-known |
| `chokidar` | File watching | Standard, cross-platform |
| `ora` | Spinners | Clean terminal spinners |
| `glob` | File matching | Standard glob patterns |
| `ignore` | Gitignore parsing | Handles .gitignore correctly |

Total: ~8 direct dependencies. All pure JS/WASM. Zero native compilation.

---

## 20. Competitive Landscape

| Tool | What it does | Kodegraf's edge |
|---|---|---|
| **Repomix / repo-pack** | Packs code into one file for AI context | Kodegraf builds a GRAPH for humans. Doesn't stuff AI context. |
| **Supermemory** | Cloud memory for AI agents | Kodegraf is local-first, code-derived, Obsidian-viewable |
| **Claude /init** | Generates generic CLAUDE.md | Kodegraf generates a knowledge VAULT, not a single prompt file |
| **Context7** | Public library docs for AI | Kodegraf is YOUR INTERNAL codebase, not public libraries |
| **Obsidian MCP** | Lets Claude read your notes | Kodegraf auto-GENERATES notes from code (not manual notes) |
| **Scope / Bito / Tabnine** | Cloud SaaS codebase understanding | Kodegraf is open source, local, free, Obsidian-native |
| **ESLint / Biome** | Catches code style issues | Kodegraf catches AI HALLUCINATION patterns (wrong names, values) |
| **Nx affected / Turborepo** | Build-level dependency analysis | Kodegraf does feature-level + test-gap + architecture analysis |
| **Madge** | Dependency visualization | Kodegraf does deps + types + enums + routes + tests + temporal + validation |
| **SourceGraph** | Code search and navigation (cloud) | Kodegraf is local, graph-first, Obsidian-native, includes validation |
| **Aider /map** | Repo map for AI context | Kodegraf separates graph (for humans) from validation (for CI) |
| **@optave/codegraph** | tree-sitter dependency graph + MCP | Kodegraf adds Obsidian vault, CI validation, hallucination catching, feature detection |

### Kodegraf's unique position

**No other tool combines all three:**
1. Human-browsable knowledge graph (Obsidian vault)
2. Zero-LLM developer queries (CLI)
3. AI hallucination validation (CI/CD)

**No other tool takes the "verify, don't feed" approach.** Everyone else is adding more context. Kodegraf validates output.

---

## 21. Metrics & Success Criteria

### Launch metrics (first 30 days)

| Metric | Target | Measurement |
|---|---|---|
| GitHub stars | 500+ | GitHub |
| npm weekly downloads | 1,000+ | npm stats |
| Unique repos using `kodegraf build` | 100+ | Opt-in telemetry (anonymous) |
| Twitter/X mentions | 50+ | Search |
| Blog post coverage | 3+ | Search |
| Community plugins published | 2+ | npm search |

### Quality metrics (ongoing)

| Metric | Target | Measurement |
|---|---|---|
| Build success rate | > 95% on valid repos | CI tests on OSS repos |
| Parse coverage | > 90% of files in supported languages | Tracked in `kodegraf stats` |
| Check accuracy | Zero false positives on valid code | Integration tests |
| Validation catch rate | > 80% of common hallucination patterns | `kodegraf validate` benchmarks |
| Build time (1K files) | < 10 seconds | Benchmark suite |
| Memory usage | < 512MB for 10K file repo | Benchmark suite |

### User-reported metrics (in vault README)

After each build, `kodegraf stats` shows:
```
Kodegraf Stats
   Nodes: 342 | Edges: 1,205 | Features: 4
   Languages: TypeScript (45), JavaScript (3)
   Test coverage: 72% (34/47 source files)
   Hub files: 3 (auth.server.ts, db.server.ts, utils.ts)
   Boundary violations: 2
   Circular dependencies: 1
   Risk: 5 HIGH, 12 MEDIUM, 30 LOW
   Last build: 4.2s | Graph freshness: 2 min ago
```

---

## 22. Build Plan & Milestones

### Phase 1: Foundation — Graph + Vault (Week 1-2)

**Goal:** Developer can run `kodegraf build` and open their codebase as an Obsidian vault.

**Week 1:**
- [ ] Project scaffolding (package.json, CLI entry, config system)
- [ ] File walker with gitignore + config filtering
- [ ] Language detection from extensions
- [ ] tree-sitter WASM integration + grammar auto-download
- [ ] TypeScript/JavaScript parser (functions, types, enums, imports, exports)
- [ ] SQLite graph storage (nodes, edges, basic queries)
- [ ] Unit tests for all extractors

**Week 2:**
- [ ] Feature cluster detection (import analysis, Louvain or simpler heuristic)
- [ ] Git integration (recent changes, change frequency, blame for created_at)
- [ ] Test coverage mapping (convention-based)
- [ ] Risk score computation
- [ ] Vault generator (all templates: module, type, enum, feature, README, architecture)
- [ ] Backlink resolution
- [ ] `kodegraf init` interactive setup
- [ ] `kodegraf build` end-to-end working
- [ ] `kodegraf export --obsidian` working
- [ ] Integration tests on fixture codebases
- [ ] **Ship: npm publish, README, Getting Started guide**

**Deliverable:** `npx kodegraf build` -> opens in Obsidian -> working knowledge graph.

### Phase 2: Query + Check (Week 3-4)

**Goal:** Developer can query the graph and validate files against it.

**Week 3:**
- [ ] FTS5 setup for natural language queries
- [ ] Query parser and pattern classifier
- [ ] Graph traversal (BFS/DFS for impact analysis)
- [ ] Fuzzy symbol resolution
- [ ] `kodegraf query` working
- [ ] `kodegraf deps` / `kodegraf dependents` / `kodegraf impact` working
- [ ] `kodegraf gaps` / `kodegraf hubs` / `kodegraf boundaries` working
- [ ] `kodegraf recent` / `kodegraf hotspots` working

**Week 4:**
- [ ] File validation engine (checker orchestrator)
- [ ] All check types implemented (import-exists, export-exists, model-name, enum-value, fn-signature, fn-exists, type-field, boundary, test-exists, env-var)
- [ ] Diff mode (parse git diff, check only changed lines)
- [ ] Fix suggestions
- [ ] Reporter (terminal output with colors)
- [ ] `kodegraf check` / `kodegraf check --diff` working
- [ ] Integration tests for all check types
- [ ] **Ship: v0.2 — query + check**

**Deliverable:** `kodegraf query "what depends on auth"` -> instant answer. `kodegraf check` -> catches hallucinations.

### Phase 3: CI/CD + More Languages (Week 5-6)

**Goal:** Kodegraf runs in CI and catches hallucinations in PRs automatically.

**Week 5:**
- [ ] CI mode output (GitHub Actions annotations format)
- [ ] PR comment generation (via GitHub API)
- [ ] GitHub Action wrapper (`kodegraf/kodegraf-action`)
- [ ] Pre-commit / post-commit hook support
- [ ] `kodegraf sync` (incremental update from git diff)
- [ ] Caching strategy for CI (graph.db as artifact)

**Week 6:**
- [ ] Python parser (functions, classes, imports, decorators, FastAPI/Flask routes)
- [ ] Prisma schema parser (models, enums, relations)
- [ ] Heuristic extractor engine (config-driven regex patterns)
- [ ] Cross-language edge support
- [ ] Plugin loader
- [ ] Built-in plugins: remix, nextjs, prisma, express
- [ ] **Ship: v0.3 — CI integration + Python + plugins**

**Deliverable:** GitHub Action catches hallucinations in PRs. Python supported. Plugin system works.

### Phase 4: Validate + Polish (Week 7-8)

**Goal:** v1.0 — production-ready, documented, community-ready.

**Week 7:**
- [ ] LLM benchmarking engine (task generation, execution, scoring)
- [ ] Hallucination table in SQLite
- [ ] "Common hallucinations" written into vault files
- [ ] `kodegraf validate` / `kodegraf validate --compare` working
- [ ] Watch mode (`kodegraf watch`)
- [ ] Temporal tracking (superseded_by, renamed detection)
- [ ] Mermaid export (`kodegraf export --mermaid`)
- [ ] CLAUDE.md / AGENTS.md generation (opt-in, minimal)

**Week 8:**
- [ ] Performance optimization (parallel parsing, batch writes)
- [ ] Edge case handling (circular imports, re-exports, barrel files, dynamic imports)
- [ ] Documentation site (getting-started, config, plugins, CI, architecture)
- [ ] CONTRIBUTING.md
- [ ] CHANGELOG.md
- [ ] Example repos (showcase Kodegraf on real OSS projects)
- [ ] Launch content (blog post, X thread, HN post)
- [ ] **Ship: v1.0**

**Deliverable:** Production-quality open-source tool. Full documentation. Launch.

### Post-v1 roadmap (see section 24)

---

## 23. Open Questions & Decisions

| # | Question | Options | Recommendation | Status |
|---|---|---|---|---|
| 1 | **npm package name** | `kodegraf` vs `@kodegraf/cli` | Unscoped `kodegraf` if available | CHECK |
| 2 | **Language: TypeScript or JavaScript?** | Write in TS (compile to ESM) vs pure ESM .mjs | TypeScript — better maintainability, types for plugin API | DECIDE |
| 3 | **SQLite: sql.js (WASM) or better-sqlite3 (native)?** | sql.js: zero native deps, slower. better-sqlite3: faster, needs compilation. | sql.js for v1 (portability), migrate to better-sqlite3 if perf needed | DECIDE |
| 4 | **Feature detection algorithm** | Simple heuristic (shared imports) vs Louvain community detection | Start with simple heuristic, add Louvain if needed | DECIDE |
| 5 | **Vault in git or gitignored?** | Committed (team can browse on GitHub) vs ignored (derived artifact) | Default: ignored. Option to commit. | DECIDE |
| 6 | **Watch mode in v1?** | Include in v1 or defer to v1.1 | Defer — nice-to-have, not critical | DECIDE |
| 7 | **Opt-in telemetry?** | Anonymous usage stats vs no telemetry | No telemetry for v1. Add opt-in later. | DECIDE |
| 8 | **Monorepo support in v1?** | Full monorepo (workspace detection) vs single-root only | Single-root for v1. Monorepo in v1.1. | DECIDE |
| 9 | **Domain** | kodegraf.dev vs kodegraf.io vs kodegraf.com | .dev (developer brand) | CHECK |
| 10 | **License** | MIT vs Apache 2.0 | MIT — simpler, more adoption | DECIDE |

---

## 24. Future Roadmap (Post-v1)

### v1.1 — Team features
- Monorepo / workspace support (detect packages, cross-package edges)
- Vault published to GitHub Pages (auto-deploy)
- Team dashboard (aggregate stats across repos)
- Slack integration (weekly architecture health report)

### v1.2 — IDE integration
- VS Code extension (inline risk warnings, "see in graph" code lens)
- LSP server (hover to see dependents, go-to-feature)
- Obsidian plugin (sync graph from CLI, custom views)

### v1.3 — Advanced analysis
- Dead code detection (exported but never imported)
- API versioning tracking (breaking changes between versions)
- Complexity scoring (cyclomatic complexity from AST)
- Security surface mapping (which functions handle user input)

### v2.0 — SaaS layer (optional, monetization path)
- Cloud dashboard for teams (graph visualization, trend tracking)
- Hosted CI integration (no self-setup)
- AI accuracy leaderboard (anonymized, cross-company)
- Paid team features (SSO, audit log, custom reports)
- Open core model: CLI stays free forever, team features paid
