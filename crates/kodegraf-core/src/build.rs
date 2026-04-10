use std::path::Path;

use anyhow::{Context, Result};

use crate::config::Config;
use crate::graph::GraphStore;
use crate::parser::extractor::extract_file;
use crate::parser::languages::{language_for_extension, parse_source};
use crate::resolver::ImportResolver;
use crate::walker::walk_files;

/// Result of a full or incremental build.
#[derive(Debug)]
pub struct BuildResult {
    pub files_parsed: usize,
    pub files_skipped: usize,
    pub nodes_created: usize,
    pub edges_created: usize,
}

/// Run a full build: walk all files, parse, extract, and store in the graph.
pub fn full_build(repo_root: &Path, config: &Config, store: &GraphStore) -> Result<BuildResult> {
    let files = walk_files(repo_root, config)?;

    let mut files_parsed = 0;
    let mut files_skipped = 0;
    let mut nodes_created = 0;
    let mut edges_created = 0;

    // Filesystem-based import resolver — resolves during extraction, not post-build
    let mut resolver = ImportResolver::new(repo_root);

    store.begin_transaction()?;

    for file_path in &files {
        let ext = match file_path.extension().and_then(|e| e.to_str()) {
            Some(e) => e,
            None => {
                files_skipped += 1;
                continue;
            }
        };

        let lang = match language_for_extension(ext) {
            Some(l) => l,
            None => {
                files_skipped += 1;
                continue;
            }
        };

        let source = match std::fs::read(file_path) {
            Ok(s) => s,
            Err(_) => {
                files_skipped += 1;
                continue;
            }
        };

        let tree = match parse_source(lang, &source) {
            Some(t) => t,
            None => {
                files_skipped += 1;
                continue;
            }
        };

        // Compute repo-relative path
        let rel_path = file_path
            .strip_prefix(repo_root)
            .unwrap_or(file_path)
            .to_string_lossy()
            .to_string();

        // Delete old data for this file
        store.delete_file(&rel_path)?;

        // Extract and store
        let result = extract_file(&rel_path, &tree, &source, lang);

        for node in &result.nodes {
            store.upsert_node(node)?;
            nodes_created += 1;
        }

        for edge in &result.edges {
            store.insert_edge(edge)?;
            edges_created += 1;
        }

        files_parsed += 1;
    }

    // Post-build: batch resolve import edges using filesystem probing.
    // This is faster than per-edge resolution because the resolver caches results.
    resolve_import_edges_batch(store, &mut resolver)?;

    // Then resolve call edges and remaining imports using the graph
    let _resolved = resolve_edges(store)?;

    // Update metadata
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    store.set_metadata("last_built", &now.to_string())?;
    store.set_metadata("build_type", "full")?;

    // Store git ref if available
    if let Ok(git_ref) = get_git_ref(repo_root) {
        store.set_metadata("git_ref", &git_ref)?;
    }

    store.commit()?;

    Ok(BuildResult {
        files_parsed,
        files_skipped,
        nodes_created,
        edges_created,
    })
}

/// Get changed files since a git ref (default: HEAD~1).
pub fn get_changed_files(repo_root: &Path, base_ref: &str) -> Result<Vec<String>> {
    let output = std::process::Command::new("git")
        .args(["diff", "--name-only", base_ref])
        .current_dir(repo_root)
        .output()
        .context("Failed to run git diff. Is git installed?")?;

    if !output.status.success() {
        // Git command failed — return empty list (graceful degradation)
        eprintln!(
            "Warning: git diff failed ({}). Falling back to full re-parse.",
            String::from_utf8_lossy(&output.stderr).trim()
        );
        return Ok(vec![]);
    }

    let files: Vec<String> = String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter(|l| !l.is_empty())
        .map(String::from)
        .collect();

    Ok(files)
}

