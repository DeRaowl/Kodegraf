use crate::check::{CheckResult, Severity};

/// Format check results as colored terminal output.
pub fn format_results(results: &[CheckResult]) -> String {
    if results.is_empty() {
        return "All checks passed.".to_string();
    }

    let mut output = String::new();
    let error_count = results
        .iter()
        .filter(|r| r.severity == Severity::Error)
        .count();
    let warning_count = results
        .iter()
        .filter(|r| r.severity == Severity::Warning)
        .count();
    let info_count = results
        .iter()
        .filter(|r| r.severity == Severity::Info)
        .count();

    output.push_str(&format!(
        "DiffGuard: {} error(s), {} warning(s), {} info\n\n",
        error_count, warning_count, info_count
    ));

    for result in results {
        let icon = match result.severity {
            Severity::Error => "ERROR",
            Severity::Warning => "WARN ",
            Severity::Info => "INFO ",
        };

        let location = match result.line {
            Some(line) => format!("{}:{}", result.file_path, line),
            None => result.file_path.clone(),
        };

        output.push_str(&format!("  [{}] {} ({})\n", icon, result.message, location,));

        if let Some(wrote) = &result.wrote_value {
            output.push_str(&format!("         wrote: {}\n", wrote));
        }
        if let Some(suggested) = &result.suggested_value {
            output.push_str(&format!("         did you mean: {}\n", suggested));
        }
        output.push('\n');
    }

    output
}

/// Format check results as JSON (for hooks and programmatic consumption).
pub fn format_results_json(results: &[CheckResult]) -> String {
    serde_json::to_string_pretty(results).unwrap_or_else(|_| "[]".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::check::CheckType;

    #[test]
    fn format_empty_results() {
        let output = format_results(&[]);
        assert_eq!(output, "All checks passed.");
    }

    #[test]
    fn format_with_errors() {
        let results = vec![CheckResult {
            check_type: CheckType::ImportExists,
            severity: Severity::Error,
            file_path: "src/main.ts".to_string(),
            line: Some(5),
            message: "Import './auth' does not resolve".to_string(),
            wrote_value: Some("./auth".to_string()),
            suggested_value: Some("./authentication".to_string()),
            confidence: 0.85,
        }];

        let output = format_results(&results);
        assert!(output.contains("ERROR"));
        assert!(output.contains("Import './auth' does not resolve"));
        assert!(output.contains("did you mean: ./authentication"));
    }

    #[test]
    fn format_json_is_valid() {
        let results = vec![CheckResult {
            check_type: CheckType::EnumValue,
            severity: Severity::Error,
            file_path: "src/user.ts".to_string(),
            line: Some(10),
            message: "SUPERUSER is not a valid value".to_string(),
            wrote_value: Some("SUPERUSER".to_string()),
            suggested_value: Some("ADMIN".to_string()),
            confidence: 0.9,
        }];

        let json = format_results_json(&results);
        let parsed: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert!(parsed.is_array());
        assert_eq!(parsed.as_array().unwrap().len(), 1);
    }
}
