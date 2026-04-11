# Contributing to Kodegraf

Thanks for your interest in contributing to Kodegraf! This document covers the development setup, conventions, and process.

## Development Setup

```bash
# Clone
git clone https://github.com/DeRaowl/kodegraf.git
cd kodegraf

# Build all crates
cargo build --workspace

# Run tests (110+)
cargo test --workspace

# Lint
cargo clippy --workspace

# Install locally for testing
cargo install --path crates/kodegraf-cli
cargo install --path crates/kodegraf-mcp
```

Requires Rust 1.75+ and git.

## Project Structure

```
crates/
  kodegraf-core/     Core library: graph, parser, config, signals, walker
  kodegraf-cli/      CLI binary (kodegraf)
  kodegraf-mcp/      MCP server binary (kodegraf-mcp)
  kodegraf-checks/   DiffGuard: 12 validation check types
```

## Code Conventions

- **Rust edition**: 2021
- **Error handling**: Use `anyhow::Result` for CLI, `thiserror` for library errors
- **SQL**: Always use parameterized queries (`?` placeholders), never string interpolation
- **Thread safety**: `Arc<Mutex<Connection>>` for SQLite in async contexts
- **File paths**: Always store repo-relative paths in the graph, resolve at query time
- **Testing**: Unit tests in each module, integration tests in `tests/`

## Making Changes

1. Fork the repo and create a branch from `main`
2. Make your changes
3. Add tests for new functionality
4. Run `cargo test --workspace` and `cargo clippy --workspace`
5. Open a PR with a clear description

## Areas for Contribution

- **Language support**: Add tree-sitter grammars for new languages
- **Check types**: New DiffGuard validation rules in `kodegraf-checks`
- **MCP tools**: New tools in `kodegraf-mcp`
- **Performance**: Parallel parsing, query optimization
- **Documentation**: Examples, guides, tutorials

## Release Process

Releases follow semver. Tagged releases trigger CI builds for cross-platform binaries.

## Code of Conduct

See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
