mod handlers;

use std::sync::Arc;

use anyhow::Result;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

use crate::ServerState;

/// Serve MCP tools over stdio using JSON-RPC 2.0.
pub async fn serve_stdio(state: Arc<ServerState>) -> Result<()> {
    let stdin = tokio::io::stdin();
    let mut stdout = tokio::io::stdout();
    let mut reader = BufReader::new(stdin);
    let mut line = String::new();

    // Send server info on startup (MCP initialize response)
    loop {
        line.clear();
        let bytes_read = reader.read_line(&mut line).await?;
        if bytes_read == 0 {
            break; // EOF
        }

        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let request: Value = match serde_json::from_str(trimmed) {
            Ok(v) => v,
            Err(e) => {
                let error_response = json!({
                    "jsonrpc": "2.0",
                    "error": {"code": -32700, "message": format!("Parse error: {}", e)},
                    "id": null
                });
                write_response(&mut stdout, &error_response).await?;
                continue;
            }
        };

        let id = request.get("id").cloned().unwrap_or(Value::Null);
        let method = request.get("method").and_then(|m| m.as_str()).unwrap_or("");
        let params = request.get("params").cloned().unwrap_or(json!({}));

        let response = match method {
            "initialize" => handle_initialize(&id),
            "tools/list" => handle_tools_list(&id),
            "tools/call" => {
                let tool_name = params.get("name").and_then(|n| n.as_str()).unwrap_or("");
                let arguments = params.get("arguments").cloned().unwrap_or(json!({}));
                handle_tool_call(&id, tool_name, &arguments, &state).await
            }
            "prompts/list" => handle_prompts_list(&id),
            "prompts/get" => {
                let prompt_name = params.get("name").and_then(|n| n.as_str()).unwrap_or("");
                handle_prompts_get(&id, prompt_name)
            }
            "notifications/initialized" => continue, // No response needed for notifications
            _ => json!({
                "jsonrpc": "2.0",
                "error": {"code": -32601, "message": format!("Method not found: {}", method)},
                "id": id
            }),
        };

        write_response(&mut stdout, &response).await?;
    }

    Ok(())
}

async fn write_response(
    stdout: &mut tokio::io::Stdout,
    response: &Value,
) -> Result<()> {
    let json = serde_json::to_string(response)?;
    stdout.write_all(json.as_bytes()).await?;
    stdout.write_all(b"\n").await?;
    stdout.flush().await?;
    Ok(())
}

fn handle_initialize(id: &Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "result": {
            "protocolVersion": "2024-11-05",
            "capabilities": {
                "tools": {},
                "prompts": {}
            },
            "serverInfo": {
                "name": "kodegraf",
                "version": env!("CARGO_PKG_VERSION")
            }
        },
        "id": id
    })
}

