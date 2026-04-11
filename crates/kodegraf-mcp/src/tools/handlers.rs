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

    let mut output = format!("Dependents of {} ({} files):\n", target_raw, dependents.len());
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
        result.changed_nodes.len(), result.total_impacted, result.impacted_files.len()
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

    let exports: Vec<(String, String, Option<String>)> = match stmt
        .query_map(rusqlite::params![file], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, Option<String>>(2)?))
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
    let enum_node = search.iter().find(|n| n.name == enum_name && n.kind == NodeKind::Enum);

    match enum_node {
        Some(node) => {
            let mut stmt = match store.connection().prepare(
                "SELECT name FROM nodes WHERE qualified_name LIKE ?1 || '.%'",
            ) {
                Ok(s) => s,
                Err(e) => return format!("Error: {}", e),
            };
            let members: Vec<String> = stmt
                .query_map(rusqlite::params![node.qualified_name], |row| row.get(0))
                .map(|rows| rows.filter_map(|r| r.ok()).collect())
                .unwrap_or_default();

            if members.is_empty() {
                format!("Enum '{}' found at {} but no members extracted.", enum_name, node.file_path)
            } else {
                format!("Enum '{}' ({}):\n  Values: {}\n  File: {}", enum_name, members.len(), members.join(", "), node.file_path)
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
        return "No signals collected yet. Use DiffGuard hooks to start collecting data.".to_string();
    }

    let self_correction_rate = signal_store.get_self_correction_rate().unwrap_or(0.0);
    let breakdown = signal_store.get_check_type_breakdown().unwrap_or_default();
    let patterns = detect_patterns(store.connection(), 3).unwrap_or_default();

    let mut output = format!(
        "Sessions: {} | Signals: {} | Errors: {} | Warnings: {} | Self-correction: {:.0}%\n",
        sessions, total, errors, warnings, self_correction_rate * 100.0,
    );

    if !breakdown.is_empty() {
        output.push_str("Top failure types: ");
        let top: Vec<String> = breakdown.iter().take(5)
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
