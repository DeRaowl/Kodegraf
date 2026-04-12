use kodegraf_core::graph::GraphStore;
use kodegraf_core::models::{EdgeKind, NodeKind};
use kodegraf_core::signals::analyzer::detect_patterns;
use kodegraf_core::signals::store::SignalStore;

pub fn handle_deps_inner(target_raw: &str, store: &GraphStore) -> String {
    let target = resolve_target(target_raw, store);
    let edges = match store.get_edges_for(&target) {
        Ok(e) => e,
        Err(e) => return format!("Error: {}", e),
    };

    let imports: Vec<_> = edges
        .iter()
        .filter(|e| e.kind == EdgeKind::ImportsFrom && e.source_qualified == target)
        .collect();

    if imports.is_empty() {
        return format!("{} has no tracked dependencies.", target_raw);
    }

    let mut output = format!("Dependencies of {} ({}):\n", target_raw, imports.len());
    for edge in &imports {
        output.push_str(&format!("  -> {}\n", edge.target_qualified));
    }
    output
}

pub fn handle_dependents_inner(target_raw: &str, store: &GraphStore) -> String {
    let target = resolve_target(target_raw, store);
    let edges = match store.get_edges_for(&target) {
        Ok(e) => e,
        Err(e) => return format!("Error: {}", e),
    };

    let dependents: Vec<_> = edges
        .iter()
        .filter(|e| e.kind == EdgeKind::ImportsFrom && e.target_qualified == target)
        .collect();

    if dependents.is_empty() {
        return format!("Nothing depends on {}.", target_raw);
    }

    let mut output = format!(
        "Dependents of {} ({} files):\n",
        target_raw,
        dependents.len()
    );
    for edge in &dependents {
        output.push_str(&format!("  <- {}\n", edge.source_qualified));
    }
    output
}

pub fn handle_impact_inner(files: &[String], max_depth: usize, store: &GraphStore) -> String {
    if files.is_empty() {
        return "No files specified for impact analysis.".to_string();
    }

    let result = match store.get_impact_radius(files, max_depth, 500) {
        Ok(r) => r,
        Err(e) => return format!("Error: {}", e),
    };

    let mut output = format!(
        "Blast radius: {} changed nodes, {} impacted nodes, {} impacted files\n",
        result.changed_nodes.len(),
        result.total_impacted,
        result.impacted_files.len()
    );

    if !result.impacted_files.is_empty() {
        output.push_str("Impacted files:\n");
        for f in &result.impacted_files {
            output.push_str(&format!("  {}\n", f));
        }
    }
    output
}

pub fn handle_exports_inner(file: &str, store: &GraphStore) -> String {
    let mut stmt = match store.connection().prepare(
        "SELECT name, kind, signature FROM nodes \
         WHERE file_path = ?1 AND parent_name IS NULL AND kind != 'file' \
         ORDER BY line_start",
    ) {
        Ok(s) => s,
        Err(e) => return format!("Error: {}", e),
    };

    let exports: Vec<(String, String, Option<String>)> =
        match stmt.query_map(rusqlite::params![file], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        }) {
            Ok(rows) => rows.filter_map(|r| r.ok()).collect(),
            Err(e) => return format!("Error: {}", e),
        };

    if exports.is_empty() {
        return format!("No exports found in {}.", file);
    }

    let mut output = format!("Exports of {} ({}):\n", file, exports.len());
    for (name, kind, sig) in &exports {
        output.push_str(&format!("  {} {}", kind, name));
        if let Some(s) = sig {
            output.push_str(&format!(" — {}", s));
        }
        output.push('\n');
    }
    output
}

