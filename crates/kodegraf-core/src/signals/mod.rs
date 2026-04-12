pub mod analyzer;
pub mod models;
pub mod rules;
pub mod store;

pub use analyzer::detect_patterns;
pub use models::{InsightsSummary, Pattern, Rule, Signal};
pub use rules::{generate_rules, write_rules_to_claude_md};
pub use store::SignalStore;
