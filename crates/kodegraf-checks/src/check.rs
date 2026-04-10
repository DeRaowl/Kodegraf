use serde::{Deserialize, Serialize};

use kodegraf_core::graph::GraphStore;

/// Severity of a check finding.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Info,
    Warning,
    Error,
}

impl Severity {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Info => "info",
            Self::Warning => "warning",
            Self::Error => "error",
        }
    }

    pub fn from_str(s: &str) -> Option<Self> {
        match s.to_lowercase().as_str() {
            "info" => Some(Self::Info),
            "warning" => Some(Self::Warning),
            "error" => Some(Self::Error),
            _ => None,
        }
    }
}

/// The type of check that produced a result.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum CheckType {
    ImportExists,
    ExportExists,
    FnExists,
    FnSignature,
    EnumValue,
    TypeField,
    ColumnExists,
    ModelField,
    Boundary,
    Deprecated,
    RouteExists,
    TestExists,
}

impl CheckType {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::ImportExists => "import-exists",
            Self::ExportExists => "export-exists",
            Self::FnExists => "fn-exists",
            Self::FnSignature => "fn-signature",
            Self::EnumValue => "enum-value",
            Self::TypeField => "type-field",
            Self::ColumnExists => "column-exists",
            Self::ModelField => "model-field",
            Self::Boundary => "boundary",
            Self::Deprecated => "deprecated",
            Self::RouteExists => "route-exists",
            Self::TestExists => "test-exists",
        }
    }
}

/// A single finding from a DiffGuard check.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CheckResult {
    pub check_type: CheckType,
    pub severity: Severity,
    pub file_path: String,
    pub line: Option<i64>,
    pub message: String,
    /// The value the AI wrote (e.g., the hallucinated name).
    pub wrote_value: Option<String>,
    /// The suggested correct value (e.g., "Did you mean X?").
    pub suggested_value: Option<String>,
    /// Confidence score 0.0-1.0. Higher = more certain this is a real error.
    pub confidence: f64,
}

/// Trait that all check implementations must satisfy.
pub trait Check {
    /// Run this check against a file's content and the graph.
    fn check(
        &self,
        file_path: &str,
        source: &str,
        store: &GraphStore,
    ) -> Vec<CheckResult>;

    /// The type of check this implements.
    fn check_type(&self) -> CheckType;
}