pub fn handle_enum_values_inner(enum_name: &str, store: &GraphStore) -> String {
    let search = store.search_nodes(enum_name, 5).unwrap_or_default();
    let enum_node = search
        .iter()
        .find(|n| n.name == enum_name && n.kind == NodeKind::Enum);

    match enum_node {
        Some(node) => {
            let mut stmt = match store
                .connection()
                .prepare("SELECT name FROM nodes WHERE qualified_name LIKE ?1 || '.%'")
            {
                Ok(s) => s,
                Err(e) => return format!("Error: {}", e),
            };
            let members: Vec<String> = stmt
                .query_map(rusqlite::params![node.qualified_name], |row| row.get(0))
                .map(|rows| rows.filter_map(|r| r.ok()).collect())
                .unwrap_or_default();

            if members.is_empty() {
                format!(
                    "Enum '{}' found at {} but no members extracted.",
                    enum_name, node.file_path
                )
            } else {
                format!(
                    "Enum '{}' ({}):\n  Values: {}\n  File: {}",
                    enum_name,
                    members.len(),
                    members.join(", "),
                    node.file_path
                )
            }
        }
        None => format!("Enum '{}' not found in the graph.", enum_name),
    }
}

pub fn handle_insights_inner(store: &GraphStore) -> String {
    let signal_store = SignalStore::new(store.connection());
    let (total, sessions, errors, warnings) = match signal_store.get_total_counts() {
        Ok(c) => c,
        Err(_) => return "No signals collected yet.".to_string(),
    };

    if total == 0 {
        return "No signals collected yet. Use DiffGuard hooks to start collecting data."
            .to_string();
    }

    let self_correction_rate = signal_store.get_self_correction_rate().unwrap_or(0.0);
    let breakdown = signal_store.get_check_type_breakdown().unwrap_or_default();
    let patterns = detect_patterns(store.connection(), 3).unwrap_or_default();

    let mut output = format!(
        "Sessions: {} | Signals: {} | Errors: {} | Warnings: {} | Self-correction: {:.0}%\n",
        sessions,
        total,
        errors,
        warnings,
        self_correction_rate * 100.0,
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

    output
}

/// Ultra-compact context (~100 tokens). Entry point for all tasks.
/// Uses fast approximate counts instead of COUNT(*) which scans entire table.
pub fn handle_minimal_context(
    store: &GraphStore,
    _repo_root: &std::path::Path,
    task: Option<&str>,
) -> String {
    let conn = store.connection();

    // Fast count via sqlite_stat1 or MAX(rowid) — avoids full table scan
    let node_count: i64 = conn
        .query_row("SELECT MAX(id) FROM nodes", [], |r| r.get(0))
        .unwrap_or(0);
    let edge_count: i64 = conn
        .query_row("SELECT MAX(id) FROM edges", [], |r| r.get(0))
        .unwrap_or(0);

    let mut out = format!("Graph: ~{} nodes, ~{} edges\n", node_count, edge_count);

    // Suggest next tools based on task
    let suggestions = match task.unwrap_or("") {
        t if t.contains("review") || t.contains("PR") || t.contains("diff") => {
            "Next: kodegraf_changes → kodegraf_impact → kodegraf_check"
        }
        t if t.contains("debug") || t.contains("bug") || t.contains("fix") => {
            "Next: kodegraf_find → kodegraf_query(callers_of) → kodegraf_deps"
        }
        t if t.contains("refactor") || t.contains("rename") => {
            "Next: kodegraf_query(callers_of) → kodegraf_impact → kodegraf_dead_code"
        }
        t if t.contains("architecture") || t.contains("understand") => {
            "Next: kodegraf_search → kodegraf_deps → kodegraf_large"
        }
        _ => "Next: kodegraf_find or kodegraf_search",
    };
    out.push_str(suggestions);
    out
}

/// Query code relationships with predefined patterns.
pub fn handle_query_graph(pattern: &str, target: &str, store: &GraphStore) -> String {
    let target_resolved = resolve_target(target, store);
    let edges = match store.get_edges_for(&target_resolved) {
        Ok(e) => e,
        Err(e) => return format!("Error: {}", e),
    };

    match pattern {
        "callers_of" => {
            // Who calls this function?
            let callers: Vec<_> = edges.iter()
                .filter(|e| e.kind == EdgeKind::Calls && e.target_qualified == target_resolved)
                .collect();
            if callers.is_empty() {
                return format!("No callers found for '{}'.", target);
            }
            let mut out = format!("Callers of {} ({}):\n", target, callers.len());
            for e in &callers {
                out.push_str(&format!("  {} ({}:{})\n", e.source_qualified, e.file_path.as_deref().unwrap_or("?"), e.line.unwrap_or(0)));
            }
            out
        }
        "callees_of" => {
            // What does this function call?
            let callees: Vec<_> = edges.iter()
                .filter(|e| e.kind == EdgeKind::Calls && e.source_qualified == target_resolved)
                .collect();
            if callees.is_empty() {
                return format!("No callees found for '{}'.", target);
            }
            let mut out = format!("Callees of {} ({}):\n", target, callees.len());
            for e in &callees {
                out.push_str(&format!("  {} (line {})\n", e.target_qualified, e.line.unwrap_or(0)));
            }
            out
        }
        "imports_of" => {
            // What does this file import?
            handle_deps_inner(target, store)
        }
        "importers_of" => {
            // What files import this?
            handle_dependents_inner(target, store)
        }
        "tests_for" => {
            // Find tests for this symbol
            let tests: Vec<_> = edges.iter()
                .filter(|e| e.kind == EdgeKind::TestedBy && e.source_qualified == target_resolved)
                .collect();
            if tests.is_empty() {
                // Also try searching by name
                let test_query = format!("{}.test", target.split("::").last().unwrap_or(target));
                let search = store.search_nodes(&test_query, 5).unwrap_or_default();
                if search.is_empty() {
                    return format!("No tests found for '{}'. Test gap detected.", target);
                }
                let mut out = format!("Possible tests for {} (by name):\n", target);
                for n in &search {
                    out.push_str(&format!("  {} [{}:{}-{}]\n", n.qualified_name, n.file_path, n.line_start.unwrap_or(0), n.line_end.unwrap_or(0)));
                }
                return out;
            }
            let mut out = format!("Tests for {} ({}):\n", target, tests.len());
            for e in &tests {
                out.push_str(&format!("  {}\n", e.target_qualified));
            }
            out
        }
        "file_summary" => {
            // All nodes in a file
            handle_exports_inner(target, store)
        }
        _ => format!("Unknown pattern '{}'. Use: callers_of, callees_of, imports_of, importers_of, tests_for, file_summary", pattern),
    }
}

/// Risk-scored change analysis.
pub fn handle_detect_changes(
    store: &GraphStore,
    repo_root: &std::path::Path,
    base: Option<&str>,
) -> String {
    let base_ref = base.unwrap_or("HEAD~1");
    let changed = match kodegraf_core::build::get_changed_files(repo_root, base_ref) {
        Ok(f) => f,
        Err(e) => return format!("Error getting changes: {}", e),
    };

    if changed.is_empty() {
        return "No changed files detected.".to_string();
    }

    let mut out = format!("Changed files ({}):\n", changed.len());

    // Find affected functions in changed files
    let mut affected_functions = Vec::new();
    let mut test_gaps = Vec::new();

    for file in &changed {
        out.push_str(&format!("  {}\n", file));

        // Get functions in this file
        let conn = store.connection();
        if let Ok(mut stmt) = conn.prepare(
            "SELECT name, qualified_name, is_test, line_start, line_end FROM nodes WHERE file_path = ?1 AND kind IN ('function', 'class')"
        ) {
            let nodes: Vec<(String, String, bool, i64, i64)> = stmt
                .query_map(rusqlite::params![file], |row| {
                    Ok((row.get(0)?, row.get(1)?, row.get::<_, i32>(2)? != 0, row.get(3)?, row.get(4)?))
                })
                .map(|rows| rows.filter_map(|r| r.ok()).collect())
                .unwrap_or_default();

            for (name, qn, is_test, _start, _end) in &nodes {
                if !is_test {
                    affected_functions.push(qn.clone());

                    // Check if this function has tests
                    let has_test = store.get_edges_for(qn)
                        .map(|edges| edges.iter().any(|e| e.kind == EdgeKind::TestedBy))
                        .unwrap_or(false);

                    if !has_test {
                        test_gaps.push(name.clone());
                    }
                }
            }
        }
    }

    // Risk score: higher if many functions affected, test gaps exist
    let risk = if test_gaps.len() > 5 {
        "HIGH"
    } else if test_gaps.len() > 2 {
        "MEDIUM"
    } else {
        "LOW"
    };

    out.push_str(&format!(
        "\nRisk: {} | {} functions affected | {} untested\n",
        risk,
        affected_functions.len(),
        test_gaps.len()
    ));

    if !test_gaps.is_empty() {
        out.push_str("\nTest gaps (changed but untested):\n");
        for name in test_gaps.iter().take(10) {
            out.push_str(&format!("  {}\n", name));
        }
    }

    out
}

/// Find large functions/classes exceeding a line threshold.
pub fn handle_find_large(
    store: &GraphStore,
    min_lines: Option<i64>,
    kind: Option<&str>,
    file_pattern: Option<&str>,
) -> String {
    let threshold = min_lines.unwrap_or(50);
    let conn = store.connection();

    let mut sql = String::from(
        "SELECT name, qualified_name, kind, file_path, line_start, line_end, (line_end - line_start) as size \
         FROM nodes WHERE line_start IS NOT NULL AND line_end IS NOT NULL AND (line_end - line_start) >= ?1"
    );

    if let Some(k) = kind {
        sql.push_str(&format!(" AND kind = '{}'", k.to_lowercase()));
    }
    if let Some(fp) = file_pattern {
        sql.push_str(&format!(" AND file_path LIKE '%{}%'", fp));
    }
    sql.push_str(" ORDER BY size DESC LIMIT 20");

    let mut stmt = match conn.prepare(&sql) {
        Ok(s) => s,
        Err(e) => return format!("Error: {}", e),
    };

    let results: Vec<(String, String, String, String, i64, i64, i64)> = stmt
        .query_map(rusqlite::params![threshold], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
                row.get(5)?,
                row.get(6)?,
            ))
        })
        .map(|rows| rows.filter_map(|r| r.ok()).collect())
        .unwrap_or_default();

    if results.is_empty() {
        return format!("No functions/classes exceeding {} lines.", threshold);
    }

    let mut out = format!("Large code ({} over {} lines):\n", results.len(), threshold);
    for (name, _qn, kind, file, start, end, size) in &results {
        out.push_str(&format!(
            "  {} {} ({} lines) [{}:{}-{}]\n",
            kind, name, size, file, start, end
        ));
    }
    out
}

