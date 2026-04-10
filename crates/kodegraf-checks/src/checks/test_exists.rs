use kodegraf_core::graph::GraphStore;

use crate::check::{Check, CheckResult, CheckType, Severity};

/// Warns when a modified source file has no corresponding test file in the graph.
pub struct TestExistsCheck;

impl Check for TestExistsCheck {
    fn check_type(&self) -> CheckType {
        CheckType::TestExists
    }

    fn check(
        &self,
        file_path: &str,
        _source: &str,
        store: &GraphStore,
    ) -> Vec<CheckResult> {
        let mut results = Vec::new();

        // Skip if this IS a test file
        if is_test_path(file_path) {
            return results;
        }

        // Generate possible test file patterns
        let test_patterns = generate_test_patterns(file_path);

        let has_test = test_patterns.iter().any(|pattern| {
            store
                .search_nodes(pattern, 1)
                .ok()
                .map_or(false, |r| !r.is_empty())
        });

        if !has_test {
            results.push(CheckResult {
                check_type: CheckType::TestExists,
                severity: Severity::Info,
                file_path: file_path.to_string(),
                line: None,
                message: format!(
                    "No test file found for '{}'. Expected patterns: {}",
                    file_path,
                    test_patterns.join(", ")
                ),
                wrote_value: None,
                suggested_value: None,
                confidence: 0.5,
            });
        }

        results
    }
}

fn is_test_path(path: &str) -> bool {
    let lower = path.to_lowercase();
    lower.contains("test") || lower.contains("spec") || lower.contains("__tests__")
}

/// Generate common test file name patterns for a source file.
fn generate_test_patterns(source_path: &str) -> Vec<String> {
    let base = source_path
        .rsplit('/')
        .next()
        .unwrap_or(source_path);

    let stem = base
        .rsplit('.')
        .last()
        .unwrap_or(base);

    vec![
        format!("{}.test", stem),
        format!("{}.spec", stem),
        format!("test_{}", stem),
        format!("{}_test", stem),
        format!("{}_spec", stem),
    ]
}
