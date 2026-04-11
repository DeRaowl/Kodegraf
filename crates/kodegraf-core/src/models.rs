use serde::{Deserialize, Serialize};

/// The kind of structural node in the graph.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NodeKind {
    File,
    Class,
    Function,
    Type,
    Enum,
    Constant,
    Test,
}

impl NodeKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::File => "file",
            Self::Class => "class",
            Self::Function => "function",
            Self::Type => "type",
            Self::Enum => "enum",
            Self::Constant => "constant",
            Self::Test => "test",
        }
    }

    pub fn from_str(s: &str) -> Option<Self> {
        match s {
            "file" => Some(Self::File),
            "class" => Some(Self::Class),
            "function" => Some(Self::Function),
            "type" => Some(Self::Type),
            "enum" => Some(Self::Enum),
            "constant" => Some(Self::Constant),
            "test" => Some(Self::Test),
            _ => None,
        }
    }
}

/// The kind of edge (relationship) between nodes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EdgeKind {
    Calls,
    ImportsFrom,
    Inherits,
    Implements,
    Contains,
    TestedBy,
    DependsOn,
}

impl EdgeKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Calls => "calls",
            Self::ImportsFrom => "imports_from",
            Self::Inherits => "inherits",
            Self::Implements => "implements",
            Self::Contains => "contains",
            Self::TestedBy => "tested_by",
            Self::DependsOn => "depends_on",
        }
    }

    pub fn from_str(s: &str) -> Option<Self> {
        match s {
            "calls" => Some(Self::Calls),
            "imports_from" => Some(Self::ImportsFrom),
            "inherits" => Some(Self::Inherits),
            "implements" => Some(Self::Implements),
            "contains" => Some(Self::Contains),
            "tested_by" => Some(Self::TestedBy),
            "depends_on" => Some(Self::DependsOn),
            _ => None,
        }
    }
}

/// A structural node in the knowledge graph.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GraphNode {
    pub id: i64,
    pub kind: NodeKind,
    pub name: String,
    pub qualified_name: String,
    /// Repo-relative file path (never absolute).
    pub file_path: String,
    pub line_start: Option<i64>,
    pub line_end: Option<i64>,
    pub language: Option<String>,
    pub parent_name: Option<String>,
    pub params: Option<String>,
    pub return_type: Option<String>,
    pub is_test: bool,
    pub file_hash: Option<String>,
    pub signature: Option<String>,
    pub extra: Option<String>,
}

/// A relationship edge between two nodes.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GraphEdge {
    pub id: i64,
    pub kind: EdgeKind,
    pub source_qualified: String,
    pub target_qualified: String,
    pub file_path: Option<String>,
    pub line: Option<i64>,
    pub extra: Option<String>,
}

/// Summary statistics for the graph.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GraphStats {
    pub total_nodes: i64,
    pub total_edges: i64,
    pub files: i64,
    pub functions: i64,
    pub classes: i64,
    pub types: i64,
    pub enums: i64,
    pub tests: i64,
    pub languages: Vec<String>,
    pub last_built: Option<String>,
    pub git_ref: Option<String>,
}

/// Result of a blast-radius analysis.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImpactResult {
    pub changed_nodes: Vec<GraphNode>,
    pub impacted_nodes: Vec<GraphNode>,
    pub impacted_files: Vec<String>,
    pub edges: Vec<GraphEdge>,
    pub truncated: bool,
    pub total_impacted: usize,
}
