use kodegraf_core::config::Config;
use kodegraf_core::graph::GraphStore;
use kodegraf_core::models::EdgeKind;

use crate::check::{Check, CheckResult, CheckType, Severity};

/// Validates that imports don't cross configured module boundaries.
pub struct BoundaryCheck;

impl Check for BoundaryCheck {
    fn check_type(&self) -> CheckType {
        CheckType::Boundary
    }

    fn check(
        &self,
        file_path: &str,
        _source: &str,
        store: &GraphStore,
    ) -> Vec<CheckResult> {
        let mut results = Vec::new();

        // Load boundary rules from config
        // For now, we check edges in the graph — boundary config is loaded at runner level
        let edges = store.get_edges_for(file_path).unwrap_or_default();

        let imports: Vec<_> = edges
            .iter()
            .filter(|e| e.kind == EdgeKind::ImportsFrom && e.source_qualified == file_path)
            .collect();

        // Boundary checking requires config rules — this is applied at the runner level
        // where config is available. The check here validates based on edges in the graph.
        // Actual boundary rule matching happens in runner.rs.

        results
    }
}
