use anyhow::Result;
use serde_json::Value;

use kodegraf_core::build;
use kodegraf_core::models::{EdgeKind, NodeKind};
use kodegraf_core::signals::analyzer::detect_patterns;
use kodegraf_core::signals::store::SignalStore;

use crate::ServerState;

/// Dispatch a tool call to the appropriate handler.
pub fn dispatch_tool(tool_name: &str, arguments: &Value, state: &ServerState) -> Result<String> {
    match tool_name {
        "kodegraf_build" => handle_build(arguments, state),
        "kodegraf_find" => handle_find(arguments, state),
        "kodegraf_deps" => handle_deps(arguments, state),
        "kodegraf_dependents" => handle_dependents(arguments, state),
        "kodegraf_impact" => handle_impact(arguments, state),
        "kodegraf_check" => handle_check(arguments, state),
        "kodegraf_exports" => handle_exports(arguments, state),
        "kodegraf_enum_values" => handle_enum_values(arguments, state),
        "kodegraf_search" => handle_search(arguments, state),
        "kodegraf_insights" => handle_insights(arguments, state),
        _ => anyhow::bail!("Unknown tool: {}", tool_name),
    }
}

fn handle_build(arguments: &Value, state: &ServerState) -> Result<String> {
    let mode = arguments
        .get("mode")
        .and_then(|m| m.as_str())
        .unwrap_or("incremental");

    let store = state.store.lock().map_err(|e| anyhow::anyhow!("Lock error: {}", e))?;

    let result = match mode {
        "full" => build::full_build(&state.repo_root, &state.config, &store)?,
        _ => build::incremental_update(&state.repo_root, &state.config, &store, "HEAD~1")?,
    };

    Ok(format!(
        "Build complete. {} files parsed, {} skipped. {} nodes, {} edges.",
        result.files_parsed, result.files_skipped, result.nodes_created, result.edges_created
    ))
}

fn handle_find(arguments: &Value, state: &ServerState) -> Result<String> {
    let query = arguments
        .get("query")
        .and_then(|q| q.as_str())
        .ok_or_else(|| anyhow::anyhow!("Missing required parameter: query"))?;

    let limit = arguments
        .get("limit")
        .and_then(|l| l.as_u64())
        .unwrap_or(10) as usize;

    let store = state.store.lock().map_err(|e| anyhow::anyhow!("Lock error: {}", e))?;
    let results = store.search_nodes(query, limit)?;

    if results.is_empty() {
        return Ok(format!("No symbols found matching '{}'.", query));
    }

    let mut output = format!("Found {} symbol(s) matching '{}':\n", results.len(), query);
    for node in &results {
        output.push_str(&format!(
            "  {} {} ({})",
            node.kind.as_str(), node.qualified_name, node.language.as_deref().unwrap_or("?")
        ));
        if let Some(sig) = &node.signature {
            output.push_str(&format!(" — {}", sig));
        }
        if let (Some(start), Some(end)) = (node.line_start, node.line_end) {
            output.push_str(&format!(" [{}:{}-{}]", node.file_path, start, end));
        }
        output.push('\n');
    }

    Ok(output)
}

fn handle_deps(arguments: &Value, state: &ServerState) -> Result<String> {
    let target_raw = arguments
        .get("target")
        .and_then(|t| t.as_str())
        .ok_or_else(|| anyhow::anyhow!("Missing required parameter: target"))?;

    let store = state.store.lock().map_err(|e| anyhow::anyhow!("Lock error: {}", e))?;

    // Resolve bare filenames to full paths (e.g., "authSlice.js" → "apps/percy/src/.../authSlice.js")
    let target = resolve_target(target_raw, &store);
    let edges = store.get_edges_for(&target)?;

    let imports: Vec<_> = edges
        .iter()
        .filter(|e| e.kind == EdgeKind::ImportsFrom && e.source_qualified == target)
        .collect();

    if imports.is_empty() {
        return Ok(format!("{} has no tracked dependencies.", target_raw));
    }

    let mut output = format!("Dependencies of {} ({}):\n", target_raw, imports.len());
    for edge in &imports {
        output.push_str(&format!("  -> {}\n", edge.target_qualified));
    }

    Ok(output)
}

