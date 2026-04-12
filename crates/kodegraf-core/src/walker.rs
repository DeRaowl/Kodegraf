use std::path::{Path, PathBuf};
use std::process::Command;

use anyhow::Result;

use crate::config::Config;
use crate::parser::languages::language_for_extension;

/// Directories to always skip (never descend into).
const SKIP_DIRS: &[&str] = &[
    "node_modules",
    ".git",
    "target",
    "dist",
    "build",
    ".next",
    ".nuxt",
    ".turbo",
    ".cache",
    ".yarn",
    ".pnpm",
    "coverage",
    "__pycache__",
    ".venv",
    "venv",
    "vendor",
    "bower_components",
    ".svelte-kit",
    "storybook-static",
    ".angular",
    ".parcel-cache",
    ".code-review-graph",
    ".kodegraf",
];

/// Walk a repository and collect all parseable files.
///
/// Strategy (ported from code-review-graph):
/// 1. Try `git ls-files` first — returns only tracked files, no node_modules/dist/etc.
/// 2. Fallback to `ignore::WalkBuilder` with directory-level filtering.
///
/// `git ls-files` is the key to performance on large monorepos — it skips
/// untracked directories entirely without walking the filesystem.
pub fn walk_files(repo_root: &Path, config: &Config) -> Result<Vec<PathBuf>> {
    // Try git ls-files first (fast path for git repos)
    if let Some(files) = walk_via_git_ls_files(repo_root, config) {
        if !files.is_empty() {
            return Ok(files);
        }
    }

    // Fallback: filesystem walk with ignore crate
    walk_via_filesystem(repo_root, config)
}

