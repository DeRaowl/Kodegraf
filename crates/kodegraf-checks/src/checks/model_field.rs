use kodegraf_core::graph::GraphStore;

use crate::check::{Check, CheckResult, CheckType, Severity};

/// Validates that ORM model field access matches known columns/associations.
/// Only fires when schema data exists (Rails, TypeScript ORM extractors).
pub struct ModelFieldCheck;

impl Check for ModelFieldCheck {
    fn check_type(&self) -> CheckType {
        CheckType::ModelField
    }

    fn check(
        &self,
        _file_path: &str,
        _source: &str,
        _store: &GraphStore,
    ) -> Vec<CheckResult> {
        // Schema-aware check — requires framework-specific extractors (R4).
        // Graceful no-op until Rails/TypeScript ORM extraction is implemented.
        Vec::new()
    }
}
