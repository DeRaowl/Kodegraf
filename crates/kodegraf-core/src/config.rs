use std::collections::HashMap;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

/// Top-level Kodegraf configuration, stored at `.kodegraf/config.toml`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Config {
    pub scan: ScanConfig,
    #[serde(default)]
    pub checks: ChecksConfig,
    #[serde(default)]
    pub boundaries: BoundariesConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanConfig {
    /// Glob patterns for files to include.
    pub include: Vec<String>,
    /// Glob patterns for files to exclude.
    pub exclude: Vec<String>,
    /// Auto-detected or user-specified languages.
    pub languages: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ChecksConfig {
    /// Per-check severity overrides: check_name -> "error" | "warning" | "info" | "off".
    #[serde(default)]
    pub severities: HashMap<String, String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct BoundariesConfig {
    /// Module boundary rules: source_pattern -> list of allowed target patterns.
    #[serde(default)]
    pub rules: Vec<BoundaryRule>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BoundaryRule {
    pub from: String,
    pub allow: Vec<String>,
}

/// Known language-to-extension mapping for auto-detection.
/// ONLY includes languages that have working tree-sitter parsers in languages.rs.
/// Do NOT add languages here unless get_language() returns Some for them.
const LANGUAGE_EXTENSIONS: &[(&str, &[&str])] = &[
    ("typescript", &[".ts", ".tsx"]),
    ("javascript", &[".js", ".jsx", ".mjs", ".cjs"]),
    ("python", &[".py", ".pyi"]),
    ("ruby", &[".rb"]),
    ("go", &[".go"]),
    ("rust", &[".rs"]),
    ("java", &[".java"]),
    ("scala", &[".scala", ".sc"]),
    ("csharp", &[".cs"]),
    ("c", &[".c", ".h"]),
    ("cpp", &[".cpp", ".cc", ".cxx", ".hpp"]),
    // Disabled until tree-sitter 0.26 upgrade:
    // ("kotlin", &[".kt", ".kts"]),
    // ("swift", &[".swift"]),
    // ("php", &[".php"]),
    // ("dart", &[".dart"]),
    // ("r", &[".r", ".R"]),
    // ("perl", &[".pl", ".pm"]),
    // ("lua", &[".lua"]),
    // ("solidity", &[".sol"]),
    // ("vue", &[".vue"]),
];

impl Config {
    /// Load config from a TOML file. Returns default config if file doesn't exist.
    pub fn load(path: &Path) -> Result<Self> {
        if !path.exists() {
            return Ok(Self::default());
        }

        let content = std::fs::read_to_string(path)
            .with_context(|| format!("Failed to read config at {}", path.display()))?;

        let config: Config = toml::from_str(&content)
            .with_context(|| format!("Failed to parse config at {}", path.display()))?;

        config.validate()?;
        Ok(config)
    }

    /// Save config to a TOML file.
    pub fn save(&self, path: &Path) -> Result<()> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }

        let content = toml::to_string_pretty(self).context("Failed to serialize config")?;

        std::fs::write(path, content)
            .with_context(|| format!("Failed to write config to {}", path.display()))?;

        Ok(())
    }

    /// Auto-detect languages present in a directory by scanning file extensions.
    pub fn detect(repo_root: &Path) -> Result<Self> {
        let mut found_languages = Vec::new();

        // Walk the directory looking for known extensions
        for entry in ignore::WalkBuilder::new(repo_root)
            .hidden(true)
            .git_ignore(true)
            .build()
        {
            let entry = match entry {
                Ok(e) => e,
                Err(_) => continue,
            };

            if !entry.file_type().map_or(false, |ft| ft.is_file()) {
                continue;
            }

            if let Some(ext) = entry.path().extension().and_then(|e| e.to_str()) {
                let ext_with_dot = format!(".{}", ext);
                for (lang, extensions) in LANGUAGE_EXTENSIONS {
                    if extensions.contains(&ext_with_dot.as_str())
                        && !found_languages.contains(&lang.to_string())
                    {
                        found_languages.push(lang.to_string());
                    }
                }
            }
        }

        found_languages.sort();

        Ok(Config {
            scan: ScanConfig {
                include: vec!["**/*".to_string()],
                exclude: vec![
                    "node_modules".to_string(),
                    ".git".to_string(),
                    "target".to_string(),
                    "dist".to_string(),
                    "build".to_string(),
                    "__pycache__".to_string(),
                    ".venv".to_string(),
                    "vendor".to_string(),
                ],
                languages: found_languages,
            },
            checks: ChecksConfig::default(),
            boundaries: BoundariesConfig::default(),
        })
    }

    /// Validate config values are semantically correct.
    fn validate(&self) -> Result<()> {
        if self.scan.languages.is_empty() {
            anyhow::bail!("Config error: scan.languages cannot be empty. At least one language must be specified.");
        }

        let valid_severities = ["error", "warning", "info", "off"];
        for (check_name, severity) in &self.checks.severities {
            if !valid_severities.contains(&severity.as_str()) {
                anyhow::bail!(
                    "Config error: invalid severity '{}' for check '{}'. Valid values: error, warning, info, off",
                    severity,
                    check_name
                );
            }
        }

        Ok(())
    }

    /// Get the config directory path for a repo root.
    pub fn config_dir(repo_root: &Path) -> PathBuf {
        repo_root.join(".kodegraf")
    }

    /// Get the config file path for a repo root.
    pub fn config_path(repo_root: &Path) -> PathBuf {
        Self::config_dir(repo_root).join("config.toml")
    }

    /// Get the graph database path for a repo root.
    pub fn graph_db_path(repo_root: &Path) -> PathBuf {
        Self::config_dir(repo_root).join("graph.db")
    }
}

/// Find the repo root by walking up from cwd looking for `.git`.
/// All kodegraf commands should use this to resolve the repo root,
/// since the user may be in a subdirectory of the repo.
pub fn find_repo_root() -> Result<PathBuf> {
    let mut dir = std::env::current_dir().context("Failed to get current directory")?;

    loop {
        if dir.join(".git").exists() {
            return Ok(dir);
        }
        if !dir.pop() {
            anyhow::bail!(
                "Not a git repository. Run `kodegraf init` from inside a git repo, \
                 or run `git init` first."
            );
        }
    }
}

impl Default for Config {
    fn default() -> Self {
        Config {
            scan: ScanConfig {
                include: vec!["**/*".to_string()],
                exclude: vec![
                    "node_modules".to_string(),
                    ".git".to_string(),
                    "target".to_string(),
                    "dist".to_string(),
                    "build".to_string(),
                ],
                languages: vec!["typescript".to_string(), "javascript".to_string()],
            },
            checks: ChecksConfig::default(),
            boundaries: BoundariesConfig::default(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn default_config_has_sensible_values() {
        let config = Config::default();
        assert!(!config.scan.languages.is_empty());
        assert!(config.scan.exclude.contains(&"node_modules".to_string()));
    }

    #[test]
    fn save_and_load_round_trip() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("config.toml");

        let config = Config::default();
        config.save(&path).unwrap();

        let loaded = Config::load(&path).unwrap();
        assert_eq!(loaded.scan.languages, config.scan.languages);
        assert_eq!(loaded.scan.exclude, config.scan.exclude);
    }

    #[test]
    fn load_missing_file_returns_default() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("nonexistent.toml");

        let config = Config::load(&path).unwrap();
        assert_eq!(config.scan.languages, Config::default().scan.languages);
    }

    #[test]
    fn load_ignores_unknown_fields() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("config.toml");

        std::fs::write(
            &path,
            r#"
[scan]
include = ["**/*"]
exclude = []
languages = ["python"]
unknown_field = "should be ignored"
"#,
        )
        .unwrap();

        let config = Config::load(&path).unwrap();
        assert_eq!(config.scan.languages, vec!["python".to_string()]);
    }

    #[test]
    fn malformed_toml_produces_clear_error() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("config.toml");

        std::fs::write(&path, "this is not valid [[ toml {{").unwrap();

        let result = Config::load(&path);
        assert!(result.is_err());
        let err_msg = format!("{}", result.unwrap_err());
        assert!(err_msg.contains("Failed to parse config"));
    }

    #[test]
    fn invalid_severity_produces_validation_error() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("config.toml");

        std::fs::write(
            &path,
            r#"
[scan]
include = ["**/*"]
exclude = []
languages = ["python"]

[checks.severities]
import-exists = "EXTREME"
"#,
        )
        .unwrap();

        let result = Config::load(&path);
        assert!(result.is_err());
        let err_msg = format!("{}", result.unwrap_err());
        assert!(err_msg.contains("invalid severity"));
    }

    #[test]
    fn detect_finds_languages_from_extensions() {
        let dir = TempDir::new().unwrap();

        // Create some sample files
        std::fs::write(dir.path().join("app.ts"), "").unwrap();
        std::fs::write(dir.path().join("model.py"), "").unwrap();
        std::fs::write(dir.path().join("server.rb"), "").unwrap();

        let config = Config::detect(dir.path()).unwrap();
        assert!(config.scan.languages.contains(&"typescript".to_string()));
        assert!(config.scan.languages.contains(&"python".to_string()));
        assert!(config.scan.languages.contains(&"ruby".to_string()));
    }

    #[test]
    fn config_paths_are_correct() {
        let root = Path::new("/tmp/myproject");
        assert_eq!(
            Config::config_dir(root),
            PathBuf::from("/tmp/myproject/.kodegraf")
        );
        assert_eq!(
            Config::config_path(root),
            PathBuf::from("/tmp/myproject/.kodegraf/config.toml")
        );
        assert_eq!(
            Config::graph_db_path(root),
            PathBuf::from("/tmp/myproject/.kodegraf/graph.db")
        );
    }
}
