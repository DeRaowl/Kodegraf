use kodegraf_core::graph::GraphStore;
use kodegraf_core::models::NodeKind;

use crate::check::{Check, CheckResult, CheckType, Severity};
use crate::fuzzy::suggest;

/// Validates that field/property access on types references fields that exist.
pub struct TypeFieldCheck;

impl Check for TypeFieldCheck {
    fn check_type(&self) -> CheckType {
        CheckType::TypeField
    }

    fn check(&self, file_path: &str, source: &str, store: &GraphStore) -> Vec<CheckResult> {
        let mut results = Vec::new();

        for (line_num, line) in source.lines().enumerate() {
            let trimmed = line.trim();
            if trimmed.starts_with("//") || trimmed.starts_with('#') {
                continue;
            }

            // Look for TypeName.field or variable.field patterns
            // This is a simplified heuristic — real implementation would use AST
            let accesses = extract_field_access(trimmed);
            for (type_name, field_name) in accesses {
                // Find the type in the graph
                let search = store.search_nodes(&type_name, 3).unwrap_or_default();
                let type_node = search.iter().find(|n| {
                    n.name == type_name && (n.kind == NodeKind::Type || n.kind == NodeKind::Class)
                });

                if let Some(type_node) = type_node {
                    let fields = get_type_fields(store, &type_node.qualified_name);
                    if !fields.is_empty() && !fields.contains(&field_name) {
                        let suggestion = suggest(&field_name, &fields, 3);
                        results.push(CheckResult {
                            check_type: CheckType::TypeField,
                            severity: Severity::Error,
                            file_path: file_path.to_string(),
                            line: Some(line_num as i64 + 1),
                            message: format!(
                                "'{}' is not a known field of type '{}'. Known fields: {}",
                                field_name,
                                type_name,
                                fields.join(", ")
                            ),
                            wrote_value: Some(field_name),
                            suggested_value: suggestion,
                            confidence: 0.75,
                        });
                    }
                }
            }
        }

        results
    }
}

fn extract_field_access(line: &str) -> Vec<(String, String)> {
    let mut accesses = Vec::new();
    let chars: Vec<char> = line.chars().collect();

    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '.' && i > 0 && i + 1 < chars.len() {
            let mut type_start = i;
            while type_start > 0
                && (chars[type_start - 1].is_alphanumeric() || chars[type_start - 1] == '_')
            {
                type_start -= 1;
            }
            let type_name: String = chars[type_start..i].iter().collect();

            let mut field_end = i + 1;
            while field_end < chars.len()
                && (chars[field_end].is_alphanumeric() || chars[field_end] == '_')
            {
                field_end += 1;
            }
            let field_name: String = chars[i + 1..field_end].iter().collect();

            if !type_name.is_empty()
                && type_name.chars().next().unwrap().is_uppercase()
                && !field_name.is_empty()
                && field_name.chars().next().unwrap().is_lowercase()
            {
                accesses.push((type_name, field_name));
            }
        }
        i += 1;
    }

    accesses
}

fn get_type_fields(store: &GraphStore, type_qn: &str) -> Vec<String> {
    store
        .connection()
        .prepare("SELECT name FROM nodes WHERE parent_name IS NOT NULL AND qualified_name LIKE ?1 || '.%'")
        .ok()
        .and_then(|mut stmt| {
            stmt.query_map(rusqlite::params![type_qn], |row| row.get::<_, String>(0))
                .ok()
                .map(|rows| rows.filter_map(|r| r.ok()).collect())
        })
        .unwrap_or_default()
}