/// Find dead code — unreferenced functions/classes.
pub fn handle_dead_code(store: &GraphStore, kind_filter: Option<&str>) -> String {
    let conn = store.connection();

    // Find functions/classes with no incoming CALLS, IMPORTS_FROM, or TESTED_BY edges
    let kind_clause = match kind_filter {
        Some("Function") | Some("function") => "AND n.kind = 'function'",
        Some("Class") | Some("class") => "AND n.kind = 'class'",
        _ => "AND n.kind IN ('function', 'class')",
    };

    // Use LEFT JOIN instead of NOT EXISTS — faster on large tables.
    // Also limit scan with ROWID range for performance.
    let sql = format!(
        "SELECT n.name, n.qualified_name, n.kind, n.file_path, n.line_start
         FROM nodes n
         LEFT JOIN edges e ON e.target_qualified = n.qualified_name
         WHERE n.is_test = 0 {kind_clause}
         AND e.id IS NULL
         ORDER BY n.file_path
         LIMIT 30"
    );

    let mut stmt = match conn.prepare(&sql) {
        Ok(s) => s,
        Err(e) => return format!("Error: {}", e),
    };

    let results: Vec<(String, String, String, String, i64)> = stmt
        .query_map([], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
            ))
        })
        .map(|rows| rows.filter_map(|r| r.ok()).collect())
        .unwrap_or_default();

    if results.is_empty() {
        return "No dead code found. All functions/classes are referenced.".to_string();
    }

    let mut out = format!("Potentially dead code ({} unreferenced):\n", results.len());
    for (name, _qn, kind, file, line) in &results {
        out.push_str(&format!("  {} {} [{}:{}]\n", kind, name, file, line));
    }
    out.push_str(
        "\nNote: Entry points (main, handlers, tests) may appear here. Review before removing.",
    );
    out
}

