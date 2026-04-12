use kodegraf_core::graph::GraphStore;

use crate::check::{Check, CheckResult, CheckType, Severity};
use crate::fuzzy::suggest;

/// Validates that import paths resolve to files or modules in the graph.
pub struct ImportExistsCheck;

impl Check for ImportExistsCheck {
    fn check_type(&self) -> CheckType {
        CheckType::ImportExists
    }

    fn check(&self, file_path: &str, source: &str, store: &GraphStore) -> Vec<CheckResult> {
        let mut results = Vec::new();

        for (line_num, line) in source.lines().enumerate() {
            let trimmed = line.trim();

            // Detect import patterns across common languages
            let module_path = extract_import_path(trimmed);
            if let Some(module) = module_path {
                // Skip external/node_modules imports
                if is_external_import(&module) {
                    continue;
                }

                // Check if the import target exists in the graph
                // Try both as a file path and as a qualified name
                let exists = store.get_node(&module).ok().flatten().is_some()
                    || store
                        .search_nodes(&module, 1)
                        .ok()
                        .map_or(false, |r| !r.is_empty());

                if !exists {
                    // Try to find a suggestion from known file paths
                    let all_files = get_file_nodes(store);
                    let suggestion = suggest(&module, &all_files, 3);

                    results.push(CheckResult {
                        check_type: CheckType::ImportExists,
                        severity: Severity::Error,
                        file_path: file_path.to_string(),
                        line: Some(line_num as i64 + 1),
                        message: format!(
                            "Import '{}' does not resolve to any known file or module",
                            module
                        ),
                        wrote_value: Some(module),
                        suggested_value: suggestion,
                        confidence: 0.85,
                    });
                }
            }
        }

        results
    }
}

/// Extract an import path from a source line.
fn extract_import_path(line: &str) -> Option<String> {
    // Python: from X import Y / import X
    if line.starts_with("from ") {
        let rest = line.strip_prefix("from ")?.trim();
        let module = rest.split_whitespace().next()?;
        return Some(module.to_string());
    }
    if line.starts_with("import ") && !line.contains('{') {
        let rest = line.strip_prefix("import ")?.trim();
        let module = rest.split_whitespace().next()?.trim_end_matches(';');
        if !module.contains('"') && !module.contains('\'') {
            return Some(module.to_string());
        }
    }

    // JS/TS: import ... from 'path' / import ... from "path"
    if line.contains("from ") {
        if let Some(path) = extract_quoted_after(line, "from ") {
            return Some(path);
        }
    }

    // JS/TS: require('path')
    if line.contains("require(") {
        if let Some(path) = extract_quoted_inside(line, "require(") {
            return Some(path);
        }
    }

    // Go: import "path"
    if line.trim_start().starts_with("import ") || line.trim_start().starts_with("\"") {
        if let Some(start) = line.find('"') {
            if let Some(end) = line[start + 1..].find('"') {
                return Some(line[start + 1..start + 1 + end].to_string());
            }
        }
    }

    // Ruby: require 'path' / require_relative 'path'
    if line.starts_with("require ") || line.starts_with("require_relative ") {
        if let Some(path) = extract_ruby_require(line) {
            return Some(path);
        }
    }

    // Rust: use crate::path
    if line.starts_with("use ") {
        let rest = line.strip_prefix("use ")?.trim().trim_end_matches(';');
        return Some(rest.to_string());
    }

    None
}

fn extract_quoted_after(line: &str, keyword: &str) -> Option<String> {
    let idx = line.find(keyword)? + keyword.len();
    let rest = line[idx..].trim();
    let quote = rest.chars().next()?;
    if quote != '\'' && quote != '"' {
        return None;
    }
    let end = rest[1..].find(quote)?;
    Some(rest[1..1 + end].to_string())
}