/// Run an incremental update: re-parse only changed files and their dependents.
pub fn incremental_update(
    repo_root: &Path,
    config: &Config,
    store: &GraphStore,
    base_ref: &str,
) -> Result<BuildResult> {
    let changed_files = get_changed_files(repo_root, base_ref)?;

    if changed_files.is_empty() {
        // No changes detected — could be git failure or genuinely no changes
        // Fall back to full build if we can't determine changes
        return full_build(repo_root, config, store);
    }

    let mut files_parsed = 0;
    let mut files_skipped = 0;
    let mut nodes_created = 0;
    let mut edges_created = 0;

    store.begin_transaction()?;

    for rel_path in &changed_files {
        let file_path = repo_root.join(rel_path);

        // File might have been deleted
        if !file_path.exists() {
            store.delete_file(rel_path)?;
            files_parsed += 1;
            continue;
        }

        let ext = match file_path.extension().and_then(|e| e.to_str()) {
            Some(e) => e,
            None => {
                files_skipped += 1;
                continue;
            }
        };

        let lang = match language_for_extension(ext) {
            Some(l) => l,
            None => {
                files_skipped += 1;
                continue;
            }
        };

        let source = match std::fs::read(&file_path) {
            Ok(s) => s,
            Err(_) => {
                files_skipped += 1;
                continue;
            }
        };

        // Check file hash — skip if unchanged
        let new_hash = {
            use sha2::{Digest, Sha256};
            let mut hasher = Sha256::new();
            hasher.update(&source);
            format!("{:x}", hasher.finalize())
        };

        if let Ok(Some(existing_node)) = store.get_node(rel_path) {
            if existing_node.file_hash.as_deref() == Some(&new_hash) {
                files_skipped += 1;
                continue;
            }
        }

        let tree = match parse_source(lang, &source) {
            Some(t) => t,
            None => {
                files_skipped += 1;
                continue;
            }
        };

        // Delete old data and re-extract
        store.delete_file(rel_path)?;

        let result = extract_file(rel_path, &tree, &source, lang);

        for node in &result.nodes {
            store.upsert_node(node)?;
            nodes_created += 1;
        }

        for edge in &result.edges {
            store.insert_edge(edge)?;
            edges_created += 1;
        }

        files_parsed += 1;
    }

    // Update metadata
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    store.set_metadata("last_built", &now.to_string())?;
    store.set_metadata("build_type", "incremental")?;

    if let Ok(git_ref) = get_git_ref(repo_root) {
        store.set_metadata("git_ref", &git_ref)?;
    }

    store.commit()?;

    Ok(BuildResult {
        files_parsed,
        files_skipped,
        nodes_created,
        edges_created,
    })
}

