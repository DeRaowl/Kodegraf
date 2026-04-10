use kodegraf_core::graph::GraphStore;

use crate::check::{Check, CheckResult, CheckType, Severity};

/// Validates that route/endpoint references match the route graph.
/// Requires framework-specific route extraction (Rails routes.rb, Express router, etc.).
pub struct RouteExistsCheck;

impl Check for RouteExistsCheck {
    fn check_type(&self) -> CheckType {
        CheckType::RouteExists
    }

    fn check(
        &self,
        _file_path: &str,
        _source: &str,
        _store: &GraphStore,
    ) -> Vec<CheckResult> {
        // Route-aware check — requires framework-specific extractors.
        // Graceful no-op until route extraction is implemented.
        Vec::new()
    }
}
