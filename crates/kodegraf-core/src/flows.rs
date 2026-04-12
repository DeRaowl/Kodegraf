//! Execution flow detection and criticality scoring.
//!
//! Detects entry points (HTTP handlers, main functions, test functions, CLI commands),
//! traces call chains via BFS, and scores each flow's criticality based on
//! security keywords, test coverage, and caller count.

use std::collections::{HashMap, HashSet, VecDeque};

use anyhow::Result;
use rusqlite::params;

use crate::graph::GraphStore;

/// Security-sensitive keywords that increase criticality score.
const SECURITY_KEYWORDS: &[&str] = &[
    "auth",
    "login",
    "password",
    "token",
    "session",
    "crypt",
    "secret",
    "credential",
    "permission",
    "sql",
    "query",
    "execute",
    "connect",
    "sanitize",
    "validate",
    "encrypt",
    "decrypt",
    "hash",
    "sign",
    "verify",
    "admin",
    "privilege",
];

/// A detected execution flow — a call chain from an entry point.
#[derive(Debug, Clone)]
pub struct Flow {
    pub name: String,
    pub entry_point: String,
    pub entry_file: String,
    pub path: Vec<String>, // qualified names in call order
    pub depth: usize,
    pub node_count: usize,
    pub file_count: usize,
    pub criticality: f64,
}

/// Detect all execution flows in the graph.
pub fn detect_flows(store: &GraphStore, max_depth: usize) -> Result<Vec<Flow>> {
    let conn = store.connection();

    // Step 1: Find entry points
    let entry_points = find_entry_points(conn)?;

    // Step 2: BFS from each entry point via CALLS edges
    let mut flows = Vec::new();

    for (ep_qn, ep_name, ep_file) in &entry_points {
        let path = trace_flow(conn, ep_qn, max_depth)?;

        if path.len() <= 1 {
            continue; // Skip trivial single-node flows
        }

        let files: HashSet<String> = path
            .iter()
            .filter_map(|qn| {
                // Extract file from qualified name (file.ext::symbol)
                qn.split("::").next().map(String::from)
            })
            .collect();

        let criticality = score_criticality(conn, ep_qn, &path)?;

        flows.push(Flow {
            name: ep_name.clone(),
            entry_point: ep_qn.clone(),
            entry_file: ep_file.clone(),
            depth: path.len() - 1,
            node_count: path.len(),
            file_count: files.len(),
            path,
            criticality,
        });
    }

    // Sort by criticality (highest first)
    flows.sort_by(|a, b| {
        b.criticality
            .partial_cmp(&a.criticality)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    Ok(flows)
}

/// Find entry points: functions with no incoming CALLS edges,
/// or functions matching conventional entry point patterns.
fn find_entry_points(conn: &rusqlite::Connection) -> Result<Vec<(String, String, String)>> {
    let mut results = Vec::new();

    // Pattern 1: Functions matching entry point naming conventions
    let mut stmt = conn.prepare(
        "SELECT qualified_name, name, file_path FROM nodes
         WHERE kind = 'function' AND is_test = 0
         AND (
             name IN ('main', '__main__', 'app', 'server', 'handler')
             OR name LIKE 'handle%'
             OR name LIKE 'on%'
             OR name LIKE 'route%'
             OR name LIKE 'api%'
             OR name LIKE 'endpoint%'
             OR name LIKE 'middleware%'
             OR name LIKE 'controller%'
         )
         LIMIT 100",
    )?;

    let pattern_matches: Vec<(String, String, String)> = stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
        .filter_map(|r| r.ok())
        .collect();

    results.extend(pattern_matches);

    // Pattern 2: Functions with no incoming CALLS edges (true roots)
    // Limited to avoid scanning the entire graph
    let mut stmt2 = conn.prepare(
        "SELECT n.qualified_name, n.name, n.file_path
         FROM nodes n
         LEFT JOIN edges e ON e.target_qualified = n.qualified_name AND e.kind = 'calls'
         WHERE n.kind = 'function' AND n.is_test = 0 AND e.id IS NULL
         LIMIT 200",
    )?;

    let root_matches: Vec<(String, String, String)> = stmt2
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
        .filter_map(|r| r.ok())
        .collect();

    // Deduplicate
    let mut seen = HashSet::new();
    for entry in results.iter().chain(root_matches.iter()) {
        if seen.insert(entry.0.clone()) {
            // already in results
        }
    }

    // Rebuild with dedup
    let mut deduped = Vec::new();
    let mut seen2 = HashSet::new();
    for entry in results.into_iter().chain(root_matches.into_iter()) {
        if seen2.insert(entry.0.clone()) {
            deduped.push(entry);
        }
    }

    Ok(deduped)
}

/// BFS from an entry point via CALLS edges.
fn trace_flow(conn: &rusqlite::Connection, start: &str, max_depth: usize) -> Result<Vec<String>> {
    let mut visited = HashSet::new();
    let mut queue = VecDeque::new();
    let mut path = Vec::new();

    visited.insert(start.to_string());
    queue.push_back((start.to_string(), 0));

    // Pre-load outgoing CALLS edges into a map for fast lookup
    let mut callees_cache: HashMap<String, Vec<String>> = HashMap::new();

    while let Some((current, depth)) = queue.pop_front() {
        path.push(current.clone());

        if depth >= max_depth {
            continue;
        }

        // Get callees (lazy load into cache)
        let callees = if let Some(cached) = callees_cache.get(&current) {
            cached.clone()
        } else {
            let mut stmt = conn.prepare_cached(
                "SELECT target_qualified FROM edges WHERE source_qualified = ?1 AND kind = 'calls'",
            )?;
            let targets: Vec<String> = stmt
                .query_map(params![current], |row| row.get(0))?
                .filter_map(|r| r.ok())
                .collect();
            callees_cache.insert(current.clone(), targets.clone());
            targets
        };

        for callee in &callees {
            if !visited.contains(callee) {
                visited.insert(callee.clone());
                queue.push_back((callee.clone(), depth + 1));
            }
        }
    }

    Ok(path)
}

/// Score a flow's criticality (0.0 to 1.0).
fn score_criticality(
    conn: &rusqlite::Connection,
    entry_point: &str,
    path: &[String],
) -> Result<f64> {
    let mut score = 0.0;

    // Factor 1: Security keywords in entry point name (max +0.40)
    let ep_lower = entry_point.to_lowercase();
    if SECURITY_KEYWORDS.iter().any(|kw| ep_lower.contains(kw)) {
        score += 0.40;
    }

    // Factor 2: Test coverage — check if any node in the path has tests (max +0.30)
    let has_test =
        path.iter().any(|qn| {
            conn.prepare_cached(
            "SELECT EXISTS(SELECT 1 FROM edges WHERE source_qualified = ?1 AND kind = 'tested_by')"
        ).ok()
        .and_then(|mut stmt| stmt.query_row(params![qn], |row| row.get::<_, bool>(0)).ok())
        .unwrap_or(false)
        });
    if !has_test {
        score += 0.30; // Untested flows are more critical
    }

    // Factor 3: Caller count of entry point (max +0.10)
    let caller_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM edges WHERE target_qualified = ?1 AND kind = 'calls'",
            params![entry_point],
            |row| row.get(0),
        )
        .unwrap_or(0);
    score += (caller_count as f64 / 20.0).min(0.10);

    // Factor 4: Flow depth (max +0.20)
    score += (path.len() as f64 / 15.0).min(0.20);

    Ok(score.min(1.0))
}

/// Store detected flows in the database.
pub fn store_flows(store: &GraphStore, flows: &[Flow]) -> Result<usize> {
    let conn = store.connection();

    // Create flows table if not exists
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS flows (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            entry_point TEXT NOT NULL,
            entry_file TEXT NOT NULL,
            depth INTEGER NOT NULL,
            node_count INTEGER NOT NULL,
            file_count INTEGER NOT NULL,
            criticality REAL NOT NULL,
            path_json TEXT NOT NULL
        );
        DELETE FROM flows;",
    )?;

    let mut stmt = conn.prepare_cached(
        "INSERT INTO flows (name, entry_point, entry_file, depth, node_count, file_count, criticality, path_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)"
    )?;

    for flow in flows {
        let path_json = serde_json::to_string(&flow.path).unwrap_or_default();
        stmt.execute(params![
            flow.name,
            flow.entry_point,
            flow.entry_file,
            flow.depth as i64,
            flow.node_count as i64,
            flow.file_count as i64,
            flow.criticality,
            path_json,
        ])?;
    }

    Ok(flows.len())
}

