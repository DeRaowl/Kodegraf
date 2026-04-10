use std::path::{Path, PathBuf};

use anyhow::Result;
use serde_json::{json, Value};

/// A supported AI coding platform.
#[derive(Debug, Clone)]
pub struct Platform {
    pub name: &'static str,
    pub display_name: &'static str,
    pub config_path: PlatformConfigPath,
    pub config_format: ConfigFormat,
}

#[derive(Debug, Clone)]
pub enum PlatformConfigPath {
    /// Config lives in the project root (e.g., .mcp.json)
    ProjectRoot(&'static str),
    /// Config lives in the user's home directory
    HomeDir(Vec<&'static str>), // path segments under $HOME
}

#[derive(Debug, Clone, Copy)]
pub enum ConfigFormat {
    /// MCP config is a top-level JSON object with "mcpServers" key
    McpServersObject,
    /// Array-based config
    McpServersArray,
}

/// All supported platforms.
pub fn all_platforms() -> Vec<Platform> {
    vec![
        Platform {
            name: "claude-code",
            display_name: "Claude Code",
            config_path: PlatformConfigPath::ProjectRoot(".mcp.json"),
            config_format: ConfigFormat::McpServersObject,
        },
        Platform {
            name: "cursor",
            display_name: "Cursor",
            config_path: PlatformConfigPath::HomeDir(vec![".cursor", "mcp.json"]),
            config_format: ConfigFormat::McpServersObject,
        },
        Platform {
            name: "windsurf",
            display_name: "Windsurf",
            config_path: PlatformConfigPath::HomeDir(vec![".codeium", "windsurf", "mcp_config.json"]),
            config_format: ConfigFormat::McpServersObject,
        },
        Platform {
            name: "zed",
            display_name: "Zed",
            config_path: PlatformConfigPath::HomeDir(vec![".config", "zed", "settings.json"]),
            config_format: ConfigFormat::McpServersObject,
        },
        Platform {
            name: "continue",
            display_name: "Continue",
            config_path: PlatformConfigPath::HomeDir(vec![".continue", "config.json"]),
            config_format: ConfigFormat::McpServersObject,
        },
    ]
}

/// Detect which platforms are installed on this machine.
pub fn detect_platforms() -> Vec<Platform> {
    let home = match dirs_home() {
        Some(h) => h,
        None => return vec![],
    };

    all_platforms()
        .into_iter()
        .filter(|p| {
            match &p.config_path {
                PlatformConfigPath::ProjectRoot(_) => true, // Always available
                PlatformConfigPath::HomeDir(segments) => {
                    if segments.len() >= 1 {
                        // Check if the parent directory exists (e.g., ~/.cursor/)
                        let check_path = home.join(segments[0]);
                        check_path.exists()
                    } else {
                        false
                    }
                }
            }
        })
        .collect()
}

/// Generate the MCP server configuration entry for Kodegraf.
pub fn mcp_server_entry() -> Value {
    // Detect if kodegraf-mcp is available via cargo install or PATH
    let command = if which_exists("kodegraf-mcp") {
        "kodegraf-mcp"
    } else {
        "kodegraf-mcp"
    };

    json!({
        "command": command,
        "args": [],
        "type": "stdio"
    })
}

/// Write MCP configuration for a platform.
pub fn write_platform_config(
    platform: &Platform,
    repo_root: &Path,
) -> Result<PathBuf> {
    let config_path = resolve_config_path(platform, repo_root)?;

    // Read existing config or create empty
    let mut config: Value = if config_path.exists() {
        let content = std::fs::read_to_string(&config_path)?;
        serde_json::from_str(&content).unwrap_or(json!({}))
    } else {
        json!({})
    };

    // Add/update kodegraf entry
    let entry = mcp_server_entry();

    match platform.config_format {
        ConfigFormat::McpServersObject => {
            if !config.is_object() {
                config = json!({});
            }
            let servers = config
                .as_object_mut()
                .unwrap()
                .entry("mcpServers")
                .or_insert(json!({}));
            if let Some(obj) = servers.as_object_mut() {
                obj.insert("kodegraf".to_string(), entry);
            }
        }
        ConfigFormat::McpServersArray => {
            // Array format — add if not present
            if !config.is_object() {
                config = json!({});
            }
            let servers = config
                .as_object_mut()
                .unwrap()
                .entry("mcpServers")
                .or_insert(json!([]));
            if let Some(arr) = servers.as_array_mut() {
                // Remove existing kodegraf entry if present
                arr.retain(|v| v.get("name").and_then(|n| n.as_str()) != Some("kodegraf"));
                let mut entry_with_name = entry;
                entry_with_name.as_object_mut().map(|o| o.insert("name".to_string(), json!("kodegraf")));
                arr.push(entry_with_name);
            }
        }
    }

    // Write back
    if let Some(parent) = config_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let pretty = serde_json::to_string_pretty(&config)?;
    std::fs::write(&config_path, pretty)?;

    Ok(config_path)
}

/// Generate CLAUDE.md instructions for Kodegraf MCP tools.
pub fn generate_claude_md_instructions() -> String {
    r#"## Kodegraf — Codebase Intelligence

Use Kodegraf MCP tools for codebase context before falling back to Grep/Glob/Read.

| You need to... | Use this tool |
|---|---|
| Find a function, type, enum, or symbol | `kodegraf_find` |
| Know what a file depends on | `kodegraf_deps` |
| Know what depends on a file | `kodegraf_dependents` |
| See blast radius of changes | `kodegraf_impact` |
| Validate code you wrote | `kodegraf_check` |
| Know what a file exports | `kodegraf_exports` |
| Get valid enum values | `kodegraf_enum_values` |
| Search the codebase | `kodegraf_search` |
| See quality metrics | `kodegraf_insights` |

### Before writing code:
1. Use `kodegraf_find` to verify function names and signatures
2. Use `kodegraf_enum_values` to get valid enum values — never guess
3. Use `kodegraf_deps` to understand what a module depends on

### After writing code:
1. Use `kodegraf_check` on every file you create or modify
"#
    .to_string()
}

/// Generate PostToolUse hook configuration for Claude Code.
pub fn generate_hook_config() -> Value {
    json!({
        "hooks": {
            "PostToolUse": [{
                "matcher": "Write|Edit",
                "command": "kodegraf hook post-tool-use"
            }],
            "SessionStart": [{
                "command": "kodegraf hook session-start"
            }]
        }
    })
}

fn resolve_config_path(platform: &Platform, repo_root: &Path) -> Result<PathBuf> {
    match &platform.config_path {
        PlatformConfigPath::ProjectRoot(filename) => Ok(repo_root.join(filename)),
        PlatformConfigPath::HomeDir(segments) => {
            let home = dirs_home().ok_or_else(|| anyhow::anyhow!("Cannot determine home directory"))?;
            let mut path = home;
            for segment in segments {
                path = path.join(segment);
            }
            Ok(path)
        }
    }
}

fn dirs_home() -> Option<PathBuf> {
    std::env::var("HOME")
        .ok()
        .map(PathBuf::from)
        .or_else(|| std::env::var("USERPROFILE").ok().map(PathBuf::from))
}

fn which_exists(cmd: &str) -> bool {
    std::process::Command::new("which")
        .arg(cmd)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn mcp_entry_has_required_fields() {
        let entry = mcp_server_entry();
        assert!(entry.get("command").is_some());
        assert!(entry.get("type").is_some());
        assert_eq!(entry["type"], "stdio");
    }

    #[test]
    fn write_config_creates_new_file() {
        let dir = TempDir::new().unwrap();
        let platform = Platform {
            name: "claude-code",
            display_name: "Claude Code",
            config_path: PlatformConfigPath::ProjectRoot(".mcp.json"),
            config_format: ConfigFormat::McpServersObject,
        };

        let path = write_platform_config(&platform, dir.path()).unwrap();
        assert!(path.exists());

        let content: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert!(content["mcpServers"]["kodegraf"].is_object());
        assert_eq!(content["mcpServers"]["kodegraf"]["type"], "stdio");
    }

    #[test]
    fn write_config_preserves_existing_servers() {
        let dir = TempDir::new().unwrap();
        let mcp_path = dir.path().join(".mcp.json");

        // Write existing config with another server
        std::fs::write(
            &mcp_path,
            r#"{"mcpServers": {"other-tool": {"command": "other", "type": "stdio"}}}"#,
        ).unwrap();

        let platform = Platform {
            name: "claude-code",
            display_name: "Claude Code",
            config_path: PlatformConfigPath::ProjectRoot(".mcp.json"),
            config_format: ConfigFormat::McpServersObject,
        };

        write_platform_config(&platform, dir.path()).unwrap();

        let content: Value = serde_json::from_str(&std::fs::read_to_string(&mcp_path).unwrap()).unwrap();
        // Both servers should be present
        assert!(content["mcpServers"]["other-tool"].is_object());
        assert!(content["mcpServers"]["kodegraf"].is_object());
    }

    #[test]
    fn claude_md_instructions_are_nonempty() {
        let instructions = generate_claude_md_instructions();
        assert!(instructions.contains("kodegraf_find"));
        assert!(instructions.contains("kodegraf_check"));
    }
}