/// List execution flows by criticality.
pub fn handle_list_flows(store: &GraphStore, sort_by: Option<&str>, limit: Option<u32>) -> String {
    // Detect flows on-demand if not already stored
    let conn = store.connection();
    let has_flows: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='flows')",
            [],
            |row| row.get(0),
        )
        .unwrap_or(false);

    let flow_count: i64 = if has_flows {
        conn.query_row("SELECT COUNT(*) FROM flows", [], |row| row.get(0))
            .unwrap_or(0)
    } else {
        0
    };

    if flow_count == 0 {
        return "No flows detected yet. Run `kodegraf build` to detect execution flows.\nFlow detection runs automatically during build.".to_string();
    }

    let max = limit.unwrap_or(20) as i64;
    let order = match sort_by.unwrap_or("criticality") {
        "depth" => "depth DESC",
        "node_count" => "node_count DESC",
        "name" => "name ASC",
        _ => "criticality DESC",
    };

    let sql = format!(
        "SELECT name, entry_file, depth, node_count, file_count, criticality FROM flows ORDER BY {} LIMIT ?1",
        order
    );

    let mut stmt = match conn.prepare(&sql) {
        Ok(s) => s,
        Err(e) => return format!("Error: {}", e),
    };

    let flows: Vec<(String, String, i64, i64, i64, f64)> = stmt
        .query_map(rusqlite::params![max], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
                row.get(5)?,
            ))
        })
        .map(|rows| rows.filter_map(|r| r.ok()).collect())
        .unwrap_or_default();

    if flows.is_empty() {
        return "No execution flows detected.".to_string();
    }

    let mut out = format!("Execution flows ({}):\n", flows.len());
    for (name, file, depth, nodes, files, crit) in &flows {
        let risk = if *crit > 0.6 {
            "HIGH"
        } else if *crit > 0.3 {
            "MED"
        } else {
            "LOW"
        };
        out.push_str(&format!(
            "  [{}] {} — depth:{} nodes:{} files:{} ({})\n",
            risk, name, depth, nodes, files, file
        ));
    }
    out
}

