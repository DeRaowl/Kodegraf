use kodegraf_core::graph::GraphStore;

use crate::check::{Check, CheckResult, CheckType, Severity};
use crate::fuzzy::suggest;

/// Validates that named imports reference symbols actually exported by the target module.
pub struct ExportExistsCheck;

impl Check for ExportExistsCheck {
    fn check_type(&self) -> CheckType {
        CheckType::ExportExists
    }

    fn check(&self, file_path: &str, source: &str, store: &GraphStore) -> Vec<CheckResult> {
        let mut results = Vec::new();

        for (line_num, line) in source.lines().enumerate() {
            let trimmed = line.trim();

            // Detect destructured imports: import { X, Y } from './module'
            if let Some((names, module)) = extract_named_imports(trimmed) {
                // Skip external/npm package imports — we don't have their export graph
                if is_external_module(&module) {
                    continue;
                }

                // Get all symbols defined in the target module
                let module_symbols = get_module_exports(store, &module);

                if module_symbols.is_empty() {
                    continue; // Module not in graph — skip (import_exists handles this)
                }

                for name in names {
                    if !module_symbols.contains(&name) {
                        let suggestion = suggest(&name, &module_symbols, 3);
                        results.push(CheckResult {
                            check_type: CheckType::ExportExists,
                            severity: Severity::Error,
                            file_path: file_path.to_string(),
                            line: Some(line_num as i64 + 1),
                            message: format!(
                                "'{}' is not exported by '{}'. Exports: {}",
                                name,
                                module,
                                module_symbols.join(", ")
                            ),
                            wrote_value: Some(name),
                            suggested_value: suggestion,
                            confidence: 0.85,
                        });
                    }
                }
            }
        }

        results
    }
}

fn extract_named_imports(line: &str) -> Option<(Vec<String>, String)> {
    // Pattern: import { A, B } from './module'
    // Pattern: from module import A, B
    if line.contains('{') && line.contains("from ") {
        let brace_start = line.find('{')?;
        let brace_end = line.find('}')?;
        let names: Vec<String> = line[brace_start + 1..brace_end]
            .split(',')
            .map(|s| {
                s.trim()
                    .split(" as ")
                    .next()
                    .unwrap_or("")
                    .trim()
                    .to_string()
            })
            .filter(|s| !s.is_empty())
            .collect();

        let from_idx = line.rfind("from ")?;
        let rest = line[from_idx + 5..].trim().trim_end_matches(';');
        let module = rest.trim_matches(|c| c == '\'' || c == '"').to_string();

        if !names.is_empty() && !module.is_empty() {
            return Some((names, module));
        }
    }

    // Python: from module import A, B
    if line.starts_with("from ") && line.contains(" import ") {
        let parts: Vec<&str> = line.splitn(2, " import ").collect();
        if parts.len() == 2 {
            let module = parts[0].strip_prefix("from ")?.trim().to_string();
            let names: Vec<String> = parts[1]
                .split(',')
                .map(|s| {
                    s.trim()
                        .split(" as ")
                        .next()
                        .unwrap_or("")
                        .trim()
                        .to_string()
                })
                .filter(|s| !s.is_empty())
                .collect();
            return Some((names, module));
        }
    }

    None
}

fn is_external_module(module: &str) -> bool {
    // Relative paths are internal
    if module.starts_with('.') || module.starts_with('/') {
        return false;
    }
    // Scoped npm packages
    if module.starts_with('@') {
        return true;
    }
    // Bare names without path separators are external (react, lodash, etc.)
    if !module.contains('/') {
        return true;
    }
    false
}

fn get_module_exports(store: &GraphStore, module: &str) -> Vec<String> {
    // Search for all top-level symbols in files matching the module path
    store
        .connection()
        .prepare(
            "SELECT name FROM nodes WHERE file_path LIKE '%' || ?1 || '%' \
             AND parent_name IS NULL AND kind != 'file'",
        )
        .ok()
        .and_then(|mut stmt| {
            stmt.query_map(rusqlite::params![module], |row| row.get::<_, String>(0))
                .ok()
                .map(|rows| rows.filter_map(|r| r.ok()).collect())
        })
        .unwrap_or_default()
}