/// Use `git ls-files` to get all tracked files (fast, no filesystem walk).
fn walk_via_git_ls_files(repo_root: &Path, config: &Config) -> Option<Vec<PathBuf>> {
    let output = Command::new("git")
        .args(["ls-files"])
        .current_dir(repo_root)
        .output()
        .ok()?;

    if !output.status.success() {
        return None;
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut files = Vec::new();

    for line in stdout.lines() {
        let rel_path = line.trim();
        if rel_path.is_empty() {
            continue;
        }

        // Check extension is parseable
        let ext = match Path::new(rel_path).extension().and_then(|e| e.to_str()) {
            Some(e) => e,
            None => continue,
        };

        if language_for_extension(ext).is_none() {
            continue;
        }

        // Check against skip directories — use proper path boundary matching.
        // "node_modules/foo.js" should be skipped, but "node_modules_backup/foo.js" should NOT.
        if SKIP_DIRS.iter().any(|d| {
            rel_path == *d
                || rel_path.starts_with(&format!("{}/", d))
                || rel_path.contains(&format!("/{}/", d))
        }) {
            continue;
        }

        // Check config exclude patterns
        let excluded = config
            .scan
            .exclude
            .iter()
            .any(|pattern| rel_path.contains(pattern.as_str()));
        if excluded {
            continue;
        }

        // Check include patterns
        if !config.scan.include.is_empty() && !config.scan.include.iter().any(|p| p == "**/*") {
            let matches_include = config.scan.include.iter().any(|pattern| {
                if let Some(prefix) = pattern.strip_suffix("/**/*") {
                    rel_path.starts_with(prefix)
                } else if let Some(prefix) = pattern.strip_suffix("/**") {
                    rel_path.starts_with(prefix)
                } else if let Some(prefix) = pattern.strip_suffix("/*") {
                    rel_path.starts_with(prefix)
                } else {
                    rel_path == pattern
                }
            });
            if !matches_include {
                continue;
            }
        }

        let full_path = repo_root.join(rel_path);
        if full_path.is_file() {
            files.push(full_path);
        }
    }

    files.sort();
    Some(files)
}

/// Fallback: walk the filesystem with the `ignore` crate (respects .gitignore).
fn walk_via_filesystem(repo_root: &Path, config: &Config) -> Result<Vec<PathBuf>> {
    let mut files = Vec::new();

    let walker = ignore::WalkBuilder::new(repo_root)
        .hidden(true)
        .git_ignore(true)
        .git_global(true)
        .filter_entry(|entry| {
            if entry.file_type().map_or(false, |ft| ft.is_dir()) {
                let name = entry.file_name().to_string_lossy();
                return !SKIP_DIRS.contains(&name.as_ref());
            }
            true
        })
        .build();

    for entry in walker {
        let entry = match entry {
            Ok(e) => e,
            Err(_) => continue,
        };

        if !entry.file_type().map_or(false, |ft| ft.is_file()) {
            continue;
        }

        let path = entry.path();

        let ext = match path.extension().and_then(|e| e.to_str()) {
            Some(e) => e,
            None => continue,
        };

        if language_for_extension(ext).is_none() {
            continue;
        }

        let rel_path = path.strip_prefix(repo_root).unwrap_or(path);
        let rel_str = rel_path.to_string_lossy();

        let excluded = config
            .scan
            .exclude
            .iter()
            .any(|pattern| rel_str.contains(pattern.as_str()));
        if excluded {
            continue;
        }

        if !config.scan.include.is_empty() && !config.scan.include.iter().any(|p| p == "**/*") {
            let matches_include = config.scan.include.iter().any(|pattern| {
                if let Some(prefix) = pattern.strip_suffix("/**/*") {
                    rel_str.starts_with(prefix)
                } else if let Some(prefix) = pattern.strip_suffix("/**") {
                    rel_str.starts_with(prefix)
                } else if let Some(prefix) = pattern.strip_suffix("/*") {
                    rel_str.starts_with(prefix) && !rel_str[prefix.len() + 1..].contains('/')
                } else {
                    rel_str.as_ref() == pattern
                }
            });
            if !matches_include {
                continue;
            }
        }

        files.push(path.to_path_buf());
    }

    files.sort();
    Ok(files)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn walk_finds_known_extensions() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("app.ts"), "// ts").unwrap();
        std::fs::write(dir.path().join("main.py"), "# py").unwrap();
        std::fs::write(dir.path().join("readme.md"), "# md").unwrap();
        std::fs::write(dir.path().join("data.json"), "{}").unwrap();

        let config = Config::default();
        // Use filesystem fallback since tempdir isn't a git repo
        let files = walk_via_filesystem(dir.path(), &config).unwrap();

        let names: Vec<String> = files
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().to_string())
            .collect();
        assert!(names.contains(&"app.ts".to_string()));
        assert!(names.contains(&"main.py".to_string()));
        assert!(!names.contains(&"readme.md".to_string()));
        assert!(!names.contains(&"data.json".to_string()));
    }

    #[test]
    fn walk_respects_exclude_patterns() {
        let dir = TempDir::new().unwrap();
        let nm = dir.path().join("node_modules");
        std::fs::create_dir(&nm).unwrap();
        std::fs::write(nm.join("dep.js"), "// dep").unwrap();
        std::fs::write(dir.path().join("app.js"), "// app").unwrap();

        let config = Config::default();
        let files = walk_via_filesystem(dir.path(), &config).unwrap();

        let names: Vec<String> = files
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().to_string())
            .collect();
        assert!(names.contains(&"app.js".to_string()));
        assert!(!names.contains(&"dep.js".to_string()));
    }

    #[test]
    fn walk_skips_excluded_dirs_early() {
        let dir = TempDir::new().unwrap();
        let nm = dir.path().join("node_modules").join("pkg");
        std::fs::create_dir_all(&nm).unwrap();
        for i in 0..100 {
            std::fs::write(nm.join(format!("file{}.js", i)), "// dep").unwrap();
        }
        std::fs::write(dir.path().join("app.js"), "// app").unwrap();

        let config = Config::default();
        let files = walk_via_filesystem(dir.path(), &config).unwrap();

        assert_eq!(files.len(), 1);
    }
}
