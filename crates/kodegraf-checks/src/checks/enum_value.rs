use kodegraf_core::graph::GraphStore;
use kodegraf_core::models::NodeKind;

use crate::check::{Check, CheckResult, CheckType, Severity};
use crate::fuzzy::suggest;

/// Validates that enum member access references valid values.
pub struct EnumValueCheck;

impl Check for EnumValueCheck {
    fn check_type(&self) -> CheckType {
        CheckType::EnumValue
    }

    fn check(
        &self,
        file_path: &str,
        source: &str,
        store: &GraphStore,
    ) -> Vec<CheckResult> {
        let mut results = Vec::new();

        for (line_num, line) in source.lines().enumerate() {
            let accesses = extract_enum_access(line);
            for (enum_name, member_name) in accesses {
                // Find the enum in the graph
                let search = store.search_nodes(&enum_name, 5).unwrap_or_default();
                let enum_node = search.iter().find(|n| {
                    n.name == enum_name && n.kind == NodeKind::Enum
                });

                if let Some(enum_node) = enum_node {
                    // Get enum members (stored as children in the graph)
                    let members = get_enum_members(store, &enum_node.qualified_name);

                    if !members.is_empty() && !members.contains(&member_name) {
                        let suggestion = suggest(&member_name, &members, 3);

                        results.push(CheckResult {
                            check_type: CheckType::EnumValue,
                            severity: Severity::Error,
                            file_path: file_path.to_string(),
                            line: Some(line_num as i64 + 1),
                            message: format!(
                                "'{}' is not a valid member of enum '{}'. Valid values: {}",
                                member_name,
                                enum_name,
                                members.join(", ")
                            ),
                            wrote_value: Some(member_name),
                            suggested_value: suggestion,
                            confidence: 0.9,
                        });
                    }
                }
            }
        }

        results
    }
}

/// Extract enum member access patterns like `EnumName.MEMBER` or `EnumName::MEMBER`.
fn extract_enum_access(line: &str) -> Vec<(String, String)> {
    let mut accesses = Vec::new();
    let trimmed = line.trim();

    if trimmed.starts_with("//") || trimmed.starts_with('#') {
        return accesses;
    }

    // Pattern: CapitalizedName.MEMBER or CapitalizedName::MEMBER
    let chars: Vec<char> = trimmed.chars().collect();
    let mut i = 0;

    while i < chars.len() {
        // Look for . or :: access on PascalCase names
        if (chars[i] == '.' || (chars[i] == ':' && i + 1 < chars.len() && chars[i + 1] == ':'))
            && i > 0
        {
            // Walk back for the enum name (PascalCase)
            let mut start = i;
            while start > 0 && (chars[start - 1].is_alphanumeric() || chars[start - 1] == '_') {
                start -= 1;
            }
            let name: String = chars[start..i].iter().collect();

            // Only consider PascalCase names as potential enums
            if !name.is_empty() && name.chars().next().unwrap().is_uppercase() {
                let member_start = if chars[i] == ':' { i + 2 } else { i + 1 };
                let mut member_end = member_start;
                while member_end < chars.len()
                    && (chars[member_end].is_alphanumeric() || chars[member_end] == '_')
                {
                    member_end += 1;
                }
                if member_end > member_start {
                    let member: String = chars[member_start..member_end].iter().collect();
                    accesses.push((name, member));
                }
            }
        }
        i += 1;
    }

    accesses
}

/// Get enum member names from the graph (children of the enum node).
fn get_enum_members(store: &GraphStore, enum_qualified_name: &str) -> Vec<String> {
    // Enum members are stored as nodes with parent_name pointing to the enum
    store
        .connection()
        .prepare(
            "SELECT name FROM nodes WHERE parent_name IS NOT NULL \
             AND qualified_name LIKE ?1 || '.%' \
             AND kind IN ('constant', 'function')",
        )
        .ok()
        .and_then(|mut stmt| {
            stmt.query_map(
                rusqlite::params![enum_qualified_name],
                |row| row.get::<_, String>(0),
            )
            .ok()
            .map(|rows| rows.filter_map(|r| r.ok()).collect())
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extract_dot_access() {
        let accesses = extract_enum_access("const role = UserRole.ADMIN");
        assert_eq!(accesses.len(), 1);
        assert_eq!(accesses[0], ("UserRole".to_string(), "ADMIN".to_string()));
    }

    #[test]
    fn extract_rust_enum_access() {
        let accesses = extract_enum_access("let status = BuildState::Processing;");
        assert_eq!(accesses.len(), 1);
        assert_eq!(accesses[0], ("BuildState".to_string(), "Processing".to_string()));
    }

    #[test]
    fn skip_lowercase_names() {
        // lowercase.member shouldn't be treated as enum access
        let accesses = extract_enum_access("const x = config.timeout");
        assert!(accesses.is_empty());
    }

    #[test]
    fn skip_comments() {
        let accesses = extract_enum_access("// UserRole.ADMIN");
        assert!(accesses.is_empty());
    }

    #[test]
    fn multiple_accesses_on_one_line() {
        let accesses = extract_enum_access("if (role === Role.ADMIN || status === Status.ACTIVE)");
        assert_eq!(accesses.len(), 2);
    }
}
