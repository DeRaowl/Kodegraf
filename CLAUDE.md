# Kodegraf

Kodegraf builds a knowledge graph of codebases and exposes it to AI assistants via MCP. Four Rust crates, two binaries, one SQLite database.

## Using Kodegraf tools in this repo

Use the kodegraf MCP tools before falling back to Grep, Glob, or Read.

| You need to... | Use this |
|---|---|
| Find a function, type, or symbol | `kodegraf_find` |
| Trace who calls a function | `kodegraf_query` with `callers_of` |
| Understand a file's dependencies | `kodegraf_deps` |
| See what breaks if you change something | `kodegraf_impact` |
| Validate code you wrote | `kodegraf_check` |
| Get a quick overview of the graph | `kodegraf_context` |

## Architecture

```
crates/kodegraf-core      Graph store, tree-sitter parser, FTS5, flows, signals
crates/kodegraf-checks    DiffGuard: 12 validation rules
crates/kodegraf-cli       CLI binary (kodegraf)
crates/kodegraf-mcp       MCP server binary (kodegraf-mcp), rmcp SDK, 17 tools
```

## Commands

```bash
cargo build --workspace       # Build
cargo test --workspace        # 112 tests
cargo clippy --workspace      # Lint
cargo install --path crates/kodegraf-cli   # Install CLI
cargo install --path crates/kodegraf-mcp   # Install MCP server
```

## Conventions

- `anyhow::Result` in CLI, `thiserror` in libraries
- SQL: parameterized queries only, `prepare_cached` for hot paths
- Paths: repo-relative in the graph, resolved at query time
- Tests: `#[cfg(test)] mod tests` in each module
- No network calls, no telemetry, no cloud — local-only
