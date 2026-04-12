use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use serde_json::{json, Value};

// Marker tags for idempotent injection
const MARKER_START: &str = "<!-- kodegraf:start -->";
const MARKER_END: &str = "<!-- kodegraf:end -->";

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

/// Result of a full install operation.
#[derive(Debug, Default)]
pub struct InstallResult {
    pub mcp_configs: Vec<String>,
    pub instruction_files: Vec<String>,
    pub hooks_written: bool,
    pub skills_written: Vec<String>,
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
            config_path: PlatformConfigPath::HomeDir(vec![
                ".codeium",
                "windsurf",
                "mcp_config.json",
            ]),
            config_format: ConfigFormat::McpServersObject,
        },
        Platform {
            name: "zed",
            display_name: "Zed",
            // macOS: ~/Library/Application Support/Zed/settings.json
            // Linux: ~/.config/zed/settings.json
            config_path: if cfg!(target_os = "macos") {
                PlatformConfigPath::HomeDir(vec![
                    "Library",
                    "Application Support",
                    "Zed",
                    "settings.json",
                ])
            } else {
                PlatformConfigPath::HomeDir(vec![".config", "zed", "settings.json"])
            },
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
/// Checks the FULL config path (or its parent dir) — not just the first segment.
/// This prevents false positives like detecting Zed on every Linux box (because ~/.config exists).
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
                    if segments.len() >= 2 {
                        // Check that the PARENT of the config file exists
                        // e.g., for Cursor: ~/.cursor/ must exist (not just ~/.cursor/mcp.json)
                        // e.g., for Zed: ~/Library/Application Support/Zed/ must exist
                        let mut check_path = home.clone();
                        for seg in &segments[..segments.len() - 1] {
                            check_path = check_path.join(seg);
                        }
                        check_path.exists()
                    } else if segments.len() == 1 {
                        home.join(segments[0]).exists()
                    } else {
                        false
                    }
                }
            }
        })
        .collect()
}

/// Generate the MCP server configuration entry for Kodegraf.
/// Uses absolute path to the binary — /bin/sh hooks and MCP spawners
/// may not have ~/.cargo/bin in PATH.
pub fn mcp_server_entry() -> Value {
    let mcp_bin = resolve_kodegraf_mcp_binary();

    json!({
        "command": mcp_bin,
        "args": []
    })
}

/// Resolve the absolute path to the kodegraf-mcp binary.
fn resolve_kodegraf_mcp_binary() -> String {
    let candidate = dirs_home()
        .map(|h| h.join(".cargo").join("bin").join("kodegraf-mcp"))
        .unwrap_or_default();

    if candidate.exists() {
        return candidate.to_string_lossy().to_string();
    }

    "kodegraf-mcp".to_string()
}

