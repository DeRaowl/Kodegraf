use std::path::{Path, PathBuf};

use anyhow::Result;

use crate::config::Config;
use crate::parser::languages::language_for_extension;

/// Walk a repository directory and collect all parseable files.
/// Respects .gitignore and the config's include/exclude patterns.
pub fn walk_files(repo_root: &Path, config: &Config) -> Result<Vec<PathBuf>> {
    let mut files = Vec::new();

    let walker = ignore::WalkBuilder::new(repo_root)
        .hidden(true)
        .git_ignore(true)
        .git_global(true)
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

        // Check if file has a known extension
        let ext = match path.extension().and_then(|e| e.to_str()) {
            Some(e) => e,
            None => continue,
        };

        if language_for_extension(ext).is_none() {
            continue;
        }

        let rel_path = path.strip_prefix(repo_root).unwrap_or(path);
        let rel_str = rel_path.to_string_lossy();

        // Check exclude patterns
        let excluded = config.scan.exclude.iter().any(|pattern| {
            rel_str.contains(pattern)
        });
        if excluded {
            continue;
        }

        // Check include patterns — if any are specified, file must match at least one
        if !config.scan.include.is_empty()
            && !config.scan.include.iter().any(|p| p == "**/*")
        {
            let matches_include = config.scan.include.iter().any(|pattern| {
                // Simple glob matching: "apps/percy/**/*" matches "apps/percy/src/App.jsx"
                if let Some(prefix) = pattern.strip_suffix("/**/*") {
                    rel_str.starts_with(prefix)
                } else if let Some(prefix) = pattern.strip_suffix("/**") {
                    rel_str.starts_with(prefix)
                } else if let Some(prefix) = pattern.strip_suffix("/*") {
                    rel_str.starts_with(prefix)
                        && !rel_str[prefix.len() + 1..].contains('/')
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
        let files = walk_files(dir.path(), &config).unwrap();

        let names: Vec<String> = files.iter().map(|p| p.file_name().unwrap().to_string_lossy().to_string()).collect();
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
        let files = walk_files(dir.path(), &config).unwrap();

        let names: Vec<String> = files.iter().map(|p| p.file_name().unwrap().to_string_lossy().to_string()).collect();
        assert!(names.contains(&"app.js".to_string()));
        assert!(!names.contains(&"dep.js".to_string()));
    }
}
