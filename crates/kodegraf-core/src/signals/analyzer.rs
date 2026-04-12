use std::collections::HashMap;

use anyhow::Result;
use rusqlite::Connection;

use super::models::Pattern;

/// Detect recurring failure patterns from accumulated signals.
/// Groups by (check_type, region, symbol) and ranks by frequency * severity weight.
pub fn detect_patterns(conn: &Connection, min_occurrences: usize) -> Result<Vec<Pattern>> {
    let mut stmt = conn.prepare(
        "SELECT check_type, file_path, wrote_value, actual_value, severity,
                COUNT(*) as cnt, COUNT(DISTINCT session_id) as sess_cnt,
                MAX(timestamp) as last_ts
         FROM signals
         WHERE severity IN ('error', 'warning')
         GROUP BY check_type, file_path, wrote_value
         HAVING cnt >= ?1
         ORDER BY cnt DESC",
    )?;

    let raw_patterns: Vec<RawPattern> = stmt
        .query_map(rusqlite::params![min_occurrences as i64], |row| {
            Ok(RawPattern {
                check_type: row.get(0)?,
                file_path: row.get(1)?,
                wrote_value: row.get(2)?,
                actual_value: row.get(3)?,
                severity: row.get(4)?,
                count: row.get(5)?,
                sessions: row.get(6)?,
                last_seen: row.get(7)?,
            })
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?;

    // Group by (check_type, region) and merge wrote_values
    let mut grouped: HashMap<(String, String), Pattern> = HashMap::new();

    for raw in &raw_patterns {
        let region = extract_region(&raw.file_path);
        let key = (raw.check_type.clone(), region.clone());

        let severity_weight = match raw.severity.as_str() {
            "error" => 3.0,
            "warning" => 1.0,
            _ => 0.5,
        };

        let entry = grouped.entry(key).or_insert_with(|| Pattern {
            check_type: raw.check_type.clone(),
            region: region.clone(),
            symbol: raw.wrote_value.clone(),
            wrote_values: Vec::new(),
            actual_value: raw.actual_value.clone(),
            occurrence_count: 0,
            sessions_count: 0,
            last_seen: raw.last_seen.clone(),
            impact_score: 0.0,
        });

        entry.occurrence_count += raw.count as usize;
        entry.sessions_count = entry.sessions_count.max(raw.sessions as usize);
        entry.impact_score += raw.count as f64 * severity_weight;

        if let Some(wrote) = &raw.wrote_value {
            if !entry.wrote_values.contains(wrote) {
                entry.wrote_values.push(wrote.clone());
            }
        }

        if raw.last_seen > entry.last_seen {
            entry.last_seen = raw.last_seen.clone();
        }
    }

    let mut patterns: Vec<Pattern> = grouped.into_values().collect();
    patterns.sort_by(|a, b| {
        b.impact_score
            .partial_cmp(&a.impact_score)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    Ok(patterns)
}

/// Extract the directory/module region from a file path.
fn extract_region(file_path: &str) -> String {
    // Use the directory as the region
    if let Some(idx) = file_path.rfind('/') {
        file_path[..idx].to_string()
    } else {
        ".".to_string()
    }
}

struct RawPattern {
    check_type: String,
    file_path: String,
    wrote_value: Option<String>,
    actual_value: Option<String>,
    severity: String,
    count: i64,
    sessions: i64,
    last_seen: String,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::schema::migrations;
    use crate::signals::store::SignalStore;

    fn setup() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        migrations().to_latest(&mut conn).unwrap();
        conn
    }

    #[test]
    fn detects_recurring_pattern() {
        let conn = setup();
        let store = SignalStore::new(&conn);

        // 5 occurrences of the same failure
        for i in 0..5 {
            store
                .record_signal(
                    &format!("s{}", i),
                    "src/auth.ts",
                    "enum-value",
                    "error",
                    Some("SUPERUSER"),
                    Some("ADMIN"),
                )
                .unwrap();
        }

        let patterns = detect_patterns(&conn, 3).unwrap();
        assert!(!patterns.is_empty());
        assert_eq!(patterns[0].check_type, "enum-value");
        assert_eq!(patterns[0].occurrence_count, 5);
        assert!(patterns[0].wrote_values.contains(&"SUPERUSER".to_string()));
    }

    #[test]
    fn below_threshold_not_surfaced() {
        let conn = setup();
        let store = SignalStore::new(&conn);

        // Only 2 occurrences — below min_occurrences=3
        for i in 0..2 {
            store
                .record_signal(
                    &format!("s{}", i),
                    "src/auth.ts",
                    "import-exists",
                    "error",
                    Some("./bad"),
                    None,
                )
                .unwrap();
        }

        let patterns = detect_patterns(&conn, 3).unwrap();
        assert!(patterns.is_empty());
    }

    #[test]
    fn patterns_ranked_by_impact() {
        let conn = setup();
        let store = SignalStore::new(&conn);

        // 3 errors (weight 3 each = 9)
        for i in 0..3 {
            store
                .record_signal(
                    &format!("s{}", i),
                    "src/a.ts",
                    "import-exists",
                    "error",
                    Some("x"),
                    None,
                )
                .unwrap();
        }

        // 5 warnings (weight 1 each = 5)
        for i in 0..5 {
            store
                .record_signal(
                    &format!("s{}", i),
                    "src/b.ts",
                    "fn-exists",
                    "warning",
                    Some("y"),
                    None,
                )
                .unwrap();
        }

        let patterns = detect_patterns(&conn, 3).unwrap();
        assert_eq!(patterns.len(), 2);
        // Errors (9) should rank higher than warnings (5)
        assert_eq!(patterns[0].check_type, "import-exists");
    }

    #[test]
    fn region_extraction() {
        assert_eq!(extract_region("src/auth/login.ts"), "src/auth");
        assert_eq!(extract_region("app.ts"), ".");
        assert_eq!(extract_region("src/models/user.rb"), "src/models");
    }
}
