//! Import path resolution — resolves raw import strings to actual file paths.
//! Ported from code-review-graph's `_do_resolve_module` and `TsconfigResolver`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// Extensions to probe when resolving imports (order matters — first match wins).
const PROBE_EXTENSIONS: &[&str] = &[".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];

/// Resolves import paths to actual file paths on disk.
pub struct ImportResolver {
    repo_root: PathBuf,
    /// Cache: (caller_dir, import_path) → resolved file path (repo-relative)
    cache: HashMap<(String, String), Option<String>>,
    /// tsconfig.json path aliases: pattern → replacement paths
    /// e.g., {"@/*": ["src/*"], "~/*": ["app/*"]}
    tsconfig_aliases: HashMap<String, Vec<String>>,
    /// Base directory for tsconfig path resolution
    tsconfig_base_dir: Option<PathBuf>,
}

impl ImportResolver {
    pub fn new(repo_root: &Path) -> Self {
        let (aliases, base_dir) = load_tsconfig_paths(repo_root);
        Self {
            repo_root: repo_root.to_path_buf(),
            cache: HashMap::with_capacity(10000),
            tsconfig_aliases: aliases,
            tsconfig_base_dir: base_dir,
        }
    }

    /// Resolve an import path from a source file. Returns a repo-relative path.
    pub fn resolve(
        &mut self,
        import_path: &str,
        source_file: &str,
        language: &str,
    ) -> Option<String> {
        // Cache lookup
        let caller_dir = parent_dir(source_file);
        let cache_key = (caller_dir.clone(), import_path.to_string());
        if let Some(cached) = self.cache.get(&cache_key) {
            return cached.clone();
        }

        let result = self.resolve_uncached(import_path, source_file, language);
        self.cache.insert(cache_key, result.clone());
        result
    }

    fn resolve_uncached(
        &self,
        import_path: &str,
        source_file: &str,
        language: &str,
    ) -> Option<String> {
        match language {
            "python" => self.resolve_python(import_path, source_file),
            "javascript" | "typescript" | "tsx" => self.resolve_js_ts(import_path, source_file),
            "go" => self.resolve_go(import_path, source_file),
            "ruby" => self.resolve_ruby(import_path, source_file),
            "rust" => None, // Rust uses module paths, not file paths
            _ => self.resolve_generic(import_path, source_file),
        }
    }

    /// Resolve a Python import: `from X.Y import Z` → `X/Y.py` or `X/Y/__init__.py`
    fn resolve_python(&self, import_path: &str, source_file: &str) -> Option<String> {
        let rel_path = import_path.replace('.', "/");
        let caller_dir = self.repo_root.join(parent_dir(source_file));

        // Walk up from caller's directory to find the module
        let mut current = caller_dir.clone();
        loop {
            // Try as a .py file
            let candidate = current.join(format!("{}.py", rel_path));
            if candidate.is_file() {
                return to_repo_relative(&self.repo_root, &candidate);
            }
            // Try as a package (__init__.py)
            let candidate = current.join(&rel_path).join("__init__.py");
            if candidate.is_file() {
                return to_repo_relative(&self.repo_root, &candidate);
            }
            // Walk up
            if !current.pop() || current == self.repo_root.parent().unwrap_or(&self.repo_root) {
                break;
            }
        }

        // Also try from repo root directly
        let candidate = self.repo_root.join(format!("{}.py", rel_path));
        if candidate.is_file() {
            return to_repo_relative(&self.repo_root, &candidate);
        }
        let candidate = self.repo_root.join(&rel_path).join("__init__.py");
        if candidate.is_file() {
            return to_repo_relative(&self.repo_root, &candidate);
        }

        None
    }

    /// Resolve a JS/TS import: relative (./foo) or project-relative (common/utils)
    fn resolve_js_ts(&self, import_path: &str, source_file: &str) -> Option<String> {
        // External packages — don't resolve
        if is_external_js(import_path) {
            return None;
        }

        if import_path.starts_with('.') {
            // Relative import
            let caller_dir = self.repo_root.join(parent_dir(source_file));
            let base = caller_dir.join(import_path);
            return self.probe_js_path(&base);
        }

        // Non-relative: try tsconfig path alias first (e.g., @/ → src/)
        if let Some(resolved) = self.resolve_tsconfig_alias(import_path) {
            return Some(resolved);
        }

        // Project-relative path (e.g., "common/hooks/useX")
        // Try relative to the source file's app src directory first
        if let Some(src_idx) = source_file.find("/src/") {
            let app_src = &source_file[..src_idx + 5]; // e.g., "apps/percy/src/"
            let base = self.repo_root.join(app_src).join(import_path);
            if let Some(resolved) = self.probe_js_path(&base) {
                return Some(resolved);
            }
        }

        // Try from repo root
        let base = self.repo_root.join(import_path);
        self.probe_js_path(&base)
    }

    /// Probe a JS/TS path with extensions and index files.
    /// Follows code-review-graph's `_probe_path` pattern.
    fn probe_js_path(&self, base: &Path) -> Option<String> {
        // 1. Exact path (may already have extension)
        if base.is_file() {
            return to_repo_relative(&self.repo_root, base);
        }

        // 2. Try with extensions
        for ext in PROBE_EXTENSIONS {
            let candidate = base.with_extension(&ext[1..]); // strip leading dot
            if candidate.is_file() {
                return to_repo_relative(&self.repo_root, &candidate);
            }
        }

        // 3. Also try appending extension (for paths like "./utils" → "./utils.ts")
        let base_str = base.to_string_lossy();
        for ext in PROBE_EXTENSIONS {
            let candidate = PathBuf::from(format!("{}{}", base_str, ext));
            if candidate.is_file() {
                return to_repo_relative(&self.repo_root, &candidate);
            }
        }

        // 4. Try index file in directory
        if base.is_dir() {
            for ext in PROBE_EXTENSIONS {
                let candidate = base.join(format!("index{}", ext));
                if candidate.is_file() {
                    return to_repo_relative(&self.repo_root, &candidate);
                }
            }
        }

        None
    }

    fn resolve_go(&self, _import_path: &str, _source_file: &str) -> Option<String> {
        // Go imports are package paths, not directly file paths
        // Could try to find the package directory, but Go module resolution is complex
        None
    }

    fn resolve_ruby(&self, import_path: &str, source_file: &str) -> Option<String> {
        let caller_dir = self.repo_root.join(parent_dir(source_file));

        // Try relative to caller
        let candidate = caller_dir.join(format!("{}.rb", import_path));
        if candidate.is_file() {
            return to_repo_relative(&self.repo_root, &candidate);
        }

        // Try from common Ruby paths
        for prefix in &[
            "lib",
            "app",
            "app/models",
            "app/controllers",
            "app/services",
        ] {
            let candidate = self
                .repo_root
                .join(prefix)
                .join(format!("{}.rb", import_path));
            if candidate.is_file() {
                return to_repo_relative(&self.repo_root, &candidate);
            }
        }

        None
    }

    fn resolve_generic(&self, import_path: &str, source_file: &str) -> Option<String> {
        // Generic: try relative to caller directory
        let caller_dir = self.repo_root.join(parent_dir(source_file));
        let candidate = caller_dir.join(import_path);
        if candidate.is_file() {
            return to_repo_relative(&self.repo_root, &candidate);
        }
        None
    }

    /// Resolve using tsconfig.json path aliases.
    /// Ported from code-review-graph's `TsconfigResolver`.
    fn resolve_tsconfig_alias(&self, import_path: &str) -> Option<String> {
        let base_dir = self.tsconfig_base_dir.as_ref()?;

        if self.tsconfig_aliases.is_empty() {
            return None;
        }

        // Sort aliases by specificity (longest prefix first)
        let mut sorted: Vec<(&String, &Vec<String>)> = self.tsconfig_aliases.iter().collect();
        sorted.sort_by(|a, b| {
            let prefix_a = a.0.split('*').next().unwrap_or("").len();
            let prefix_b = b.0.split('*').next().unwrap_or("").len();
            prefix_b.cmp(&prefix_a)
        });

        for (pattern, replacements) in sorted {
            if let Some(suffix) = match_tsconfig_pattern(pattern, import_path) {
                for replacement in replacements {
                    let mapped = replacement.replace('*', &suffix);
                    let candidate = base_dir.join(&mapped);
                    if let Some(resolved) = self.probe_js_path(&candidate) {
                        return Some(resolved);
                    }
                }
            }
        }

        None
    }
}

/// Match a tsconfig pattern against an import string.
/// Pattern: "@/*" + import "@/utils" → suffix "utils"
fn match_tsconfig_pattern(pattern: &str, import_str: &str) -> Option<String> {
    if !pattern.contains('*') {
        return if import_str == pattern {
            Some(String::new())
        } else {
            None
        };
    }

    let (prefix, suffix_pat) = pattern.split_once('*')?;
    if !import_str.starts_with(prefix) {
        return None;
    }
    if !suffix_pat.is_empty() && !import_str.ends_with(suffix_pat) {
        return None;
    }

    let end = if suffix_pat.is_empty() {
        import_str.len()
    } else {
        import_str.len() - suffix_pat.len()
    };

    Some(import_str[prefix.len()..end].to_string())
}

/// Load tsconfig.json paths and baseUrl from the repo root.
/// Searches for tsconfig.json and tsconfig.app.json, supports `extends`.
fn load_tsconfig_paths(repo_root: &Path) -> (HashMap<String, Vec<String>>, Option<PathBuf>) {
    let tsconfig_names = ["tsconfig.json", "tsconfig.app.json"];
    let mut aliases = HashMap::new();
    let mut base_dir = None;

    // Search for tsconfig files
    for name in &tsconfig_names {
        let tsconfig_path = repo_root.join(name);
        if !tsconfig_path.exists() {
            continue;
        }

        if let Ok(content) = std::fs::read_to_string(&tsconfig_path) {
            // Strip JSONC comments and trailing commas for parsing
            let cleaned = strip_jsonc_comments(&content);
            if let Ok(config) = serde_json::from_str::<serde_json::Value>(&cleaned) {
                // Extract compilerOptions.paths
                if let Some(paths) = config
                    .get("compilerOptions")
                    .and_then(|co| co.get("paths"))
                    .and_then(|p| p.as_object())
                {
                    for (pattern, targets) in paths {
                        if let Some(arr) = targets.as_array() {
                            let replacements: Vec<String> = arr
                                .iter()
                                .filter_map(|v| v.as_str().map(String::from))
                                .collect();
                            if !replacements.is_empty() {
                                aliases.insert(pattern.clone(), replacements);
                            }
                        }
                    }
                }

                // Extract compilerOptions.baseUrl
                let tsconfig_dir = tsconfig_path.parent().unwrap_or(repo_root);
                if let Some(base_url) = config
                    .get("compilerOptions")
                    .and_then(|co| co.get("baseUrl"))
                    .and_then(|b| b.as_str())
                {
                    base_dir = Some(tsconfig_dir.join(base_url));
                } else {
                    base_dir = Some(tsconfig_dir.to_path_buf());
                }

                // Handle extends — recursively load parent config
                if let Some(extends) = config.get("extends").and_then(|e| e.as_str()) {
                    let parent_path = tsconfig_dir.join(extends);
                    // Only go one level deep to avoid cycles
                    if parent_path.exists() {
                        let (parent_aliases, parent_base) =
                            load_tsconfig_paths(parent_path.parent().unwrap_or(repo_root));
                        // Child overrides parent
                        for (k, v) in parent_aliases {
                            aliases.entry(k).or_insert(v);
                        }
                        if base_dir.is_none() {
                            base_dir = parent_base;
                        }
                    }
                }

                break; // Use the first tsconfig found
            }
        }
    }

    // Also search in common monorepo subdirectories
    if aliases.is_empty() {
        for subdir in &["apps/percy", "apps", "src"] {
            let sub_path = repo_root.join(subdir);
            if sub_path.exists() {
                let (sub_aliases, sub_base) = load_tsconfig_paths(&sub_path);
                if !sub_aliases.is_empty() {
                    return (sub_aliases, sub_base);
                }
            }
        }
    }

    (aliases, base_dir)
}

/// Strip JSONC comments (// and /* */) and trailing commas for JSON parsing.
fn strip_jsonc_comments(input: &str) -> String {
    let mut result = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    let mut in_string = false;

    while let Some(ch) = chars.next() {
        if in_string {
            result.push(ch);
            if ch == '\\' {
                if let Some(&next) = chars.peek() {
                    result.push(next);
                    chars.next();
                }
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }

        match ch {
            '"' => {
                in_string = true;
                result.push(ch);
            }
            '/' => {
                if let Some(&next) = chars.peek() {
                    if next == '/' {
                        // Line comment — skip to end of line
                        chars.next();
                        while let Some(&c) = chars.peek() {
                            if c == '\n' {
                                break;
                            }
                            chars.next();
                        }
                    } else if next == '*' {
                        // Block comment — skip to */
                        chars.next();
                        while let Some(c) = chars.next() {
                            if c == '*' {
                                if let Some(&'/') = chars.peek() {
                                    chars.next();
                                    break;
                                }
                            }
                        }
                    } else {
                        result.push(ch);
                    }
                } else {
                    result.push(ch);
                }
            }
            _ => result.push(ch),
        }
    }

    // Remove trailing commas before } and ]
    result
        .replace(",\n}", "\n}")
        .replace(",\n]", "\n]")
        .replace(", }", " }")
        .replace(", ]", " ]")
}

/// Check if a JS/TS import is an external npm package.
fn is_external_js(import_path: &str) -> bool {
    if import_path.starts_with('.') || import_path.starts_with('/') {
        return false;
    }
    // Scoped packages
    if import_path.starts_with('@') {
        return true;
    }
    // Bare names without path separators are external
    if !import_path.contains('/') {
        return true;
    }
    false
}

/// Get parent directory from a repo-relative path.
fn parent_dir(path: &str) -> String {
    if let Some(idx) = path.rfind('/') {
        path[..idx].to_string()
    } else {
        ".".to_string()
    }
}

/// Convert an absolute path to repo-relative.
fn to_repo_relative(repo_root: &Path, abs_path: &Path) -> Option<String> {
    let canonical = abs_path.canonicalize().ok()?;
    let root_canonical = repo_root.canonicalize().ok()?;
    let rel = canonical.strip_prefix(&root_canonical).ok()?;
    Some(rel.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn setup_repo() -> TempDir {
        let dir = TempDir::new().unwrap();
        // Create a small project structure
        let src = dir.path().join("src");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::create_dir_all(src.join("utils")).unwrap();
        std::fs::create_dir_all(src.join("components")).unwrap();

        std::fs::write(src.join("App.tsx"), "// app").unwrap();
        std::fs::write(src.join("utils.ts"), "// utils").unwrap();
        std::fs::write(src.join("utils").join("index.ts"), "// utils index").unwrap();
        std::fs::write(src.join("components").join("Button.tsx"), "// button").unwrap();
        dir
    }

    #[test]
    fn resolve_relative_with_extension() {
        let dir = setup_repo();
        let mut resolver = ImportResolver::new(dir.path());

        let result = resolver.resolve("./utils", "src/App.tsx", "typescript");
        assert!(result.is_some(), "Should resolve ./utils");
        let resolved = result.unwrap();
        assert!(
            resolved == "src/utils.ts" || resolved == "src/utils/index.ts",
            "Resolved to: {}",
            resolved
        );
    }

    #[test]
    fn resolve_relative_to_index() {
        let dir = setup_repo();
        let mut resolver = ImportResolver::new(dir.path());

        let result = resolver.resolve("./components/Button", "src/App.tsx", "typescript");
        assert_eq!(result, Some("src/components/Button.tsx".to_string()));
    }

    #[test]
    fn skip_external_packages() {
        let dir = setup_repo();
        let mut resolver = ImportResolver::new(dir.path());

        assert_eq!(resolver.resolve("react", "src/App.tsx", "typescript"), None);
        assert_eq!(
            resolver.resolve("@reduxjs/toolkit", "src/App.tsx", "typescript"),
            None
        );
        assert_eq!(
            resolver.resolve("lodash", "src/App.tsx", "typescript"),
            None
        );
    }

    #[test]
    fn resolve_python_module() {
        let dir = TempDir::new().unwrap();
        std::fs::create_dir_all(dir.path().join("src/auth")).unwrap();
        std::fs::write(dir.path().join("src/auth/verify.py"), "# verify").unwrap();

        let mut resolver = ImportResolver::new(dir.path());
        let result = resolver.resolve("auth.verify", "src/main.py", "python");
        assert!(result.is_some());
    }
}
