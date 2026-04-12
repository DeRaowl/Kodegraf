use kodegraf_core::graph::GraphStore;

use crate::check::{Check, CheckResult, CheckType, Severity};

/// Validates that function calls pass the correct number of arguments.
pub struct FnSignatureCheck;

impl Check for FnSignatureCheck {
    fn check_type(&self) -> CheckType {
        CheckType::FnSignature
    }

    fn check(&self, file_path: &str, source: &str, store: &GraphStore) -> Vec<CheckResult> {
        let mut results = Vec::new();

        // Build import map for scoping: which file does each imported name come from?
        let import_sources = build_import_source_map(source);

        for (line_num, line) in source.lines().enumerate() {
            let calls = extract_calls_with_args(line);
            for (fn_name, arg_count) in calls {
                // Look up the function in the graph
                let search = store.search_nodes(&fn_name, 10).unwrap_or_default();

                // Scope to the file the function was imported from (if we know it)
                let func = if let Some(import_file) = import_sources.get(&fn_name) {
                    // Prefer the definition from the imported file
                    search
                        .iter()
                        .find(|n| {
                            n.name == fn_name
                                && matches!(
                                    n.kind,
                                    kodegraf_core::models::NodeKind::Function
                                        | kodegraf_core::models::NodeKind::Constant
                                )
                                && n.file_path.contains(import_file)
                        })
                        .or_else(|| {
                            search.iter().find(|n| {
                                n.name == fn_name
                                    && matches!(
                                        n.kind,
                                        kodegraf_core::models::NodeKind::Function
                                            | kodegraf_core::models::NodeKind::Constant
                                    )
                            })
                        })
                } else {
                    // No import context — prefer same-file, then any match
                    search
                        .iter()
                        .find(|n| {
                            n.name == fn_name
                                && matches!(
                                    n.kind,
                                    kodegraf_core::models::NodeKind::Function
                                        | kodegraf_core::models::NodeKind::Constant
                                )
                                && n.file_path == file_path
                        })
                        .or_else(|| {
                            search.iter().find(|n| {
                                n.name == fn_name
                                    && matches!(
                                        n.kind,
                                        kodegraf_core::models::NodeKind::Function
                                            | kodegraf_core::models::NodeKind::Constant
                                    )
                            })
                        })
                };

                if let Some(func) = func {
                    if let Some(params_str) = &func.params {
                        let expected = count_params(params_str);
                        if expected > 0 && arg_count != expected {
                            results.push(CheckResult {
                                check_type: CheckType::FnSignature,
                                severity: Severity::Error,
                                file_path: file_path.to_string(),
                                line: Some(line_num as i64 + 1),
                                message: format!(
                                    "'{}' expects {} argument(s) but was called with {}",
                                    fn_name, expected, arg_count
                                ),
                                wrote_value: Some(format!("{} args", arg_count)),
                                suggested_value: Some(format!(
                                    "{} args ({})",
                                    expected, params_str
                                )),
                                confidence: 0.8,
                            });
                        }
                    }
                }
            }
        }

        results
    }
}

/// Extract function calls with their argument counts.
fn extract_calls_with_args(line: &str) -> Vec<(String, usize)> {
    let mut calls = Vec::new();
    let trimmed = line.trim();

    if trimmed.starts_with("//") || trimmed.starts_with('#') {
        return calls;
    }

    let chars: Vec<char> = trimmed.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '(' && i > 0 {
            // Extract function name
            let mut start = i;
            while start > 0 && (chars[start - 1].is_alphanumeric() || chars[start - 1] == '_') {
                start -= 1;
            }
            let name: String = chars[start..i].iter().collect();

            if !name.is_empty() && name.chars().next().unwrap().is_alphabetic() {
                // Count arguments by finding matching close paren
                if let Some(arg_count) = count_call_args(&chars, i) {
                    calls.push((name, arg_count));
                }
            }
        }
        i += 1;
    }

    calls
}

