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
                "tools": {}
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
                tool_schema("kodegraf_find", "Find a symbol by name (fuzzy search)", json!({
                    "type": "object",
                    "properties": {
                        "query": {"type": "string", "description": "Symbol name to search for"},
                        "limit": {"type": "integer", "default": 10, "description": "Max results"}
                    },
                    "required": ["query"]
                })),
                tool_schema("kodegraf_deps", "Show what a file or symbol depends on", json!({
                    "type": "object",
                    "properties": {
                        "target": {"type": "string", "description": "File path or qualified name"}
                    },
                    "required": ["target"]
                })),
                tool_schema("kodegraf_dependents", "Show what depends on a file or symbol", json!({
                    "type": "object",
                    "properties": {
                        "target": {"type": "string", "description": "File path or qualified name"}
                    },
                    "required": ["target"]
                })),
                tool_schema("kodegraf_impact", "Blast-radius analysis for changed files", json!({
                    "type": "object",
                    "properties": {
                        "files": {"type": "array", "items": {"type": "string"}, "description": "Changed file paths"},
                        "max_depth": {"type": "integer", "default": 2},
                        "max_nodes": {"type": "integer", "default": 500}
                    },
                    "required": ["files"]
                })),
                tool_schema("kodegraf_check", "Validate a file against the graph (DiffGuard)", json!({
                    "type": "object",
                    "properties": {
                        "file": {"type": "string", "description": "File path to validate"},
                        "source": {"type": "string", "description": "File content (if not reading from disk)"}
                    },
                    "required": ["file"]
                })),
                tool_schema("kodegraf_exports", "List exports of a file or module", json!({
                    "type": "object",
                    "properties": {
                        "file": {"type": "string", "description": "File path"}
                    },
                    "required": ["file"]
                })),
                tool_schema("kodegraf_enum_values", "Get valid values of an enum type", json!({
                    "type": "object",
                    "properties": {
                        "enum_name": {"type": "string", "description": "Enum name to look up"}
                    },
                    "required": ["enum_name"]
                })),
                tool_schema("kodegraf_search", "Full-text search across the graph", json!({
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