/// Write MCP configuration for a platform.
pub fn write_platform_config(platform: &Platform, repo_root: &Path) -> Result<PathBuf> {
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
                entry_with_name
                    .as_object_mut()
                    .map(|o| o.insert("name".to_string(), json!("kodegraf")));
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

/// Generate the marker-guarded instruction block for CLAUDE.md / AGENTS.md.
/// Language is deliberately aggressive — matching code-review-graph's
/// "IMPORTANT: ALWAYS use" pattern that makes Claude actually comply.
pub fn generate_instruction_block() -> String {
    format!(
        "{marker_start}\n\
         ## MCP Tools: Kodegraf Knowledge Graph\n\
         \n\
         **IMPORTANT: This project has a knowledge graph. ALWAYS use the\n\
         Kodegraf MCP tools BEFORE using Grep/Glob/Read to explore the\n\
         codebase.** The graph is faster, cheaper (fewer tokens), and gives\n\
         you structural context (callers, dependents, signatures) that file\n\
         scanning cannot.\n\
         \n\
         ### When to use graph tools FIRST\n\
         \n\
         - **Finding code**: `kodegraf_find` or `kodegraf_search` instead of Grep\n\
         - **Understanding imports**: `kodegraf_deps` instead of Read\n\
         - **Finding reverse deps**: `kodegraf_dependents` instead of Grep\n\
         - **Impact analysis**: `kodegraf_impact` instead of manually tracing imports\n\
         - **Validating code you wrote**: `kodegraf_check` after every Edit/Write\n\
         - **Enum/type values**: `kodegraf_enum_values` — never guess enum values\n\
         - **File exports**: `kodegraf_exports` instead of Read\n\
         \n\
         Fall back to Grep/Glob/Read **only** when the graph doesn't cover what you need.\n\
         \n\
         ### Workflow\n\
         \n\
         1. The graph auto-updates on file changes (via hooks).\n\
         2. After every Edit/Write, call `kodegraf_check` to validate.\n\
         3. Use `kodegraf_impact` before merging to understand blast radius.\n\
         {marker_end}",
        marker_start = MARKER_START,
        marker_end = MARKER_END,
    )
}

/// Inject a marker-guarded block into a file. Idempotent — replaces existing block or PREPENDS.
/// Prepending is critical: CLAUDE.md is read top-to-bottom, and AI assistants
/// prioritize instructions they see first.
pub fn inject_guarded_block(file_path: &Path, block: &str) -> Result<bool> {
    let existing = if file_path.exists() {
        std::fs::read_to_string(file_path)
            .with_context(|| format!("Failed to read {}", file_path.display()))?
    } else {
        String::new()
    };

    let new_content = if existing.contains(MARKER_START) && existing.contains(MARKER_END) {
        // Remove existing block, then prepend fresh version at the top.
        // Always at the top — Claude reads CLAUDE.md top-to-bottom.
        let start_idx = existing.find(MARKER_START).unwrap();
        let end_idx = existing.find(MARKER_END).unwrap() + MARKER_END.len();
        let without_block = format!("{}{}", &existing[..start_idx], &existing[end_idx..]);
        let trimmed = without_block.trim();
        if trimmed.is_empty() {
            block.to_string()
        } else {
            format!("{}\n\n{}", block, trimmed)
        }
    } else if existing.is_empty() {
        block.to_string()
    } else {
        // PREPEND — not append. Claude reads CLAUDE.md top-to-bottom.
        format!("{}\n\n{}", block, existing)
    };

    if let Some(parent) = file_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(file_path, &new_content)
        .with_context(|| format!("Failed to write {}", file_path.display()))?;

    Ok(true)
}

/// Inject instructions into all supported instruction files (CLAUDE.md, AGENTS.md, etc.)
pub fn inject_all_instruction_files(repo_root: &Path) -> Result<Vec<String>> {
    let block = generate_instruction_block();
    let targets = ["CLAUDE.md", "AGENTS.md", ".cursorrules", ".windsurfrules"];

    let mut written = Vec::new();
    for target in &targets {
        let path = repo_root.join(target);
        inject_guarded_block(&path, &block)?;
        written.push(target.to_string());
    }

    Ok(written)
}

/// Check if a hook entry (any format) contains "kodegraf" in its command.
fn entry_contains_kodegraf(v: &Value) -> bool {
    // Old flat format: { "command": "kodegraf ...", "matcher": "..." }
    if let Some(cmd) = v.get("command").and_then(|c| c.as_str()) {
        if cmd.contains("kodegraf") {
            return true;
        }
    }
    // New nested format: { "matcher": "...", "hooks": [{"command": "kodegraf ..."}] }
    if let Some(hooks) = v.get("hooks").and_then(|h| h.as_array()) {
        for h in hooks {
            if let Some(cmd) = h.get("command").and_then(|c| c.as_str()) {
                if cmd.contains("kodegraf") {
                    return true;
                }
            }
        }
    }
    false
}

/// Resolve the absolute path to the kodegraf binary.
/// Hooks run in `/bin/sh` which may not have ~/.cargo/bin in PATH.
fn resolve_kodegraf_binary() -> String {
    // Try common locations
    let candidates = [
        // Cargo install location
        dirs_home()
            .map(|h| h.join(".cargo").join("bin").join("kodegraf"))
            .unwrap_or_default(),
    ];

    for candidate in &candidates {
        if candidate.exists() {
            return candidate.to_string_lossy().to_string();
        }
    }

    // Fallback: hope it's in PATH
    "kodegraf".to_string()
}

/// Write Claude Code hooks to .claude/settings.json (merges with existing).
pub fn write_hooks_config(repo_root: &Path) -> Result<PathBuf> {
    let claude_dir = repo_root.join(".claude");
    std::fs::create_dir_all(&claude_dir)?;
    let settings_path = claude_dir.join("settings.json");
    let kodegraf_bin = resolve_kodegraf_binary();

    let mut config: Value = if settings_path.exists() {
        let content = std::fs::read_to_string(&settings_path)?;
        serde_json::from_str(&content).unwrap_or(json!({}))
    } else {
        json!({})
    };

    // Merge hooks — don't overwrite existing hooks, add ours
    let obj = config.as_object_mut().unwrap();
    let hooks = obj.entry("hooks").or_insert(json!({}));

    if let Some(hooks_obj) = hooks.as_object_mut() {
        // Claude Code hook format:
        // { "matcher": "Edit|Write", "hooks": [{"type": "command", "command": "...", "timeout": N}] }

        // PostToolUse hook
        let post_tool = hooks_obj.entry("PostToolUse").or_insert(json!([]));
        if let Some(arr) = post_tool.as_array_mut() {
            // Remove ALL kodegraf entries — both old flat format and new nested format
            arr.retain(|v| !entry_contains_kodegraf(v));
            arr.push(json!({
                "matcher": "Edit|Write|Bash",
                "hooks": [{
                    "type": "command",
                    "command": format!("{} update --fast", kodegraf_bin),
                    "timeout": 5000
                }]
            }));
        }

        // SessionStart hook
        let session_start = hooks_obj.entry("SessionStart").or_insert(json!([]));
        if let Some(arr) = session_start.as_array_mut() {
            arr.retain(|v| !entry_contains_kodegraf(v));
            arr.push(json!({
                "matcher": "",
                "hooks": [{
                    "type": "command",
                    "command": format!("{} session-greeting", kodegraf_bin),
                    "timeout": 10000
                }]
            }));
        }
    }

    let pretty = serde_json::to_string_pretty(&config)?;
    std::fs::write(&settings_path, pretty)?;

    Ok(settings_path)
}

/// Generate skill files in .claude/skills/ for workflow automation.
pub fn write_skill_files(repo_root: &Path) -> Result<Vec<String>> {
    let skills_dir = repo_root.join(".claude").join("skills");
    std::fs::create_dir_all(&skills_dir)?;

    let skills = [
        ("explore-codebase.md", generate_skill_explore()),
        ("review-changes.md", generate_skill_review()),
        ("debug-issue.md", generate_skill_debug()),
        ("refactor-safely.md", generate_skill_refactor()),
    ];

    let mut written = Vec::new();
    for (name, content) in &skills {
        let path = skills_dir.join(name);
        std::fs::write(&path, content)?;
        written.push(name.to_string());
    }

    Ok(written)
}

fn generate_skill_explore() -> String {
    r#"---
name: explore-codebase
description: Navigate codebase architecture using the Kodegraf knowledge graph
---

# Explore Codebase

Use Kodegraf tools to understand this codebase efficiently — never grep blindly.

## Steps

1. Start with `kodegraf_search` to find the area of interest
2. Use `kodegraf_deps` on key files to map the dependency tree
3. Use `kodegraf_exports` to understand module APIs
4. Use `kodegraf_insights` for quality overview and patterns

## Token Efficiency

- Prefer `kodegraf_find` over Grep — it returns structured results, not raw text
- One `kodegraf_deps` call replaces multiple Read calls to trace imports
- Use `kodegraf_impact` to scope your exploration — don't read unrelated files
"#
    .to_string()
}

fn generate_skill_review() -> String {
    r#"---
name: review-changes
description: Risk-scored code review using the Kodegraf knowledge graph
---

# Review Changes

Use Kodegraf to perform precise, graph-aware code review.

## Steps

1. Call `kodegraf_impact` with the changed file paths to compute blast radius
2. Call `kodegraf_dependents` on each changed file to find affected consumers
3. Call `kodegraf_check` on each changed file to validate correctness
4. Read only the specific files identified by the graph — not entire directories
5. Summarize: risk level, affected files, test coverage gaps, suggestions

## What to Check

- Import correctness: do all imported symbols actually exist?
- Signature matches: do function calls match their definitions?
- Enum values: are all enum/union values valid?
- Blast radius: what else breaks if this change is wrong?
"#
    .to_string()
}

fn generate_skill_debug() -> String {
    r#"---
name: debug-issue
description: Trace call chains and dependencies to debug issues via the knowledge graph
---

# Debug Issue

Use Kodegraf to trace the bug through the dependency graph — don't grep randomly.

## Steps

1. Call `kodegraf_find` to locate the relevant function or component
2. Call `kodegraf_deps` to trace what it depends on (root cause may be upstream)
3. Call `kodegraf_dependents` to find callers (bug may propagate downstream)
4. Read only the specific files identified — the graph tells you where to look
5. Call `kodegraf_check` on any file you suspect contains the bug

## Efficiency

- The graph knows every call chain — use `kodegraf_impact` to see the full picture
- Don't read files hoping to find the bug; let the graph guide you
"#
    .to_string()
}

fn generate_skill_refactor() -> String {
    r#"---
name: refactor-safely
description: Rename, move, and clean up code with full impact awareness
---

# Refactor Safely

Use Kodegraf to understand the full impact of your refactoring before making changes.

## Steps

1. Call `kodegraf_dependents` on the target to find everything that references it
2. Call `kodegraf_impact` to see transitive effects (N levels deep)
3. Make the change
4. Call `kodegraf_check` on every modified file to validate the refactoring
5. Call `kodegraf_dependents` again to verify no broken references remain

## Safety Rules

- Never rename without checking dependents first
- After moving a file, verify all import paths resolve correctly via `kodegraf_check`
- Use `kodegraf_find` to verify the old name is gone and the new name exists
"#
    .to_string()
}

/// Keep backward compat alias
pub fn generate_claude_md_instructions() -> String {
    generate_instruction_block()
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
            let home =
                dirs_home().ok_or_else(|| anyhow::anyhow!("Cannot determine home directory"))?;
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
        assert!(entry.get("args").is_some());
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

        let content: Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert!(content["mcpServers"]["kodegraf"].is_object());
        assert!(content["mcpServers"]["kodegraf"]["command"].is_string());
    }

    #[test]
    fn write_config_preserves_existing_servers() {
        let dir = TempDir::new().unwrap();
        let mcp_path = dir.path().join(".mcp.json");

        // Write existing config with another server
        std::fs::write(
            &mcp_path,
            r#"{"mcpServers": {"other-tool": {"command": "other", "type": "stdio"}}}"#,
        )
        .unwrap();

        let platform = Platform {
            name: "claude-code",
            display_name: "Claude Code",
            config_path: PlatformConfigPath::ProjectRoot(".mcp.json"),
            config_format: ConfigFormat::McpServersObject,
        };

        write_platform_config(&platform, dir.path()).unwrap();

        let content: Value =
            serde_json::from_str(&std::fs::read_to_string(&mcp_path).unwrap()).unwrap();
        // Both servers should be present
        assert!(content["mcpServers"]["other-tool"].is_object());
        assert!(content["mcpServers"]["kodegraf"].is_object());
    }

    #[test]
    fn instruction_block_has_markers() {
        let block = generate_instruction_block();
        assert!(block.starts_with(MARKER_START));
        assert!(block.ends_with(MARKER_END));
        assert!(block.contains("kodegraf_find"));
        assert!(block.contains("kodegraf_check"));
    }

    #[test]
    fn inject_creates_new_file() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("CLAUDE.md");
        let block = generate_instruction_block();

        inject_guarded_block(&path, &block).unwrap();

        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.contains(MARKER_START));
        assert!(content.contains(MARKER_END));
        assert!(content.contains("kodegraf_find"));
    }

    #[test]
    fn inject_prepends_to_existing_file() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("CLAUDE.md");
        std::fs::write(&path, "# My Project\n\nExisting instructions here.\n").unwrap();

        let block = generate_instruction_block();
        inject_guarded_block(&path, &block).unwrap();

        let content = std::fs::read_to_string(&path).unwrap();
        // Block is PREPENDED — appears before existing content
        assert!(content.starts_with(MARKER_START));
        assert!(content.contains("# My Project"));
        assert!(content.contains("kodegraf_find"));
    }

    #[test]
    fn inject_replaces_and_moves_to_top() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("CLAUDE.md");

        // Write file with an existing marker block at the BOTTOM
        let old_content = format!(
            "# Header\n\n# Footer\n\n{}\nOLD CONTENT\n{}\n",
            MARKER_START, MARKER_END
        );
        std::fs::write(&path, &old_content).unwrap();

        let block = generate_instruction_block();
        inject_guarded_block(&path, &block).unwrap();

        let content = std::fs::read_to_string(&path).unwrap();
        // Block moved to TOP
        assert!(content.starts_with(MARKER_START));
        assert!(content.contains("# Header"));
        assert!(content.contains("# Footer"));
        assert!(content.contains("kodegraf_find"));
        assert!(!content.contains("OLD CONTENT"));
        assert_eq!(content.matches(MARKER_START).count(), 1);
        assert_eq!(content.matches(MARKER_END).count(), 1);
    }

    #[test]
    fn inject_is_idempotent() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("AGENTS.md");

        let block = generate_instruction_block();
        inject_guarded_block(&path, &block).unwrap();
        let first = std::fs::read_to_string(&path).unwrap();

        inject_guarded_block(&path, &block).unwrap();
        let second = std::fs::read_to_string(&path).unwrap();

        assert_eq!(first, second);
    }

    #[test]
    fn inject_all_instruction_files_creates_four_files() {
        let dir = TempDir::new().unwrap();
        let written = inject_all_instruction_files(dir.path()).unwrap();
        assert_eq!(written.len(), 4);
        assert!(dir.path().join("CLAUDE.md").exists());
        assert!(dir.path().join("AGENTS.md").exists());
        assert!(dir.path().join(".cursorrules").exists());
        assert!(dir.path().join(".windsurfrules").exists());
    }

    #[test]
    fn write_hooks_creates_settings_json() {
        let dir = TempDir::new().unwrap();
        let path = write_hooks_config(dir.path()).unwrap();
        assert!(path.exists());

        let content: Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let hooks = &content["hooks"];
        assert!(hooks["PostToolUse"].is_array());
        assert!(hooks["SessionStart"].is_array());

        // Claude Code format: { matcher, hooks: [{ type, command }] }
        let post_tool = &hooks["PostToolUse"][0];
        assert_eq!(post_tool["matcher"], "Edit|Write|Bash");
        assert!(post_tool["hooks"].is_array());
        assert_eq!(post_tool["hooks"][0]["type"], "command");
        assert!(post_tool["hooks"][0]["command"]
            .as_str()
            .unwrap()
            .contains("kodegraf"));
    }

    #[test]
    fn write_hooks_preserves_existing_settings() {
        let dir = TempDir::new().unwrap();
        let claude_dir = dir.path().join(".claude");
        std::fs::create_dir_all(&claude_dir).unwrap();
        let settings_path = claude_dir.join("settings.json");

        // Write existing settings with a hook in correct Claude Code format
        std::fs::write(
            &settings_path,
            r#"{"hooks": {"PostToolUse": [{"matcher": "Read", "hooks": [{"type": "command", "command": "echo read"}]}]}}"#,
        ).unwrap();

        write_hooks_config(dir.path()).unwrap();

        let content: Value =
            serde_json::from_str(&std::fs::read_to_string(&settings_path).unwrap()).unwrap();
        let post_tool = content["hooks"]["PostToolUse"].as_array().unwrap();
        // Existing hook + our hook
        assert_eq!(post_tool.len(), 2);
        assert_eq!(post_tool[0]["hooks"][0]["command"], "echo read");
        assert!(post_tool[1]["hooks"][0]["command"]
            .as_str()
            .unwrap()
            .contains("kodegraf"));
    }

    #[test]
    fn write_hooks_is_idempotent() {
        let dir = TempDir::new().unwrap();
        write_hooks_config(dir.path()).unwrap();
        write_hooks_config(dir.path()).unwrap();

        let settings_path = dir.path().join(".claude").join("settings.json");
        let content: Value =
            serde_json::from_str(&std::fs::read_to_string(&settings_path).unwrap()).unwrap();
        let post_tool = content["hooks"]["PostToolUse"].as_array().unwrap();
        // Should have exactly one kodegraf hook, not two
        assert_eq!(post_tool.len(), 1);
    }

    #[test]
    fn write_skill_files_creates_four_skills() {
        let dir = TempDir::new().unwrap();
        let written = write_skill_files(dir.path()).unwrap();
        assert_eq!(written.len(), 4);

        let skills_dir = dir.path().join(".claude").join("skills");
        assert!(skills_dir.join("explore-codebase.md").exists());
        assert!(skills_dir.join("review-changes.md").exists());
        assert!(skills_dir.join("debug-issue.md").exists());
        assert!(skills_dir.join("refactor-safely.md").exists());

        // Verify content has frontmatter
        let content = std::fs::read_to_string(skills_dir.join("explore-codebase.md")).unwrap();
        assert!(content.contains("name: explore-codebase"));
    }
}