/// Count arguments in a function call starting at the open paren.
fn count_call_args(chars: &[char], open_paren: usize) -> Option<usize> {
    let mut depth = 0;
    let mut count = 0;
    let mut has_content = false;

    for i in open_paren..chars.len() {
        match chars[i] {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => {
                depth -= 1;
                if depth == 0 {
                    return Some(if has_content { count + 1 } else { 0 });
                }
            }
            ',' if depth == 1 => count += 1,
            c if depth == 1 && !c.is_whitespace() => has_content = true,
            _ => {}
        }
    }

    None // Unmatched parens
}

/// Count parameters in a parameter string (e.g., "name: string, age: number").
fn count_params(params: &str) -> usize {
    let trimmed = params.trim();
    if trimmed.is_empty() {
        return 0;
    }

    // Filter out 'self' parameter (Python/Rust)
    let parts: Vec<&str> = trimmed.split(',').collect();
    parts
        .iter()
        .filter(|p| {
            let p = p.trim();
            p != "self" && p != "&self" && p != "&mut self" && p != "cls"
        })
        .count()
}

/// Build a map of imported names to their source module path.
/// Used to scope fn-signature checks to the correct file.
fn build_import_source_map(source: &str) -> std::collections::HashMap<String, String> {
    let mut map = std::collections::HashMap::new();

    for line in source.lines() {
        let trimmed = line.trim();

        // JS/TS: import { A, B } from './module'
        if trimmed.contains("from ") && trimmed.contains('{') {
            if let (Some(brace_start), Some(brace_end)) = (trimmed.find('{'), trimmed.find('}')) {
                let names: Vec<String> = trimmed[brace_start + 1..brace_end]
                    .split(',')
                    .map(|s| {
                        let s = s.trim();
                        // Handle "A as B" — use the local alias
                        s.split(" as ").last().unwrap_or(s).trim().to_string()
                    })
                    .filter(|s| !s.is_empty())
                    .collect();

                if let Some(from_idx) = trimmed.rfind("from ") {
                    let module = trimmed[from_idx + 5..]
                        .trim()
                        .trim_end_matches(';')
                        .trim_matches(|c| c == '\'' || c == '"');
                    for name in names {
                        map.insert(name, module.to_string());
                    }
                }
            }
        }

        // Python: from X import A, B
        if trimmed.starts_with("from ") && trimmed.contains(" import ") {
            let parts: Vec<&str> = trimmed.splitn(2, " import ").collect();
            if parts.len() == 2 {
                let module = parts[0].strip_prefix("from ").unwrap_or("").trim();
                let names: Vec<String> = parts[1]
                    .split(',')
                    .map(|s| {
                        s.trim()
                            .split(" as ")
                            .last()
                            .unwrap_or("")
                            .trim()
                            .to_string()
                    })
                    .filter(|s| !s.is_empty())
                    .collect();
                for name in names {
                    map.insert(name, module.to_string());
                }
            }
        }
    }

    map
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn count_params_basic() {
        assert_eq!(count_params("name: string, age: number"), 2);
        assert_eq!(count_params("token"), 1);
        assert_eq!(count_params(""), 0);
    }

    #[test]
    fn count_params_excludes_self() {
        assert_eq!(count_params("self, name"), 1);
        assert_eq!(count_params("&self, name: String"), 1);
        assert_eq!(count_params("self"), 0);
    }

    #[test]
    fn extract_calls_simple() {
        let calls = extract_calls_with_args("verify(token)");
        assert_eq!(calls, vec![("verify".to_string(), 1)]);
    }

    #[test]
    fn extract_calls_multiple_args() {
        let calls = extract_calls_with_args("create(name, age, email)");
        assert_eq!(calls, vec![("create".to_string(), 3)]);
    }

    #[test]
    fn extract_calls_no_args() {
        let calls = extract_calls_with_args("getAll()");
        assert_eq!(calls, vec![("getAll".to_string(), 0)]);
    }

    #[test]
    fn extract_calls_nested() {
        let calls = extract_calls_with_args("outer(inner(x), y)");
        // Should detect both outer(2 args) and inner(1 arg)
        assert!(calls
            .iter()
            .any(|(name, count)| name == "outer" && *count == 2));
        assert!(calls
            .iter()
            .any(|(name, count)| name == "inner" && *count == 1));
    }
}
