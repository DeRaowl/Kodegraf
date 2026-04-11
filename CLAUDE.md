# Kodegraf Project Rules

## Always use Kodegraf MCP tools for codebase context

When you need to understand this codebase — finding functions, types, enums, imports, dependencies, or checking if something exists — **always use the kodegraf MCP tools first** before falling back to Grep, Glob, or Read.

### When to use which tool:

| You need to... | Use this tool |
|---|---|
| Find a function, type, enum, or any symbol | `kodegraf_find` |
| Know what values an enum has | `kodegraf_enum_values` |
| Know what a file exports | `kodegraf_exports` |
| Know what a file depends on | `kodegraf_deps` |
| Know what depends on a file | `kodegraf_dependents` |
| Search for anything related to a topic | `kodegraf_search` |
| Verify code you just wrote is correct | `kodegraf_check` |

### Rules:
- Never guess internal function names, enum values, or import paths — always look them up via Kodegraf
- If `kodegraf_find` returns no results, THEN fall back to Grep/Glob
- After writing code, use `kodegraf_check` on every file you create or modify

## Architecture

- **Workspace**: 4 Rust crates under `crates/`
- **kodegraf-core**: Graph store (SQLite + FTS5), tree-sitter parser (11 languages), config, signals, walker
- **kodegraf-cli**: CLI binary with all subcommands
- **kodegraf-mcp**: MCP server binary (rmcp SDK, 10 tools, stdio transport)
- **kodegraf-checks**: DiffGuard validation engine (12 check types)

## Key Commands

```bash
cargo build --workspace          # Build all crates
cargo test --workspace           # Run tests (110+)
cargo clippy --workspace         # Lint
cargo install --path crates/kodegraf-cli   # Install CLI
cargo install --path crates/kodegraf-mcp   # Install MCP server
```

## Code Conventions

- **Error handling**: `anyhow::Result` for CLI, `thiserror` for library errors
- **SQL**: Always parameterized queries (`?`), never string interpolation
- **Paths**: Store repo-relative in graph, resolve at query time
- **Tests**: Unit tests in each module file (`#[cfg(test)] mod tests`)

## Security

- No `eval()`, `exec()`, or dynamic code execution
- No `shell=True` in subprocess calls
- SQL queries use parameterized `?` placeholders
- File paths validated to be within repo root
- See [SECURITY.md](SECURITY.md) for full policy