/// Batch resolve import edges using the filesystem resolver.
/// Reads all unresolved import edges, resolves them, and updates in-place.
fn resolve_import_edges_batch(store: &GraphStore, resolver: &mut ImportResolver) -> Result<usize> {
    let conn = store.connection();
    let mut resolved_count = 0;

    // Get all import edges with their source file (needed for relative resolution)
    let mut stmt = conn.prepare(
        "SELECT e.id, e.source_qualified, e.target_qualified, n.language \
         FROM edges e \
         LEFT JOIN nodes n ON n.file_path = e.source_qualified AND n.kind = 'file' \
         WHERE e.kind = 'imports_from' AND e.target_qualified NOT LIKE '%/%'"
    )?;

    let edges: Vec<(i64, String, String, Option<String>)> = stmt
        .query_map([], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?;

    // Also get edges that have relative paths (./xxx, ../xxx) — these definitely need resolution
    let mut stmt2 = conn.prepare(
        "SELECT e.id, e.source_qualified, e.target_qualified, n.language \
         FROM edges e \
         LEFT JOIN nodes n ON n.file_path = e.source_qualified AND n.kind = 'file' \
         WHERE e.kind = 'imports_from' AND (e.target_qualified LIKE './%' OR e.target_qualified LIKE '../%')"
    )?;

    let mut all_edges: Vec<(i64, String, String, Option<String>)> = stmt2
        .query_map([], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?;

    all_edges.extend(edges);

    for (id, source, target, lang) in &all_edges {
        let language = lang.as_deref().unwrap_or("javascript");
        if let Some(resolved) = resolver.resolve(target, source, language) {
            conn.execute(
                "UPDATE edges SET target_qualified = ?1 WHERE id = ?2",
                rusqlite::params![resolved, id],
            )?;
            resolved_count += 1;
        }
    }

    Ok(resolved_count)
}

/// Post-build step: resolve unresolved import and call edge targets to actual file paths
/// and qualified names in the graph. This is critical for deps/dependents/impact to work.
fn resolve_edges(store: &GraphStore) -> Result<usize> {
    let conn = store.connection();

    // Build a lookup of all known file paths (without extensions for flexible matching)
    let mut file_paths: Vec<String> = Vec::new();
    {
        let mut stmt = conn.prepare("SELECT file_path FROM nodes WHERE kind = 'file'")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        for row in rows {
            file_paths.push(row?);
        }
    }

    // Build a map: stem (without extension) → full file path
    // Also map: bare name → full path for direct lookups
    let mut stem_to_path: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    for fp in &file_paths {
        // Strip extension: "apps/percy/src/App.jsx" → "apps/percy/src/App"
        let stem = strip_extensions(fp);
        stem_to_path.insert(stem.clone(), fp.clone());

        // Also map the basename without extension: "App" → full path (last one wins for conflicts)
        if let Some(basename) = stem.rsplit('/').next() {
            stem_to_path.entry(basename.to_string()).or_insert_with(|| fp.clone());
        }
    }

    // Build a map: function name → qualified_name for call resolution
    let mut fn_name_to_qn: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    {
        let mut stmt = conn.prepare("SELECT name, qualified_name FROM nodes WHERE kind IN ('function', 'class')")?;
        let rows = stmt.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        for row in rows {
            let (name, qn) = row?;
            fn_name_to_qn.entry(name).or_insert(qn);
        }
    }

    // Resolve import edges: target_qualified from raw import string → actual file path
    let mut resolved_count = 0;
    {
        let mut stmt = conn.prepare(
            "SELECT id, source_qualified, target_qualified, file_path FROM edges WHERE kind = 'imports_from'"
        )?;
        let edges: Vec<(i64, String, String, Option<String>)> = stmt
            .query_map([], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        for (id, source, target, _edge_file) in &edges {
            if let Some(resolved) = resolve_import_path(source, target, &stem_to_path) {
                conn.execute(
                    "UPDATE edges SET target_qualified = ?1 WHERE id = ?2",
                    rusqlite::params![resolved, id],
                )?;
                resolved_count += 1;
            }
        }
    }

    // Resolve call edges: target_qualified from bare function name → qualified_name
    {
        let mut stmt = conn.prepare(
            "SELECT id, target_qualified FROM edges WHERE kind = 'calls'"
        )?;
        let edges: Vec<(i64, String)> = stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        for (id, target) in &edges {
            // Skip already qualified targets (contain "::")
            if target.contains("::") {
                continue;
            }

            // Try to resolve bare name or dotted name to a qualified name
            let bare_name = target.split('.').next().unwrap_or(target);
            if let Some(qn) = fn_name_to_qn.get(bare_name) {
                conn.execute(
                    "UPDATE edges SET target_qualified = ?1 WHERE id = ?2",
                    rusqlite::params![qn, id],
                )?;
                resolved_count += 1;
            }
        }
    }

    Ok(resolved_count)
}

/// Resolve a raw import string to an actual file path in the graph.
fn resolve_import_path(
    source_file: &str,
    import_path: &str,
    stem_to_path: &std::collections::HashMap<String, String>,
) -> Option<String> {
    // Skip external/node_modules imports
    if !import_path.starts_with('.') && !import_path.starts_with('/') {
        // Scoped packages (@scope/pkg) are always external
        if import_path.starts_with('@') {
            return None;
        }

        // Bare names without / are likely npm packages (react, lodash, etc.)
        // Only try to resolve if it contains a / (project-relative path like "common/hooks/useX")
        if !import_path.contains('/') {
            return None;
        }

        // Project-relative path: try relative to the source file's app root FIRST
        // This avoids resolving to mock files in other apps
        if let Some(src_idx) = source_file.find("/src/") {
            let app_src = &source_file[..src_idx + 5];
            let candidate = format!("{}{}", app_src, import_path);
            if let Some(resolved) = stem_to_path.get(&candidate) {
                return Some(resolved.clone());
            }
            // Also try index file
            let index_candidate = format!("{}{}/index", app_src, import_path);
            if let Some(resolved) = stem_to_path.get(&index_candidate) {
                return Some(resolved.clone());
            }
        }

        // Try exact match as a full path stem
        if let Some(resolved) = stem_to_path.get(import_path) {
            // Only accept if it's not a mock/test file (avoid resolving to test mocks)
            if !resolved.contains("/mock") && !resolved.contains("/test-kit/") && !resolved.contains("__mocks__") {
                return Some(resolved.clone());
            }
        }

        return None;
    }

    // Relative import: resolve relative to the source file's directory
    let source_dir = if let Some(idx) = source_file.rfind('/') {
        &source_file[..idx]
    } else {
        "."
    };

    // Normalize the relative path
    let resolved = normalize_path(source_dir, import_path);

    // Try exact match, then with common extensions
    if let Some(path) = stem_to_path.get(&resolved) {
        return Some(path.clone());
    }

    // Try as an index file: "./components" → "apps/percy/src/components/index"
    let index_candidate = format!("{}/index", resolved);
    if let Some(path) = stem_to_path.get(&index_candidate) {
        return Some(path.clone());
    }

    None
}

/// Normalize a relative path: resolve ".." and "." segments.
fn normalize_path(base_dir: &str, relative: &str) -> String {
    let mut parts: Vec<&str> = base_dir.split('/').collect();

    for segment in relative.split('/') {
        match segment {
            "." | "" => {}
            ".." => { parts.pop(); }
            other => parts.push(other),
        }
    }

    parts.join("/")
}

/// Strip file extensions (handles .ts, .tsx, .js, .jsx, .py, .rb, etc.)
fn strip_extensions(path: &str) -> String {
    let extensions = [".tsx", ".jsx", ".ts", ".js", ".mjs", ".cjs", ".py", ".rb", ".go", ".rs", ".java", ".scala", ".cs", ".cpp", ".c", ".h"];
    for ext in &extensions {
        if path.ends_with(ext) {
            return path[..path.len() - ext.len()].to_string();
        }
    }
    path.to_string()
}

/// Get the current git branch and short SHA.
fn get_git_ref(repo_root: &Path) -> Result<String> {
    let branch = std::process::Command::new("git")
        .args(["branch", "--show-current"])
        .current_dir(repo_root)
        .output()?;

    let sha = std::process::Command::new("git")
        .args(["rev-parse", "--short", "HEAD"])
        .current_dir(repo_root)
        .output()?;

    let branch_str = String::from_utf8_lossy(&branch.stdout).trim().to_string();
    let sha_str = String::from_utf8_lossy(&sha.stdout).trim().to_string();

    Ok(format!("{}@{}", branch_str, sha_str))
}
