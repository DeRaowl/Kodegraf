use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

use anyhow::{Context, Result};

use crate::config::Config;
use crate::graph::GraphStore;
use crate::parser::extractor::{extract_file, ExtractionResult};
use crate::parser::languages::{language_for_extension, parse_source, SupportedLanguage};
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

/// Number of parallel parse workers.
/// Set KODEGRAF_WORKERS=N to override. Default: 1 (serial, safest).
/// Parallel mode (>1) can cause C-level aborts in tree-sitter on some files.
fn num_workers() -> usize {
    std::env::var("KODEGRAF_WORKERS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or_else(|| {
            // Default to serial — safest for all repos.
            // Parallel is opt-in via KODEGRAF_WORKERS=8
            1
        })
}

/// Parsed file ready to store in the graph.
struct ParsedFile {
    rel_path: String,
    result: ExtractionResult,
}

/// Parse a single file: read → tree-sitter parse → extract nodes/edges.
/// Returns None if file should be skipped. Catches panics.
/// Max file size to parse. Files larger than this are skipped to avoid
/// tree-sitter C-level crashes (abort/segfault) on minified or generated files.
const MAX_PARSE_SIZE: usize = 1_000_000; // 1MB

fn parse_one_file(
    file_path: &std::path::Path,
    repo_root: &std::path::Path,
    lang: SupportedLanguage,
) -> Option<ParsedFile> {
    let source = std::fs::read(file_path).ok()?;

    // Skip very large files — these are usually minified/generated and
    // can crash tree-sitter's C parser with out-of-bounds or abort.
    if source.len() > MAX_PARSE_SIZE {
        return None;
    }

    let rel_path = file_path
        .strip_prefix(repo_root)
        .unwrap_or(file_path)
        .to_string_lossy()
        .to_string();

    let parse_result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let tree = parse_source(lang, &source)?;
        Some(extract_file(&rel_path, &tree, &source, lang))
    }));

    match parse_result {
        Ok(Some(result)) => Some(ParsedFile { rel_path, result }),
        Ok(None) => None,
        Err(_) => {
            eprintln!("  Warning: skipped {} (parser panic)", rel_path);
            None
        }
    }
}

