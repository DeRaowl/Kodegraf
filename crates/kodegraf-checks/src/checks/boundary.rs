use kodegraf_core::graph::GraphStore;

use crate::check::{Check, CheckResult, CheckType};

/// Validates that imports don't cross configured module boundaries.
pub struct BoundaryCheck;

impl Check for BoundaryCheck {
    fn check_type(&self) -> CheckType {
        CheckType::Boundary
    }

    fn check(
        &self,
        _file_path: &str,
        _source: &str,
        _store: &GraphStore,
    ) -> Vec<CheckResult> {
        // Boundary checking requires config rules — this is applied at the runner level
        // where config is available. Actual boundary rule matching happens in runner.rs.
        Vec::new()
    }
}