fn handle_tools_list(id: &Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "result": {
            "tools": [
                tool_schema("kodegraf_build", "Build or incrementally update the knowledge graph", json!({
                    "type": "object",
                    "properties": {
                        "mode": {"type": "string", "enum": ["full", "incremental"], "default": "incremental", "description": "Build mode"}
                    }
                })),
                tool_schema("kodegraf_find", "PREFERRED over Grep/Glob for finding functions, classes, types, and symbols. Returns qualified names, signatures, line numbers, and file paths from the pre-built knowledge graph.", json!({
                    "type": "object",
                    "properties": {
                        "query": {"type": "string", "description": "Symbol name to search for"},
                        "limit": {"type": "integer", "default": 10, "description": "Max results"}
                    },
                    "required": ["query"]
                })),
                tool_schema("kodegraf_deps", "PREFERRED over Read for understanding imports. Shows resolved file paths a module depends on, not raw import strings.", json!({
                    "type": "object",
                    "properties": {
                        "target": {"type": "string", "description": "File path or qualified name"}
                    },
                    "required": ["target"]
                })),
                tool_schema("kodegraf_dependents", "PREFERRED over Grep for finding reverse dependencies. Shows all files that import this file — answers 'what breaks if I change this?'", json!({
                    "type": "object",
                    "properties": {
                        "target": {"type": "string", "description": "File path or qualified name"}
                    },
                    "required": ["target"]
                })),
                tool_schema("kodegraf_impact", "Compute blast radius — transitively affected files, functions, and tests when files change. Use before any code review or merge.", json!({
                    "type": "object",
                    "properties": {
                        "files": {"type": "array", "items": {"type": "string"}, "description": "Changed file paths"},
                        "max_depth": {"type": "integer", "default": 2},
                        "max_nodes": {"type": "integer", "default": 500}
                    },
                    "required": ["files"]
                })),
                tool_schema("kodegraf_check", "MUST USE after writing or editing any file. Validates imports exist, function signatures match, enum values are correct. Catches AI hallucinations.", json!({
                    "type": "object",
                    "properties": {
                        "file": {"type": "string", "description": "File path to validate"},
                        "source": {"type": "string", "description": "File content (if not reading from disk)"}
                    },
                    "required": ["file"]
                })),
                tool_schema("kodegraf_exports", "PREFERRED over Read for listing what a file exports. Returns function names, signatures, and types from the knowledge graph.", json!({
                    "type": "object",
                    "properties": {
                        "file": {"type": "string", "description": "File path"}
                    },
                    "required": ["file"]
                })),
                tool_schema("kodegraf_enum_values", "Get valid enum/union values — NEVER guess enum values, always look them up here first.", json!({
                    "type": "object",
                    "properties": {
                        "enum_name": {"type": "string", "description": "Enum name to look up"}
                    },
                    "required": ["enum_name"]
                })),
                tool_schema("kodegraf_search", "PREFERRED over Grep for codebase-wide search. Searches the knowledge graph across all functions, classes, and files.", json!({
                    "type": "object",
                    "properties": {
                        "query": {"type": "string", "description": "Search query"},
                        "limit": {"type": "integer", "default": 20}
                    },
                    "required": ["query"]
                })),
                tool_schema("kodegraf_insights", "Quality metrics and failure patterns", json!({
                    "type": "object",
                    "properties": {
                        "detail_level": {"type": "string", "enum": ["minimal", "full"], "default": "minimal"}
                    }
                })),
            ]
        },
        "id": id
    })
}

fn tool_schema(name: &str, description: &str, input_schema: Value) -> Value {
    json!({
        "name": name,
        "description": description,
        "inputSchema": input_schema
    })
}

// --- MCP Prompts ---
// These inject behavioral directives that make Claude prefer Kodegraf tools
// over built-in Grep/Read/Glob. Ported from code-review-graph's prompts.py.

fn handle_prompts_list(id: &Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "result": {
            "prompts": [
                {
                    "name": "review_changes",
                    "description": "Review code changes using the knowledge graph for precise impact analysis"
                },
                {
                    "name": "debug_issue",
                    "description": "Debug an issue by tracing call chains and dependencies through the graph"
                },
                {
                    "name": "onboard_developer",
                    "description": "Understand codebase architecture using the knowledge graph"
                },
                {
                    "name": "pre_merge_check",
                    "description": "Pre-merge validation: blast radius, test coverage gaps, and risk analysis"
                },
                {
                    "name": "kodegraf_workflow",
                    "description": "Standard Kodegraf workflow — ALWAYS start here for any codebase question"
                }
            ]
        },
        "id": id
    })
}

