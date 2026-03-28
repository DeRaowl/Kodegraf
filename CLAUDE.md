# Kodegraf Project Rules

## Always use Kodegraf MCP tools for codebase context

When you need to understand this codebase — finding functions, types, enums, imports, dependencies, or checking if something exists — **always use the kodegraf MCP tools first** before falling back to Grep, Glob, or Read.

The Kodegraf knowledge graph is the single source of truth for this codebase's structure. It knows every function, type, enum, class, constant, import, and export.

### When to use which tool:

| You need to... | Use this tool |
|---|---|
| Find a function, type, enum, or any symbol | `kodegraf_find` |
| Know what values an enum has | `kodegraf_enum_values` |
| Know what a file exports | `kodegraf_exports` |
| Know what a file depends on | `kodegraf_deps` |
| Know what depends on a file (impact of changes) | `kodegraf_dependents` |
| Search for anything related to a topic | `kodegraf_search` |
| Verify code you just wrote is correct | `kodegraf_check` |

### Before writing code:
1. Use `kodegraf_find` or `kodegraf_exports` to verify function names, parameter signatures, and return types
2. Use `kodegraf_enum_values` to get valid enum values — never guess
3. Use `kodegraf_deps` to understand what a module depends on before modifying it
4. Use `kodegraf_dependents` to understand what will break if you change something

### After writing code:
1. Use `kodegraf_check` on every file you create or modify to catch errors before committing

### Rules:
- Never guess internal function names, enum values, or import paths — always look them up via Kodegraf
- If `kodegraf_find` returns no results, THEN fall back to Grep/Glob
- When asked about codebase structure, architecture, or dependencies, use `kodegraf_search` first