/// Find flows affected by changed files.
pub fn find_affected_flows(store: &GraphStore, changed_files: &[String]) -> Result<Vec<Flow>> {
    let conn = store.connection();

    // Check if flows table exists
    let has_flows: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='flows')",
            [],
            |row| row.get(0),
        )
        .unwrap_or(false);

    if !has_flows {
        return Ok(vec![]);
    }

    let mut affected = Vec::new();

    let mut stmt = conn.prepare(
        "SELECT name, entry_point, entry_file, depth, node_count, file_count, criticality, path_json FROM flows"
    )?;

    let all_flows: Vec<(String, String, String, i64, i64, i64, f64, String)> = stmt
        .query_map([], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
                row.get(5)?,
                row.get(6)?,
                row.get(7)?,
            ))
        })?
        .filter_map(|r| r.ok())
        .collect();

    let changed_set: HashSet<&str> = changed_files.iter().map(|s| s.as_str()).collect();

    for (name, entry_point, entry_file, depth, node_count, file_count, criticality, path_json) in
        &all_flows
    {
        let path: Vec<String> = serde_json::from_str(path_json).unwrap_or_default();

        // Check if any node in the flow's path is in a changed file
        let is_affected = path.iter().any(|qn| {
            let file = qn.split("::").next().unwrap_or("");
            changed_set.contains(file)
        });

        if is_affected {
            affected.push(Flow {
                name: name.clone(),
                entry_point: entry_point.clone(),
                entry_file: entry_file.clone(),
                depth: *depth as usize,
                node_count: *node_count as usize,
                file_count: *file_count as usize,
                criticality: *criticality,
                path,
            });
        }
    }

    affected.sort_by(|a, b| {
        b.criticality
            .partial_cmp(&a.criticality)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    Ok(affected)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn security_keywords_detect_auth() {
        let name = "apps/auth/login.js::handleLogin";
        let lower = name.to_lowercase();
        assert!(SECURITY_KEYWORDS.iter().any(|kw| lower.contains(kw)));
    }

    #[test]
    fn security_keywords_miss_normal() {
        let name = "apps/home/index.js::renderPage";
        let lower = name.to_lowercase();
        assert!(!SECURITY_KEYWORDS.iter().any(|kw| lower.contains(kw)));
    }
}
