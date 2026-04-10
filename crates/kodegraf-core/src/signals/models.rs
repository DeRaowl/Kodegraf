use serde::{Deserialize, Serialize};

/// A single signal recorded from a DiffGuard check run.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Signal {
    pub id: i64,
    pub timestamp: String,
    pub session_id: String,
    pub file_path: String,
    pub check_type: String,
    pub severity: String,
    pub wrote_value: Option<String>,
    pub actual_value: Option<String>,
    pub self_corrected: bool,
    pub extra: Option<String>,
}

/// A recurring failure pattern detected across sessions.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Pattern {
    pub check_type: String,
    pub region: String,
    pub symbol: Option<String>,
    pub wrote_values: Vec<String>,
    pub actual_value: Option<String>,
    pub occurrence_count: usize,
    pub sessions_count: usize,
    pub last_seen: String,
    /// Impact score: occurrence_count * severity_weight
    pub impact_score: f64,
}

/// A generated rule for CLAUDE.md.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Rule {
    pub id: i64,
    pub check_type: String,
    pub region: Option<String>,
    pub symbol: Option<String>,
    pub rule_text: String,
    pub occurrence_count: i64,
    pub sessions_count: i64,
    pub last_hit: Option<String>,
    pub created_at: String,
    pub active: bool,
}

/// Summary for the insights dashboard.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InsightsSummary {
    pub total_signals: i64,
    pub total_sessions: i64,
    pub total_errors: i64,
    pub total_warnings: i64,
    pub self_correction_rate: f64,
    pub top_failure_patterns: Vec<Pattern>,
    pub active_rules: Vec<Rule>,
    pub check_type_breakdown: Vec<CheckTypeCount>,
    pub recent_trend: TrendComparison,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CheckTypeCount {
    pub check_type: String,
    pub count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrendComparison {
    pub current_period_errors: i64,
    pub previous_period_errors: i64,
    pub direction: String, // "improving", "worsening", "stable"
}
