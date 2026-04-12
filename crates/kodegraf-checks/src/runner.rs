use kodegraf_core::graph::GraphStore;

use crate::check::{CheckResult, Severity};
use crate::checks::all_checks;

/// Run all registered checks against a file and return results.
/// Filters by severity configuration (checks set to "off" are skipped).
pub fn run_all_checks(
    file_path: &str,
    source: &str,
    store: &GraphStore,
    severity_overrides: &std::collections::HashMap<String, String>,
) -> Vec<CheckResult> {
    let checks = all_checks();
    let mut all_results = Vec::new();

    for check in &checks {
        let check_name = check.check_type().as_str();

        // Skip if check is configured as "off"
        if let Some(severity) = severity_overrides.get(check_name) {
            if severity == "off" {
                continue;
            }
        }

        let mut results = check.check(file_path, source, store);

        // Override severity if configured
        if let Some(severity_str) = severity_overrides.get(check_name) {
            if let Some(severity) = Severity::from_str(severity_str) {
                for result in &mut results {
                    result.severity = severity;
                }
            }
        }

        all_results.extend(results);
    }

    // Sort by severity (errors first) then by line number
    all_results.sort_by(|a, b| {
        b.severity
            .cmp(&a.severity)
            .then_with(|| a.line.cmp(&b.line))
    });

    all_results
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[test]
    fn run_checks_on_empty_file_returns_no_errors() {
        let store = GraphStore::open_in_memory().unwrap();
        let results = run_all_checks("test.ts", "", &store, &HashMap::new());
        // Empty file should not produce errors (only possible test-exists info)
        let errors: Vec<_> = results
            .iter()
            .filter(|r| r.severity == Severity::Error)
            .collect();
        assert!(errors.is_empty());
    }

    #[test]
    fn off_severity_skips_check() {
        let store = GraphStore::open_in_memory().unwrap();
        let mut overrides = HashMap::new();
        overrides.insert("import-exists".to_string(), "off".to_string());

        let results = run_all_checks(
            "test.py",
            "from nonexistent import something",
            &store,
            &overrides,
        );

        // import-exists should be skipped
        let import_errors: Vec<_> = results
            .iter()
            .filter(|r| r.check_type == crate::check::CheckType::ImportExists)
            .collect();
        assert!(import_errors.is_empty());
    }
}