fn handle_prompts_get(id: &Value, prompt_name: &str) -> Value {
    let preamble = "\
IMPORTANT: You have access to Kodegraf MCP tools which provide a pre-built knowledge graph \
of this codebase. ALWAYS use Kodegraf tools FIRST before falling back to Grep, Glob, or Read. \
Kodegraf tools return structured, accurate results with resolved imports, function signatures, \
and dependency edges — far more precise than text-based grep.\n\n\
Tool reference:\n\
- kodegraf_find: Find any symbol (function, class, type, constant) by name\n\
- kodegraf_deps: What does a file import?\n\
- kodegraf_dependents: What files import this file? (reverse dependencies)\n\
- kodegraf_impact: Blast radius — what's transitively affected by changes?\n\
- kodegraf_check: Validate a file for hallucinated imports, wrong signatures, bad enum values\n\
- kodegraf_exports: List a file's exported symbols\n\
- kodegraf_enum_values: Get valid values of an enum type\n\
- kodegraf_search: Full-text search across all symbols\n\
- kodegraf_insights: Quality metrics and failure patterns\n\n\
ALWAYS call kodegraf_check after writing or editing any file.\n\n";

    let content = match prompt_name {
        "review_changes" => format!(
            "{}Review the recent code changes. Steps:\n\
            1. Call kodegraf_impact to see the blast radius of changed files\n\
            2. Call kodegraf_dependents on each changed file to find affected consumers\n\
            3. Call kodegraf_check on each changed file to validate correctness\n\
            4. Summarize: risk level, affected files, test coverage gaps",
            preamble
        ),
        "debug_issue" => format!(
            "{}Debug the reported issue. Steps:\n\
            1. Call kodegraf_find to locate the relevant function/component\n\
            2. Call kodegraf_deps to trace its dependencies\n\
            3. Call kodegraf_dependents to find callers\n\
            4. Read only the specific files identified by the graph",
            preamble
        ),
        "onboard_developer" => format!(
            "{}Explain this codebase's architecture. Steps:\n\
            1. Call kodegraf_search to find key modules and entry points\n\
            2. Call kodegraf_deps on main entry files to map the dependency tree\n\
            3. Call kodegraf_insights for quality overview\n\
            4. Summarize: architecture, key modules, conventions",
            preamble
        ),
        "pre_merge_check" => format!(
            "{}Pre-merge validation. Steps:\n\
            1. Call kodegraf_impact to compute blast radius\n\
            2. Call kodegraf_check on every changed file\n\
            3. Call kodegraf_dependents to verify no broken consumers\n\
            4. Report: risk score, test gaps, suggestions",
            preamble
        ),
        "kodegraf_workflow" => format!(
            "{}For ANY codebase question, use Kodegraf tools first:\n\
            - \"What is X?\" → kodegraf_find\n\
            - \"What uses X?\" → kodegraf_dependents\n\
            - \"What does X use?\" → kodegraf_deps\n\
            - \"What breaks if I change X?\" → kodegraf_impact\n\
            - \"Is my code correct?\" → kodegraf_check\n\n\
            Only fall back to Grep/Read if Kodegraf returns no results.",
            preamble
        ),
        _ => format!("Unknown prompt: {}", prompt_name),
    };

    json!({
        "jsonrpc": "2.0",
        "result": {
            "messages": [
                {
                    "role": "user",
                    "content": {
                        "type": "text",
                        "text": content
                    }
                }
            ]
        },
        "id": id
    })
}

async fn handle_tool_call(
    id: &Value,
    tool_name: &str,
    arguments: &Value,
    state: &Arc<ServerState>,
) -> Value {
    let state = state.clone();
    let tool_name = tool_name.to_string();
    let arguments = arguments.clone();
    let id = id.clone();

    // Run the tool in a blocking task to avoid blocking the async runtime
    // (rusqlite is sync I/O)
    let result = tokio::task::spawn_blocking(move || {
        handlers::dispatch_tool(&tool_name, &arguments, &state)
    })
    .await;

    match result {
        Ok(Ok(content)) => json!({
            "jsonrpc": "2.0",
            "result": {
                "content": [{"type": "text", "text": content}]
            },
            "id": id
        }),
        Ok(Err(e)) => json!({
            "jsonrpc": "2.0",
            "result": {
                "content": [{"type": "text", "text": format!("Error: {}", e)}],
                "isError": true
            },
            "id": id
        }),
        Err(e) => json!({
            "jsonrpc": "2.0",
            "error": {"code": -32603, "message": format!("Internal error: {}", e)},
            "id": id
        }),
    }
}