/// Find flows affected by changed files.
pub fn handle_affected_flows(
    store: &GraphStore,
    repo_root: &std::path::Path,
    base: Option<&str>,
) -> String {
    let base_ref = base.unwrap_or("HEAD~1");
    let changed = match kodegraf_core::build::get_changed_files(repo_root, base_ref) {
        Ok(f) => f,
        Err(e) => return format!("Error: {}", e),
    };

    if changed.is_empty() {
        return "No changed files detected.".to_string();
    }

    let affected = match kodegraf_core::flows::find_affected_flows(store, &changed) {
        Ok(f) => f,
        Err(e) => return format!("Error: {}", e),
    };

    if affected.is_empty() {
        return format!(
            "{} files changed but no tracked flows are affected.",
            changed.len()
        );
    }

    let mut out = format!(
        "{} flow(s) affected by {} changed files:\n",
        affected.len(),
        changed.len()
    );
    for f in &affected {
        let risk = if f.criticality > 0.6 {
            "HIGH"
        } else if f.criticality > 0.3 {
            "MED"
        } else {
            "LOW"
        };
        out.push_str(&format!(
            "  [{}] {} — depth:{} nodes:{} ({})\n",
            risk, f.name, f.depth, f.node_count, f.entry_file
        ));
    }
    out
}

fn resolve_target(target: &str, store: &GraphStore) -> String {
    if target.contains('/') {
        return target.to_string();
    }

    let results = store.search_nodes(target, 5).unwrap_or_default();

    for node in &results {
        if node.kind == NodeKind::File {
            let file_name = node.file_path.rsplit('/').next().unwrap_or(&node.file_path);
            if file_name == target {
                return node.file_path.clone();
            }
        }
    }

    for node in &results {
        if node.kind == NodeKind::File && node.file_path.ends_with(target) {
            return node.file_path.clone();
        }
    }

    target.to_string()
}
