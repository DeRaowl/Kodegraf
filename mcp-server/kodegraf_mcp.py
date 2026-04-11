"""Kodegraf MCP Server — FastMCP wrapper around the Rust CLI.

Every tool call is logged to .kodegraf/mcp-trace.log for debugging.
"""
import os
import subprocess
import time
from fastmcp import FastMCP

KODEGRAF_BIN = os.path.expanduser("~/.cargo/bin/kodegraf")
LOG_FILE = "/Users/rahulm/Documents/workspace/frontend/.kodegraf/mcp-trace.log"

# Find the actual project root (walk up from cwd looking for .git)
def _find_project_root() -> str:
    d = os.getcwd()
    while d != os.path.dirname(d):
        if os.path.isdir(os.path.join(d, ".git")):
            return d
        d = os.path.dirname(d)
    return os.getcwd()

PROJECT_ROOT = _find_project_root()


def _log(msg: str):
    try:
        with open(LOG_FILE, "a") as f:
            f.write(f"[{int(time.time())}] {msg}\n")
            f.flush()
    except Exception as e:
        import sys
        print(f"LOG ERROR: {e}", file=sys.stderr)


_log(f"=== Server starting. cwd={os.getcwd()} bin={KODEGRAF_BIN} ===")

mcp = FastMCP(
    "kodegraf",
    instructions=(
        "Kodegraf knowledge graph. ALWAYS use these tools BEFORE Grep/Glob/Read."
    ),
)


def _run_kodegraf(*args: str) -> str:
    """Run a kodegraf CLI command and return stdout."""
    cmd = [KODEGRAF_BIN, *args]
    _log(f"RUN: {' '.join(cmd)} (cwd={PROJECT_ROOT})")
    try:
        result = subprocess.run(
            cmd, capture_output=True, text=True, timeout=30, cwd=PROJECT_ROOT,
        )
        stdout = result.stdout.strip()
        stderr = result.stderr.strip()
        _log(f"  exit={result.returncode} stdout={len(stdout)}chars stderr={stderr[:200] if stderr else '(none)'}")
        if result.returncode == 0:
            return stdout
        else:
            error = stderr or stdout or "Unknown error"
            _log(f"  ERROR: {error[:300]}")
            return f"Error: {error}"
    except FileNotFoundError:
        _log(f"  BINARY NOT FOUND: {KODEGRAF_BIN}")
        return f"Error: kodegraf binary not found at {KODEGRAF_BIN}"
    except subprocess.TimeoutExpired:
        _log("  TIMEOUT")
        return "Error: command timed out"


@mcp.tool()
def kodegraf_find(query: str) -> str:
    """PREFERRED over Grep/Glob. Find functions, classes, types by name.

    Returns qualified names, signatures, file paths, and line numbers
    from the pre-built knowledge graph. Much faster than grep.

    Args:
        query: Symbol name to search for.
    """
    _log(f"TOOL kodegraf_find(query={query!r})")
    result = _run_kodegraf("find", query)
    _log(f"  RETURN: {result[:200]}")
    return result


@mcp.tool()
def kodegraf_search(query: str) -> str:
    """PREFERRED over Grep for codebase search. Searches the knowledge graph.

    Args:
        query: Search query (supports natural language and camelCase).
    """
    _log(f"TOOL kodegraf_search(query={query!r})")
    result = _run_kodegraf("find", query)
    _log(f"  RETURN: {result[:200]}")
    return result


@mcp.tool()
def kodegraf_deps(target: str) -> str:
    """PREFERRED over Read for understanding imports. Shows what a file depends on.

    Args:
        target: File path or qualified name.
    """
    _log(f"TOOL kodegraf_deps(target={target!r})")
    return _run_kodegraf("deps", target)


@mcp.tool()
def kodegraf_dependents(target: str) -> str:
    """PREFERRED over Grep for reverse dependencies. Shows what imports this file.

    Args:
        target: File path or qualified name.
    """
    _log(f"TOOL kodegraf_dependents(target={target!r})")
    return _run_kodegraf("dependents", target)


@mcp.tool()
def kodegraf_check(file: str) -> str:
    """MUST USE after writing/editing files. Validates imports, signatures, enum values.

    Args:
        file: File path to validate.
    """
    _log(f"TOOL kodegraf_check(file={file!r})")
    return _run_kodegraf("check", file)


@mcp.tool()
def kodegraf_status() -> str:
    """Show knowledge graph statistics."""
    _log("TOOL kodegraf_status()")
    return _run_kodegraf("status")


def main():
    import sys
    global PROJECT_ROOT
    # Accept project root as first argument (passed by .mcp.json args)
    if len(sys.argv) > 1 and os.path.isdir(sys.argv[1]):
        PROJECT_ROOT = sys.argv[1]
        _log(f"Project root from arg: {PROJECT_ROOT}")
    _log(f"main() starting. PROJECT_ROOT={PROJECT_ROOT}")
    # Suppress FastMCP's banner — it can confuse MCP clients
    import logging
    logging.disable(logging.CRITICAL)
    mcp.run(transport="stdio")


if __name__ == "__main__":
    main()
