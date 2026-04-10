use kodegraf_core::graph::GraphStore;

use crate::check::{Check, CheckResult, CheckType, Severity};
use crate::fuzzy::suggest;

/// Validates that database column references match the schema graph.
/// Only fires when schema data exists (Rails, TypeScript ORM extractors).
pub struct ColumnExistsCheck;

impl Check for ColumnExistsCheck {
    fn check_type(&self) -> CheckType {
        CheckType::ColumnExists
    }

    fn check(
        &self,
        _file_path: &str,
        _source: &str,
        _store: &GraphStore,
    ) -> Vec<CheckResult> {
        // Schema-aware check — requires framework-specific extractors (R4).
        // Graceful no-op until Rails/TypeScript schema extraction is implemented.
        // In the future, this will:
        // 1. Detect column references (e.g., `user.status`, `add_column :users, :status`)
        // 2. Look up the table in the graph
        // 3. Check if the column name exists
        // 4. Suggest the correct name via fuzzy matching
        Vec::new()
    }
}