fn extract_quoted_inside(line: &str, keyword: &str) -> Option<String> {
    let idx = line.find(keyword)? + keyword.len();
    let rest = &line[idx..];
    let quote = rest.chars().next()?;
    if quote != '\'' && quote != '"' {
        return None;
    }
    let end = rest[1..].find(quote)?;
    Some(rest[1..1 + end].to_string())
}

fn extract_ruby_require(line: &str) -> Option<String> {
    if let Some(start) = line.find('\'') {
        let end = line[start + 1..].find('\'')?;
        return Some(line[start + 1..start + 1 + end].to_string());
    }
    if let Some(start) = line.find('"') {
        let end = line[start + 1..].find('"')?;
        return Some(line[start + 1..start + 1 + end].to_string());
    }
    None
}

fn is_external_import(path: &str) -> bool {
    // Relative imports start with . or /
    if path.starts_with('.') || path.starts_with('/') {
        return false;
    }
    // Rust use paths contain ::
    if path.contains("::") {
        return false;
    }
    // Scoped npm packages: @scope/package
    if path.starts_with('@') {
        return true;
    }
    // Known external packages (common libraries)
    let bare_name = path.split('/').next().unwrap_or(path);
    matches!(bare_name,
        "react" | "react-dom" | "react-redux" | "react-router" | "react-router-dom"
        | "redux" | "next" | "vue" | "svelte" | "angular"
        | "express" | "koa" | "fastify" | "hapi"
        | "lodash" | "underscore" | "ramda" | "rxjs"
        | "axios" | "node-fetch" | "got" | "superagent"
        | "jest" | "mocha" | "vitest" | "chai" | "sinon"
        | "fs" | "path" | "os" | "http" | "https" | "url" | "util" | "crypto" | "stream"
        | "child_process" | "events" | "buffer" | "assert" | "querystring"
        | "prop-types" | "classnames" | "clsx" | "uuid" | "moment" | "dayjs" | "date-fns"
        | "msw" | "nock" | "supertest" | "prettier" | "eslint"
        | "webpack" | "vite" | "rollup" | "esbuild" | "tsup" | "turbo"
        | "typescript" | "tslib" | "core-js"
    )
    // Also treat anything that doesn't look like a relative path as external
    // if it has no directory separators and isn't a known project file pattern
    || (!path.contains('/') && !path.ends_with(".js") && !path.ends_with(".ts"))
}

fn get_file_nodes(store: &GraphStore) -> Vec<String> {
    store
        .connection()
        .prepare("SELECT file_path FROM nodes WHERE kind = 'file' LIMIT 1000")
        .ok()
        .and_then(|mut stmt| {
            stmt.query_map([], |row| row.get::<_, String>(0))
                .ok()
                .map(|rows| rows.filter_map(|r| r.ok()).collect())
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extract_python_import() {
        assert_eq!(
            extract_import_path("from auth import verify"),
            Some("auth".to_string())
        );
        assert_eq!(
            extract_import_path("from src.auth import verify"),
            Some("src.auth".to_string())
        );
    }

    #[test]
    fn extract_js_import() {
        assert_eq!(
            extract_import_path("import { verify } from './auth'"),
            Some("./auth".to_string())
        );
        assert_eq!(
            extract_import_path("import { verify } from \"../utils/auth\""),
            Some("../utils/auth".to_string())
        );
    }

    #[test]
    fn extract_require() {
        assert_eq!(
            extract_import_path("const auth = require('./auth')"),
            Some("./auth".to_string())
        );
    }

    #[test]
    fn extract_ruby_require() {
        assert_eq!(
            extract_import_path("require 'auth'"),
            Some("auth".to_string())
        );
        assert_eq!(
            extract_import_path("require_relative 'lib/auth'"),
            Some("lib/auth".to_string())
        );
    }

    #[test]
    fn external_imports_are_skipped() {
        assert!(is_external_import("react"));
        assert!(is_external_import("lodash"));
        assert!(!is_external_import("./auth"));
        assert!(!is_external_import("../utils"));
    }
}
