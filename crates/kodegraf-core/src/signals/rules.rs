use std::path::Path;

use anyhow::{Context, Result};

use super::models::{Pattern, Rule};

const RULES_START_MARKER: &str = "<!-- kodegraf:rules:start -->";
const RULES_END_MARKER: &str = "<!-- kodegraf:rules:end -->";
const MAX_RULES: usize = 15;

/// Generate Rule structs from detected patterns.
pub fn generate_rules(patterns: &[Pattern], max_rules: usize) -> Vec<Rule> {
    let limit = max_rules.min(MAX_RULES);

    patterns
        .iter()
        .take(limit)
        .map(|p| {
            let rule_text = format_rule_text(p);
            Rule {
                id: 0,
                check_type: p.check_type.clone(),
                region: Some(p.region.clone()),
                symbol: p.symbol.clone(),
                rule_text,
                occurrence_count: p.occurrence_count as i64,
                sessions_count: p.sessions_count as i64,
                last_hit: Some(p.last_seen.clone()),
                created_at: String::new(), // Set by DB
                active: true,
            }
        })
        .collect()
}

/// Format a single rule as a human-readable line for CLAUDE.md.
fn format_rule_text(pattern: &Pattern) -> String {
    let wrote = if pattern.wrote_values.is_empty() {
        "unknown".to_string()
    } else {
        pattern.wrote_values.join(", ")
    };

    match &pattern.actual_value {
        Some(actual) => format!(
            "- **{}** in `{}`: Use `{}` (not {}). Seen {} times across {} sessions.",
            pattern.check_type,
            pattern.region,
            actual,
            wrote,
            pattern.occurrence_count,
            pattern.sessions_count,
        ),
        None => format!(
            "- **{}** in `{}`: Avoid `{}`. Seen {} times across {} sessions.",
            pattern.check_type,
            pattern.region,
            wrote,
            pattern.occurrence_count,
            pattern.sessions_count,
        ),
    }
}

/// Write generated rules to CLAUDE.md between markers.
/// Preserves all content outside the markers.
pub fn write_rules_to_claude_md(rules: &[Rule], claude_md_path: &Path) -> Result<()> {
    let rules_section = format_rules_section(rules);

    if claude_md_path.exists() {
        let content = std::fs::read_to_string(claude_md_path)
            .with_context(|| format!("Failed to read {}", claude_md_path.display()))?;

        let new_content =
            if content.contains(RULES_START_MARKER) && content.contains(RULES_END_MARKER) {
                // Replace content between markers
                let start = content.find(RULES_START_MARKER).unwrap();
                let end = content.find(RULES_END_MARKER).unwrap() + RULES_END_MARKER.len();
                format!("{}{}{}", &content[..start], rules_section, &content[end..])
            } else {
                // Append markers and rules at the end
                format!("{}\n\n{}", content.trim_end(), rules_section)
            };

        std::fs::write(claude_md_path, new_content)?;
    } else {
        // Create new CLAUDE.md with rules
        std::fs::write(claude_md_path, rules_section)?;
    }

    Ok(())
}

fn format_rules_section(rules: &[Rule]) -> String {
    let mut section = String::new();
    section.push_str(RULES_START_MARKER);
    section.push('\n');
    section.push_str("## Kodegraf — Auto-Generated Rules\n\n");
    section.push_str("These rules are generated from measured failure patterns. Each rule is backed by data.\n\n");

    if rules.is_empty() {
        section.push_str("_No failure patterns detected yet. Rules will appear after DiffGuard collects data._\n");
    } else {
        for rule in rules {
            section.push_str(&rule.rule_text);
            section.push('\n');
        }
    }

    section.push('\n');
    section.push_str(RULES_END_MARKER);
    section
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn make_pattern(
        check_type: &str,
        region: &str,
        wrote: &str,
        actual: &str,
        count: usize,
    ) -> Pattern {
        Pattern {
            check_type: check_type.to_string(),
            region: region.to_string(),
            symbol: Some(wrote.to_string()),
            wrote_values: vec![wrote.to_string()],
            actual_value: Some(actual.to_string()),
            occurrence_count: count,
            sessions_count: 3,
            last_seen: "2026-04-10".to_string(),
            impact_score: count as f64 * 3.0,
        }
    }

    #[test]
    fn generate_rules_from_patterns() {
        let patterns = vec![
            make_pattern("enum-value", "src/models", "SUPERUSER", "ADMIN", 5),
            make_pattern("import-exists", "src/auth", "./auth", "./authentication", 3),
        ];

        let rules = generate_rules(&patterns, 15);
        assert_eq!(rules.len(), 2);
        assert!(rules[0].rule_text.contains("ADMIN"));
        assert!(rules[0].rule_text.contains("SUPERUSER"));
    }

    #[test]
    fn max_rules_respected() {
        let patterns: Vec<Pattern> = (0..20)
            .map(|i| make_pattern("check", &format!("region-{}", i), "x", "y", 5))
            .collect();

        let rules = generate_rules(&patterns, 15);
        assert_eq!(rules.len(), 15);
    }

    #[test]
    fn write_to_new_claude_md() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("CLAUDE.md");

        let rules = generate_rules(&[make_pattern("enum-value", "src", "BAD", "GOOD", 5)], 15);

        write_rules_to_claude_md(&rules, &path).unwrap();

        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.contains(RULES_START_MARKER));
        assert!(content.contains(RULES_END_MARKER));
        assert!(content.contains("GOOD"));
        assert!(content.contains("BAD"));
    }

    #[test]
    fn replace_existing_rules() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("CLAUDE.md");

        // Create initial content with markers
        let initial = format!(
            "# My Project\n\nSome content.\n\n{}\nOld rules here\n{}\n\nMore content.",
            RULES_START_MARKER, RULES_END_MARKER
        );
        std::fs::write(&path, &initial).unwrap();

        let rules = generate_rules(&[make_pattern("import-exists", "src", "old", "new", 3)], 15);

        write_rules_to_claude_md(&rules, &path).unwrap();

        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.contains("# My Project"));
        assert!(content.contains("More content"));
        assert!(content.contains("new"));
        assert!(!content.contains("Old rules here"));
    }

    #[test]
    fn append_to_existing_claude_md_without_markers() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("CLAUDE.md");

        std::fs::write(&path, "# Existing Rules\n\nDo not delete this.").unwrap();

        let rules = generate_rules(
            &[make_pattern("fn-exists", "src", "bad_fn", "good_fn", 4)],
            15,
        );

        write_rules_to_claude_md(&rules, &path).unwrap();

        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.contains("# Existing Rules"));
        assert!(content.contains("Do not delete this"));
        assert!(content.contains(RULES_START_MARKER));
        assert!(content.contains("good_fn"));
    }
}
