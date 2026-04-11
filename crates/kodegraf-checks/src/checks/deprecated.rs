use kodegraf_core::graph::GraphStore;

use crate::check::{Check, CheckResult, CheckType, Severity};

/// Warns when code references symbols marked as deprecated in the graph.
pub struct DeprecatedCheck;

impl Check for DeprecatedCheck {
    fn check_type(&self) -> CheckType {
        CheckType::Deprecated
    }

    fn check(
        &self,
        file_path: &str,
        source: &str,
        store: &GraphStore,
    ) -> Vec<CheckResult> {
        let mut results = Vec::new();

        // Check each referenced symbol for deprecation markers
        for (line_num, line) in source.lines().enumerate() {
            let trimmed = line.trim();
            if trimmed.starts_with("//") || trimmed.starts_with('#') {
                continue;
            }

            // Extract identifiers and check if they're deprecated
            let identifiers = extract_identifiers(trimmed);
            for ident in identifiers {
                let search = store.search_nodes(&ident, 1).unwrap_or_default();
                for node in &search {
                    if node.name == ident {
                        // Check extra field for deprecated marker
                        if let Some(extra) = &node.extra {
                            if extra.contains("deprecated") || extra.contains("@deprecated") {
                                results.push(CheckResult {
                                    check_type: CheckType::Deprecated,
                                    severity: Severity::Warning,
                                    file_path: file_path.to_string(),
                                    line: Some(line_num as i64 + 1),
                                    message: format!(
                                        "'{}' is marked as deprecated",
                                        ident
                                    ),
                                    wrote_value: Some(ident.clone()),
                                    suggested_value: None,
                                    confidence: 0.7,
                                });
                            }
                        }
                    }
                }
            }
        }

        results
    }
}

fn extract_identifiers(line: &str) -> Vec<String> {
    let mut identifiers = Vec::new();
    let mut current = String::new();

    for ch in line.chars() {
        if ch.is_alphanumeric() || ch == '_' {
            current.push(ch);
        } else {
            if !current.is_empty() && current.chars().next().unwrap().is_alphabetic() && current.len() > 2 {
                identifiers.push(current.clone());
            }
            current.clear();
        }
    }
    if !current.is_empty() && current.chars().next().unwrap().is_alphabetic() && current.len() > 2 {
        identifiers.push(current);
    }

    identifiers
}
