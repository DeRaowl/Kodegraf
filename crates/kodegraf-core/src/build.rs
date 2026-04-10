use std::path::Path;

use anyhow::{Context, Result};

use crate::config::Config;
use crate::graph::GraphStore;
use crate::parser::extractor::extract_file;
use crate::parser::languages::{language_for_extension, parse_source};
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