fn handle_dependents(arguments: &Value, state: &ServerState) -> Result<String> {
    let target_raw = arguments
        .get("target")
        .and_then(|t| t.as_str())
        .ok_or_else(|| anyhow::anyhow!("Missing required parameter: target"))?;

    let store = state.store.lock().map_err(|e| anyhow::anyhow!("Lock error: {}", e))?;

    // Resolve bare filenames to full paths
    let target = resolve_target(target_raw, &store);
    let edges = store.get_edges_for(&target)?;

    let dependents: Vec<_> = edges
        .iter()
        .filter(|e| e.kind == EdgeKind::ImportsFrom && e.target_qualified == target)
        .collect();

    if dependents.is_empty() {
        return Ok(format!("Nothing depends on {} (resolved to: {}).", target_raw, target));
    }

    let mut output = format!("Dependents of {} ({} files):\n", target_raw, dependents.len());
    for edge in &dependents {
        output.push_str(&format!("  <- {}\n", edge.source_qualified));
    }

    Ok(output)
}

fn handle_impact(arguments: &Value, state: &ServerState) -> Result<String> {
    let files: Vec<String> = arguments
        .get("files")
        .and_then(|f| f.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();

    let max_depth = arguments.get("max_depth").and_then(|d| d.as_u64()).unwrap_or(2) as usize;
    let max_nodes = arguments.get("max_nodes").and_then(|n| n.as_u64()).unwrap_or(500) as usize;

    if files.is_empty() {
        return Ok("No files specified for impact analysis.".to_string());
    }

    let store = state.store.lock().map_err(|e| anyhow::anyhow!("Lock error: {}", e))?;
    let result = store.get_impact_radius(&files, max_depth, max_nodes)?;

    let mut output = format!(
        "Blast radius: {} changed nodes, {} impacted nodes, {} impacted files",
        result.changed_nodes.len(),
        result.total_impacted,
        result.impacted_files.len()
    );

    if result.truncated {
        output.push_str(&format!(" (truncated at {} nodes)", max_nodes));
    }
    output.push('\n');

    if !result.impacted_files.is_empty() {
        output.push_str("Impacted files:\n");
        for f in &result.impacted_files {
            output.push_str(&format!("  {}\n", f));
        }
    }

    Ok(output)
}

fn handle_check(arguments: &Value, state: &ServerState) -> Result<String> {
    let file = arguments
        .get("file")
        .and_then(|f| f.as_str())
        .ok_or_else(|| anyhow::anyhow!("Missing required parameter: file"))?;

    let source = if let Some(src) = arguments.get("source").and_then(|s| s.as_str()) {
        src.to_string()
    } else {
        let full_path = state.repo_root.join(file);
        std::fs::read_to_string(&full_path)
            .map_err(|e| anyhow::anyhow!("Failed to read {}: {}", file, e))?
    };

    let store = state.store.lock().map_err(|e| anyhow::anyhow!("Lock error: {}", e))?;
    let results = kodegraf_checks::run_all_checks(file, &source, &store, &state.config.checks.severities);

    if results.is_empty() {
        return Ok("All checks passed.".to_string());
    }

    Ok(kodegraf_checks::format_results(&results))
}

fn handle_exports(arguments: &Value, state: &ServerState) -> Result<String> {
    let file = arguments
        .get("file")
        .and_then(|f| f.as_str())
        .ok_or_else(|| anyhow::anyhow!("Missing required parameter: file"))?;

    let store = state.store.lock().map_err(|e| anyhow::anyhow!("Lock error: {}", e))?;

    // Get all top-level symbols in this file
    let mut stmt = store.connection().prepare(
        "SELECT name, kind, signature FROM nodes \
         WHERE file_path = ?1 AND parent_name IS NULL AND kind != 'file' \
         ORDER BY line_start",
    )?;

    let exports: Vec<(String, String, Option<String>)> = stmt
        .query_map(rusqlite::params![file], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?;

    if exports.is_empty() {
        return Ok(format!("No exports found in {}.", file));
    }

    let mut output = format!("Exports of {} ({}):\n", file, exports.len());
    for (name, kind, sig) in &exports {
        output.push_str(&format!("  {} {}", kind, name));
        if let Some(s) = sig {
            output.push_str(&format!(" — {}", s));
        }
        output.push('\n');
    }

    Ok(output)
}

fn handle_enum_values(arguments: &Value, state: &ServerState) -> Result<String> {
    let enum_name = arguments
        .get("enum_name")
        .and_then(|e| e.as_str())
        .ok_or_else(|| anyhow::anyhow!("Missing required parameter: enum_name"))?;

    let store = state.store.lock().map_err(|e| anyhow::anyhow!("Lock error: {}", e))?;

    // Find the enum node
    let search = store.search_nodes(enum_name, 5)?;
    let enum_node = search.iter().find(|n| n.name == enum_name && n.kind == NodeKind::Enum);

    match enum_node {
        Some(node) => {
            // Get members
            let mut stmt = store.connection().prepare(
                "SELECT name FROM nodes WHERE qualified_name LIKE ?1 || '.%'",
            )?;
            let members: Vec<String> = stmt
                .query_map(rusqlite::params![node.qualified_name], |row| row.get(0))?
                .collect::<std::result::Result<Vec<_>, _>>()?;

            if members.is_empty() {
                Ok(format!("Enum '{}' found at {} but no members extracted.", enum_name, node.file_path))
            } else {
                Ok(format!(
                    "Enum '{}' ({}):\n  Values: {}\n  File: {}",
                    enum_name,
                    members.len(),
                    members.join(", "),
                    node.file_path,
                ))
            }
        }
        None => Ok(format!("Enum '{}' not found in the graph.", enum_name)),
    }
}

fn handle_search(arguments: &Value, state: &ServerState) -> Result<String> {
    let query = arguments
        .get("query")
        .and_then(|q| q.as_str())
        .ok_or_else(|| anyhow::anyhow!("Missing required parameter: query"))?;

    let limit = arguments.get("limit").and_then(|l| l.as_u64()).unwrap_or(20) as usize;

    let store = state.store.lock().map_err(|e| anyhow::anyhow!("Lock error: {}", e))?;
    let results = store.search_nodes(query, limit)?;

    if results.is_empty() {
        return Ok(format!("No results for '{}'.", query));
    }

    let mut output = format!("{} results for '{}':\n", results.len(), query);
    for node in &results {
        output.push_str(&format!(
            "  {} {} ({}:{}-{})\n",
            node.kind.as_str(),
            node.qualified_name,
            node.file_path,
            node.line_start.unwrap_or(0),
            node.line_end.unwrap_or(0),
        ));
    }

    Ok(output)
}

fn handle_insights(_arguments: &Value, state: &ServerState) -> Result<String> {
    let store = state.store.lock().map_err(|e| anyhow::anyhow!("Lock error: {}", e))?;
    let signal_store = SignalStore::new(store.connection());

    let (total, sessions, errors, warnings) = signal_store.get_total_counts()?;

    if total == 0 {
        return Ok("No signals collected yet. Use DiffGuard hooks to start collecting data.".to_string());
    }

    let self_correction_rate = signal_store.get_self_correction_rate()?;
    let breakdown = signal_store.get_check_type_breakdown()?;
    let patterns = detect_patterns(store.connection(), 3)?;

    let mut output = format!(
        "Sessions: {} | Signals: {} | Errors: {} | Warnings: {} | Self-correction: {:.0}%\n",
        sessions, total, errors, warnings, self_correction_rate * 100.0,
    );

    if !breakdown.is_empty() {
        output.push_str("Top failure types: ");
        let top: Vec<String> = breakdown
            .iter()
            .take(5)
            .map(|ct| format!("{}({})", ct.check_type, ct.count))
            .collect();
        output.push_str(&top.join(", "));
        output.push('\n');
    }

    if !patterns.is_empty() {
        output.push_str(&format!("Recurring patterns: {}\n", patterns.len()));
    }

    Ok(output)
}

/// Resolve a bare filename or partial path to a full repo-relative file path.
/// e.g., "usePermissions.js" → "apps/percy/src/common/hooks/usePermissions.js"
/// If already a full path (contains /), return as-is.
fn resolve_target(target: &str, store: &kodegraf_core::graph::GraphStore) -> String {
    // If it already looks like a path, use it directly
    if target.contains('/') {
        return target.to_string();
    }

    // Search the graph for a file node matching this filename
    let results = store.search_nodes(target, 5).unwrap_or_default();

    // Prefer exact file name match
    for node in &results {
        if node.kind == kodegraf_core::models::NodeKind::File {
            let file_name = node.file_path.rsplit('/').next().unwrap_or(&node.file_path);
            if file_name == target {
                return node.file_path.clone();
            }
        }
    }

    // Fallback: any file whose path ends with the target
    for node in &results {
        if node.kind == kodegraf_core::models::NodeKind::File && node.file_path.ends_with(target) {
            return node.file_path.clone();
        }
    }

    // No match found — return as-is
    target.to_string()
}
