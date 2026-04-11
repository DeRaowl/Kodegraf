pub mod models;
pub mod store;
pub mod analyzer;
pub mod rules;

pub use models::{Signal, Pattern, Rule, InsightsSummary};
pub use store::SignalStore;
pub use analyzer::detect_patterns;
pub use rules::{generate_rules, write_rules_to_claude_md};
