use kodegraf_core::graph::GraphStore;

use crate::check::{Check, CheckResult, CheckType, Severity};
use crate::fuzzy::suggest;

/// Validates that function calls reference functions that exist in the graph.
pub struct FnExistsCheck;

impl Check for FnExistsCheck {
    fn check_type(&self) -> CheckType {
        CheckType::FnExists
    }

    fn check(&self, file_path: &str, source: &str, store: &GraphStore) -> Vec<CheckResult> {
        let mut results = Vec::new();

        // Extract function calls from the source and check against graph
        for (line_num, line) in source.lines().enumerate() {
            let calls = extract_function_calls(line);
            for call_name in calls {
                // Skip common built-in functions
                if is_builtin(&call_name) {
                    continue;
                }

                // Search for this function in the graph — check ALL callable kinds
                // (Function, Class, Constant — createAsyncThunk/createSlice produce Constants)
                let search_results = store.search_nodes(&call_name, 5).unwrap_or_default();
                let exists = search_results.iter().any(|n| {
                    n.name == call_name
                        && matches!(
                            n.kind,
                            kodegraf_core::models::NodeKind::Function
                                | kodegraf_core::models::NodeKind::Class
                                | kodegraf_core::models::NodeKind::Constant
                        )
                });

                if !exists && !search_results.is_empty() {
                    // Function not found but similar names exist — suggest
                    let candidates: Vec<String> = search_results
                        .iter()
                        .filter(|n| {
                            matches!(
                                n.kind,
                                kodegraf_core::models::NodeKind::Function
                                    | kodegraf_core::models::NodeKind::Class
                                    | kodegraf_core::models::NodeKind::Constant
                            )
                        })
                        .map(|n| n.name.clone())
                        .collect();

                    let suggestion = suggest(&call_name, &candidates, 3);

                    if suggestion.is_some() {
                        results.push(CheckResult {
                            check_type: CheckType::FnExists,
                            severity: Severity::Warning,
                            file_path: file_path.to_string(),
                            line: Some(line_num as i64 + 1),
                            message: format!("Function '{}' not found in the graph", call_name),
                            wrote_value: Some(call_name),
                            suggested_value: suggestion,
                            confidence: 0.7,
                        });
                    }
                }
            }
        }

        results
    }
}

/// Extract potential function call names from a line of code.
fn extract_function_calls(line: &str) -> Vec<String> {
    let mut calls = Vec::new();
    let trimmed = line.trim();

    // Skip comments and strings
    if trimmed.starts_with("//") || trimmed.starts_with('#') || trimmed.starts_with("/*") {
        return calls;
    }

    // Find patterns like: identifier( or identifier.method(
    let chars: Vec<char> = trimmed.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '(' && i > 0 {
            // Walk back to find the function name
            let end = i;
            let mut start = i;
            while start > 0 && (chars[start - 1].is_alphanumeric() || chars[start - 1] == '_') {
                start -= 1;
            }
            if start < end {
                let name: String = chars[start..end].iter().collect();
                if !name.is_empty() && name.chars().next().unwrap().is_alphabetic() {
                    calls.push(name);
                }
            }
        }
        i += 1;
    }

    calls
}

fn is_builtin(name: &str) -> bool {
    // Language keywords and constructs
    if matches!(
        name,
        "print"
            | "println"
            | "console"
            | "log"
            | "require"
            | "import"
            | "if"
            | "for"
            | "while"
            | "switch"
            | "match"
            | "return"
            | "new"
            | "delete"
            | "typeof"
            | "instanceof"
            | "super"
            | "self"
            | "this"
            | "len"
            | "range"
            | "enumerate"
            | "zip"
            | "str"
            | "int"
            | "float"
            | "bool"
            | "list"
            | "dict"
            | "set"
            | "tuple"
            | "Some"
            | "None"
            | "Ok"
            | "Err"
            | "Vec"
            | "Box"
            | "Arc"
            | "Rc"
            | "String"
            | "HashMap"
            | "HashSet"
            | "format"
            | "panic"
            | "assert"
    ) {
        return true;
    }

    // React hooks and common library functions — these come from npm packages,
    // not the user's codebase
    if name.starts_with("use")
        && name.len() > 3
        && name.chars().nth(3).map_or(false, |c| c.is_uppercase())
    {
        // React hooks pattern: useState, useEffect, useCallback, useDispatch, useSelector, etc.
        return true;
    }

    // Common JS/TS standard library and framework functions
    matches!(
        name,
        "setTimeout"
            | "setInterval"
            | "clearTimeout"
            | "clearInterval"
            | "Promise"
            | "fetch"
            | "JSON"
            | "Math"
            | "Date"
            | "Error"
            | "Map"
            | "Set"
            | "Array"
            | "Object"
            | "Number"
            | "Boolean"
            | "RegExp"
            | "Symbol"
            | "parseInt"
            | "parseFloat"
            | "isNaN"
            | "isFinite"
            | "encodeURIComponent"
            | "decodeURIComponent"
            | "encodeURI"
            | "decodeURI"
            | "describe"
            | "it"
            | "test"
            | "expect"
            | "beforeEach"
            | "afterEach"
            | "beforeAll"
            | "afterAll"
            | "vi"
            | "jest"
            | "mock"
            | "fn"
            | "dispatch"
            | "navigate"
            | "render"
            | "screen"
            | "fireEvent"
            | "waitFor"
            | "createElement"
            | "createContext"
            | "forwardRef"
            | "memo"
            | "lazy"
            | "createSlice"
            | "createAsyncThunk"
            | "createApi"
            | "configureStore"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extract_simple_calls() {
        let calls = extract_function_calls("verify(token)");
        assert!(calls.contains(&"verify".to_string()));
    }

    #[test]
    fn extract_chained_calls() {
        let calls = extract_function_calls("user.getName()");
        assert!(calls.contains(&"getName".to_string()));
    }

    #[test]
    fn skip_comments() {
        let calls = extract_function_calls("// verify(token)");
        assert!(calls.is_empty());
    }

    #[test]
    fn builtins_are_recognized() {
        assert!(is_builtin("print"));
        assert!(is_builtin("console"));
        assert!(!is_builtin("verifyToken"));
    }
}