/// Run a full build with parallel parsing.
///
/// Pipeline:
/// 1. Discover files via `git ls-files` (fast)
/// 2. Parse + extract in parallel threads (N workers, each with own Parser)
/// 3. Store results sequentially (SQLite single-writer)
/// 4. Resolve import edges
pub fn full_build(repo_root: &Path, config: &Config, store: &GraphStore) -> Result<BuildResult> {
    // Suppress panic output from tree-sitter
    let prev_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(|_| {}));

    // Disable FTS5 triggers during bulk build (we rebuild FTS at the end).
    // This avoids double-writes: INSERT into nodes fires trigger that INSERTs into nodes_fts.
    // For 400K nodes, this saves ~30% of write time.
    let _ = store.connection().execute_batch(
        "DROP TRIGGER IF EXISTS nodes_ai;
         DROP TRIGGER IF EXISTS nodes_ad;
         DROP TRIGGER IF EXISTS nodes_au;",
    );

    let walk_start = std::time::Instant::now();
    let files = walk_files(repo_root, config)?;
    let total_files = files.len();
    let workers = num_workers();

    eprintln!(
        "Found {} parseable files in {:.1}s. Parsing with {} threads.",
        total_files,
        walk_start.elapsed().as_secs_f64(),
        workers,
    );

    // Pre-filter: only files with known language extensions
    let parseable: Vec<(&std::path::Path, SupportedLanguage)> = files
        .iter()
        .filter_map(|fp| {
            let ext = fp.extension()?.to_str()?;
            let lang = language_for_extension(ext)?;
            Some((fp.as_path(), lang))
        })
        .collect();

    let parseable_count = parseable.len();
    let skipped_by_ext = total_files - parseable_count;

    // ── Phase 2+3: Parse in parallel, store interleaved ──
    // Parse threads send results through a channel.
    // Main thread reads from channel and stores to SQLite (single-writer).
    // This overlaps CPU (parsing) with disk I/O (storing).
    let parse_start = std::time::Instant::now();
    let progress = AtomicUsize::new(0);
    let progress_interval = std::cmp::max(parseable_count / 20, 1);

    let mut files_parsed = 0;
    let mut nodes_created = 0;
    let mut edges_created = 0;
    let batch_size = 200;

    store.begin_transaction()?;

    if workers > 1 {
        // Parallel mode: parse in threads, store via channel
        let (tx, rx) = std::sync::mpsc::sync_channel::<ParsedFile>(workers * 4);

        std::thread::scope(|s| {
            let chunk_size = (parseable_count + workers - 1) / workers;
            for chunk in parseable.chunks(chunk_size) {
                let tx = tx.clone();
                let progress_ref = &progress;
                s.spawn(move || {
                    for &(file_path, lang) in chunk {
                        if let Some(pf) = parse_one_file(file_path, repo_root, lang) {
                            let _ = tx.send(pf);
                        }
                        let done = progress_ref.fetch_add(1, Ordering::Relaxed) + 1;
                        if done % progress_interval == 0 {
                            eprintln!(
                                "  [{}/{}] {:.0}%",
                                done,
                                parseable_count,
                                done as f64 / parseable_count as f64 * 100.0
                            );
                        }
                    }
                });
            }
            drop(tx);

            for pf in rx.iter() {
                if files_parsed > 0 && files_parsed % batch_size == 0 {
                    store.commit().unwrap();
                    store.begin_transaction().unwrap();
                }
                store.delete_file(&pf.rel_path).unwrap();
                for node in &pf.result.nodes {
                    store.upsert_node(node).unwrap();
                    nodes_created += 1;
                }
                for edge in &pf.result.edges {
                    store.insert_edge(edge).unwrap();
                    edges_created += 1;
                }
                files_parsed += 1;
            }
        });
    } else {
        // Serial mode (default, safest — avoids C-level tree-sitter crashes in threads)
        for (i, &(file_path, lang)) in parseable.iter().enumerate() {
            if i > 0 && i % progress_interval == 0 {
                eprintln!(
                    "  [{}/{}] {:.0}%",
                    i,
                    parseable_count,
                    i as f64 / parseable_count as f64 * 100.0
                );
            }
            if files_parsed > 0 && files_parsed % batch_size == 0 {
                store.commit()?;
                store.begin_transaction()?;
            }
            if let Some(pf) = parse_one_file(file_path, repo_root, lang) {
                store.delete_file(&pf.rel_path)?;
                for node in &pf.result.nodes {
                    store.upsert_node(node)?;
                    nodes_created += 1;
                }
                for edge in &pf.result.edges {
                    store.insert_edge(edge)?;
                    edges_created += 1;
                }
                files_parsed += 1;
            }
        }
    }

    store.commit()?;

    let files_skipped = total_files - files_parsed;

    eprintln!(
        "  Parsed+stored {} files ({} skipped) in {:.1}s. {} nodes, {} edges.",
        files_parsed,
        files_skipped,
        parse_start.elapsed().as_secs_f64(),
        nodes_created,
        edges_created,
    );

    // ── Phase 4: Rebuild FTS5 index + restore triggers ──
    eprintln!("  Rebuilding FTS5 index...");
    let fts_start = std::time::Instant::now();
    let _ = store.connection().execute_batch(
        "DELETE FROM nodes_fts;
         INSERT INTO nodes_fts(rowid, name, qualified_name, file_path, signature)
         SELECT id, name, qualified_name, file_path, COALESCE(signature, '')
         FROM nodes;

         CREATE TRIGGER IF NOT EXISTS nodes_ai AFTER INSERT ON nodes BEGIN
             INSERT INTO nodes_fts(rowid, name, qualified_name, file_path, signature)
             VALUES (new.id, new.name, new.qualified_name, new.file_path, new.signature);
         END;
         CREATE TRIGGER IF NOT EXISTS nodes_ad AFTER DELETE ON nodes BEGIN
             INSERT INTO nodes_fts(nodes_fts, rowid, name, qualified_name, file_path, signature)
             VALUES ('delete', old.id, old.name, old.qualified_name, old.file_path, old.signature);
         END;
         CREATE TRIGGER IF NOT EXISTS nodes_au AFTER UPDATE ON nodes BEGIN
             INSERT INTO nodes_fts(nodes_fts, rowid, name, qualified_name, file_path, signature)
             VALUES ('delete', old.id, old.name, old.qualified_name, old.file_path, old.signature);
             INSERT INTO nodes_fts(rowid, name, qualified_name, file_path, signature)
             VALUES (new.id, new.name, new.qualified_name, new.file_path, new.signature);
         END;",
    );
    eprintln!(
        "  FTS5 rebuilt in {:.1}s.",
        fts_start.elapsed().as_secs_f64()
    );

    // ── Phase 5: Edge resolution ──
    let mut resolver = ImportResolver::new(repo_root);

    if edges_created <= 500_000 {
        eprintln!("  Resolving edges...");
        store.begin_transaction()?;
        resolve_import_edges_batch(store, &mut resolver)?;
        let _resolved = resolve_edges(store)?;
        store.commit()?;
        eprintln!("  Edge resolution complete.");
    } else {
        eprintln!(
            "  Skipping edge resolution ({} edges). Use `kodegraf update` for incremental.",
            edges_created
        );
    }

    // ── Phase 6: Flow detection ──
    // Only for repos < 50K nodes (too slow for very large repos)
    if nodes_created > 0 && nodes_created <= 50_000 {
        eprintln!("  Detecting execution flows...");
        let flow_start = std::time::Instant::now();
        match crate::flows::detect_flows(store, 8) {
            Ok(flows) => {
                let stored = crate::flows::store_flows(store, &flows).unwrap_or(0);
                eprintln!(
                    "  {} flows detected in {:.1}s.",
                    stored,
                    flow_start.elapsed().as_secs_f64()
                );
            }
            Err(e) => eprintln!("  Flow detection skipped: {}", e),
        }
    } else if nodes_created > 50_000 {
        eprintln!("  Skipping flow detection (large repo). Run `kodegraf flows` separately.");
    }

    // Restore default panic handler
    std::panic::set_hook(prev_hook);

    // Update metadata
    store.begin_transaction()?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    store.set_metadata("last_built", &now.to_string())?;
    store.set_metadata("build_type", "full")?;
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

        let rel = rel_path.to_string();
        let parse_result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let tree = parse_source(lang, &source)?;
            Some(extract_file(&rel, &tree, &source, lang))
        }));

        let extracted = match parse_result {
            Ok(Some(e)) => e,
            Ok(None) | Err(_) => {
                files_skipped += 1;
                continue;
            }
        };

        store.delete_file(rel_path)?;

        for node in &extracted.nodes {
            store.upsert_node(node)?;
            nodes_created += 1;
        }

        for edge in &extracted.edges {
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

/// Fast incremental update: re-parse only git-dirty files, skip edge resolution.
/// Designed for PostToolUse hooks — must complete in <1s for single file changes.
/// Silent (no stdout) so hook output doesn't pollute the AI conversation.
pub fn fast_update(repo_root: &Path, _config: &Config, store: &GraphStore) -> Result<BuildResult> {
    // Use git status for unstaged changes (faster than git diff HEAD~1)
    let changed_files = get_dirty_files(repo_root)?;

    if changed_files.is_empty() {
        return Ok(BuildResult {
            files_parsed: 0,
            files_skipped: 0,
            nodes_created: 0,
            edges_created: 0,
        });
    }

    let mut files_parsed = 0;
    let mut files_skipped = 0;
    let mut nodes_created = 0;
    let mut edges_created = 0;

    store.begin_transaction()?;

    for rel_path in &changed_files {
        let file_path = repo_root.join(rel_path);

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

    // Skip edge resolution — that's what makes this fast
    // Skip metadata update for speed

    store.commit()?;

    Ok(BuildResult {
        files_parsed,
        files_skipped,
        nodes_created,
        edges_created,
    })
}

/// Get files that are modified or untracked according to git status.
fn get_dirty_files(repo_root: &Path) -> Result<Vec<String>> {
    let output = std::process::Command::new("git")
        .args(["status", "--porcelain", "--no-renames"])
        .current_dir(repo_root)
        .output()
        .context("Failed to run git status")?;

    if !output.status.success() {
        return Ok(vec![]);
    }

    let files: Vec<String> = String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| {
            // git status --porcelain format: "XY filename"
            // X = index status, Y = worktree status
            if line.len() > 3 {
                Some(line[3..].to_string())
            } else {
                None
            }
        })
        .collect();

    Ok(files)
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
         WHERE e.kind = 'imports_from' AND e.target_qualified NOT LIKE '%/%'",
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
    let mut stem_to_path: std::collections::HashMap<String, String> =
        std::collections::HashMap::new();
    for fp in &file_paths {
        // Strip extension: "apps/percy/src/App.jsx" → "apps/percy/src/App"
        let stem = strip_extensions(fp);
        stem_to_path.insert(stem.clone(), fp.clone());

        // Also map the basename without extension: "App" → full path (last one wins for conflicts)
        if let Some(basename) = stem.rsplit('/').next() {
            stem_to_path
                .entry(basename.to_string())
                .or_insert_with(|| fp.clone());
        }
    }

    // Build a map: function name → qualified_name for call resolution
    let mut fn_name_to_qn: std::collections::HashMap<String, String> =
        std::collections::HashMap::new();
    {
        let mut stmt = conn.prepare(
            "SELECT name, qualified_name FROM nodes WHERE kind IN ('function', 'class')",
        )?;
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
        let mut stmt =
            conn.prepare("SELECT id, target_qualified FROM edges WHERE kind = 'calls'")?;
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
            if !resolved.contains("/mock")
                && !resolved.contains("/test-kit/")
                && !resolved.contains("__mocks__")
            {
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
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }

    parts.join("/")
}

/// Strip file extensions (handles .ts, .tsx, .js, .jsx, .py, .rb, etc.)
fn strip_extensions(path: &str) -> String {
    let extensions = [
        ".tsx", ".jsx", ".ts", ".js", ".mjs", ".cjs", ".py", ".rb", ".go", ".rs", ".java",
        ".scala", ".cs", ".cpp", ".c", ".h",
    ];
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
