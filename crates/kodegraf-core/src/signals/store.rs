use anyhow::Result;
use rusqlite::{params, Connection};

use super::models::{CheckTypeCount, Rule, Signal};

/// Signal storage backed by the same SQLite database as the graph.
pub struct SignalStore<'a> {
    conn: &'a Connection,
}

impl<'a> SignalStore<'a> {
    pub fn new(conn: &'a Connection) -> Self {
        Self { conn }
    }

    /// Record a signal from a DiffGuard check run.
    pub fn record_signal(
        &self,
        session_id: &str,
        file_path: &str,
        check_type: &str,
        severity: &str,
        wrote_value: Option<&str>,
        actual_value: Option<&str>,
    ) -> Result<i64> {
        self.conn.execute(
            "INSERT INTO signals (session_id, file_path, check_type, severity, wrote_value, actual_value)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![session_id, file_path, check_type, severity, wrote_value, actual_value],
        )?;
        Ok(self.conn.last_insert_rowid())
    }

    /// Get all signals for a session.
    pub fn get_signals_for_session(&self, session_id: &str) -> Result<Vec<Signal>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, timestamp, session_id, file_path, check_type, severity,
                    wrote_value, actual_value, self_corrected, extra
             FROM signals WHERE session_id = ?1 ORDER BY timestamp",
        )?;

        let signals = stmt
            .query_map(params![session_id], |row| Ok(row_to_signal(row)))?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        Ok(signals)
    }

    /// Get signals by check type, optionally filtered by file path.
    pub fn get_signals_by_check_type(
        &self,
        check_type: &str,
        file_path: Option<&str>,
    ) -> Result<Vec<Signal>> {
        let (query, values): (String, Vec<Box<dyn rusqlite::types::ToSql>>) = match file_path {
            Some(fp) => (
                "SELECT id, timestamp, session_id, file_path, check_type, severity, \
                 wrote_value, actual_value, self_corrected, extra \
                 FROM signals WHERE check_type = ?1 AND file_path = ?2 ORDER BY timestamp"
                    .to_string(),
                vec![Box::new(check_type.to_string()), Box::new(fp.to_string())],
            ),
            None => (
                "SELECT id, timestamp, session_id, file_path, check_type, severity, \
                 wrote_value, actual_value, self_corrected, extra \
                 FROM signals WHERE check_type = ?1 ORDER BY timestamp"
                    .to_string(),
                vec![Box::new(check_type.to_string())],
            ),
        };

        let mut stmt = self.conn.prepare(&query)?;
        let refs: Vec<&dyn rusqlite::types::ToSql> = values.iter().map(|v| v.as_ref()).collect();
        let signals = stmt
            .query_map(refs.as_slice(), |row| Ok(row_to_signal(row)))?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        Ok(signals)
    }

    /// Get recent signals (within N days).
    pub fn get_recent_signals(&self, days: i64) -> Result<Vec<Signal>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, timestamp, session_id, file_path, check_type, severity,
                    wrote_value, actual_value, self_corrected, extra
             FROM signals
             WHERE timestamp >= datetime('now', ?1)
             ORDER BY timestamp DESC",
        )?;

        let offset = format!("-{} days", days);
        let signals = stmt
            .query_map(params![offset], |row| Ok(row_to_signal(row)))?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        Ok(signals)
    }

    /// Detect self-corrections: error followed by clean for same file+check in same session.
    pub fn detect_self_corrections(&self, session_id: &str) -> Result<usize> {
        // Find signals that were errors, then had a subsequent clean check for the same file+check_type
        let updated = self.conn.execute(
            "UPDATE signals SET self_corrected = 1
             WHERE id IN (
                 SELECT s1.id FROM signals s1
                 WHERE s1.session_id = ?1
                   AND s1.severity = 'error'
                   AND EXISTS (
                       SELECT 1 FROM signals s2
                       WHERE s2.session_id = s1.session_id
                         AND s2.file_path = s1.file_path
                         AND s2.check_type = s1.check_type
                         AND s2.severity != 'error'
                         AND s2.timestamp > s1.timestamp
                   )
             )",
            params![session_id],
        )?;

        Ok(updated)
    }

    /// Get total signal counts.
    pub fn get_total_counts(&self) -> Result<(i64, i64, i64, i64)> {
        let total: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM signals", [], |r| r.get(0))?;
        let sessions: i64 =
            self.conn
                .query_row("SELECT COUNT(DISTINCT session_id) FROM signals", [], |r| {
                    r.get(0)
                })?;
        let errors: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM signals WHERE severity = 'error'",
            [],
            |r| r.get(0),
        )?;
        let warnings: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM signals WHERE severity = 'warning'",
            [],
            |r| r.get(0),
        )?;
        Ok((total, sessions, errors, warnings))
    }

    /// Get self-correction rate (0.0 - 1.0).
    pub fn get_self_correction_rate(&self) -> Result<f64> {
        let total_errors: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM signals WHERE severity = 'error'",
            [],
            |r| r.get(0),
        )?;
        let self_corrected: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM signals WHERE self_corrected = 1",
            [],
            |r| r.get(0),
        )?;

        if total_errors == 0 {
            return Ok(1.0);
        }
        Ok(self_corrected as f64 / total_errors as f64)
    }

    /// Get breakdown by check type.
    pub fn get_check_type_breakdown(&self) -> Result<Vec<CheckTypeCount>> {
        let mut stmt = self.conn.prepare(
            "SELECT check_type, COUNT(*) as cnt
             FROM signals WHERE severity = 'error'
             GROUP BY check_type ORDER BY cnt DESC",
        )?;

        let counts = stmt
            .query_map([], |row| {
                Ok(CheckTypeCount {
                    check_type: row.get(0)?,
                    count: row.get(1)?,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        Ok(counts)
    }

    /// Get error counts for current period (last 7 days) vs previous (7-14 days ago).
    pub fn get_trend(&self) -> Result<(i64, i64)> {
        let current: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM signals WHERE severity = 'error' AND timestamp >= datetime('now', '-7 days')",
            [],
            |r| r.get(0),
        )?;
        let previous: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM signals WHERE severity = 'error' \
             AND timestamp >= datetime('now', '-14 days') AND timestamp < datetime('now', '-7 days')",
            [],
            |r| r.get(0),
        )?;
        Ok((current, previous))
    }

    /// Get all active rules.
    pub fn get_active_rules(&self) -> Result<Vec<Rule>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, check_type, region, symbol, rule_text, occurrence_count,
                    sessions_count, last_hit, created_at, active
             FROM rules WHERE active = 1 ORDER BY occurrence_count DESC",
        )?;

        let rules = stmt
            .query_map([], |row| Ok(row_to_rule(row)))?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        Ok(rules)
    }

    /// Upsert a rule.
    pub fn upsert_rule(&self, rule: &Rule) -> Result<()> {
        self.conn.execute(
            "INSERT INTO rules (check_type, region, symbol, rule_text, occurrence_count, sessions_count, last_hit)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET
                rule_text=excluded.rule_text, occurrence_count=excluded.occurrence_count,
                sessions_count=excluded.sessions_count, last_hit=excluded.last_hit",
            params![
                rule.check_type,
                rule.region,
                rule.symbol,
                rule.rule_text,
                rule.occurrence_count,
                rule.sessions_count,
                rule.last_hit,
            ],
        )?;
        Ok(())
    }
}

fn row_to_signal(row: &rusqlite::Row) -> Signal {
    Signal {
        id: row.get_unwrap(0),
        timestamp: row.get_unwrap(1),
        session_id: row.get_unwrap(2),
        file_path: row.get_unwrap(3),
        check_type: row.get_unwrap(4),
        severity: row.get_unwrap(5),
        wrote_value: row.get_unwrap(6),
        actual_value: row.get_unwrap(7),
        self_corrected: row.get::<_, i32>(8).unwrap_or(0) != 0,
        extra: row.get_unwrap(9),
    }
}

fn row_to_rule(row: &rusqlite::Row) -> Rule {
    Rule {
        id: row.get_unwrap(0),
        check_type: row.get_unwrap(1),
        region: row.get_unwrap(2),
        symbol: row.get_unwrap(3),
        rule_text: row.get_unwrap(4),
        occurrence_count: row.get_unwrap(5),
        sessions_count: row.get_unwrap(6),
        last_hit: row.get_unwrap(7),
        created_at: row.get_unwrap(8),
        active: row.get::<_, i32>(9).unwrap_or(1) != 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::schema::migrations;
    use rusqlite::Connection;

    fn setup() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        migrations().to_latest(&mut conn).unwrap();
        conn
    }

    #[test]
    fn record_and_retrieve_signal() {
        let conn = setup();
        let store = SignalStore::new(&conn);

        store
            .record_signal(
                "session-1",
                "src/auth.ts",
                "import-exists",
                "error",
                Some("./auth"),
                Some("./authentication"),
            )
            .unwrap();

        let signals = store.get_signals_for_session("session-1").unwrap();
        assert_eq!(signals.len(), 1);
        assert_eq!(signals[0].file_path, "src/auth.ts");
        assert_eq!(signals[0].check_type, "import-exists");
        assert_eq!(signals[0].wrote_value, Some("./auth".to_string()));
    }

    #[test]
    fn query_by_check_type() {
        let conn = setup();
        let store = SignalStore::new(&conn);

        store
            .record_signal("s1", "a.ts", "import-exists", "error", None, None)
            .unwrap();
        store
            .record_signal("s1", "b.ts", "fn-exists", "error", None, None)
            .unwrap();
        store
            .record_signal("s2", "c.ts", "import-exists", "warning", None, None)
            .unwrap();

        let imports = store
            .get_signals_by_check_type("import-exists", None)
            .unwrap();
        assert_eq!(imports.len(), 2);
    }

    #[test]
    fn self_correction_detection() {
        let conn = setup();
        let store = SignalStore::new(&conn);

        // Error then clean for same file+check → self-corrected
        // Use raw SQL to set distinct timestamps since in-memory DB resolves datetime('now') identically
        conn.execute(
            "INSERT INTO signals (timestamp, session_id, file_path, check_type, severity, wrote_value)
             VALUES ('2026-01-01 10:00:00', 's1', 'auth.ts', 'import-exists', 'error', 'bad')",
            [],
        ).unwrap();
        conn.execute(
            "INSERT INTO signals (timestamp, session_id, file_path, check_type, severity)
             VALUES ('2026-01-01 10:01:00', 's1', 'auth.ts', 'import-exists', 'info')",
            [],
        )
        .unwrap();

        let count = store.detect_self_corrections("s1").unwrap();
        assert_eq!(count, 1);

        let signals = store.get_signals_for_session("s1").unwrap();
        assert!(signals[0].self_corrected);
    }

    #[test]
    fn total_counts_are_correct() {
        let conn = setup();
        let store = SignalStore::new(&conn);

        store
            .record_signal("s1", "a.ts", "import-exists", "error", None, None)
            .unwrap();
        store
            .record_signal("s1", "b.ts", "fn-exists", "warning", None, None)
            .unwrap();
        store
            .record_signal("s2", "c.ts", "enum-value", "error", None, None)
            .unwrap();

        let (total, sessions, errors, warnings) = store.get_total_counts().unwrap();
        assert_eq!(total, 3);
        assert_eq!(sessions, 2);
        assert_eq!(errors, 2);
        assert_eq!(warnings, 1);
    }

    #[test]
    fn empty_store_returns_empty() {
        let conn = setup();
        let store = SignalStore::new(&conn);

        let signals = store.get_signals_for_session("nonexistent").unwrap();
        assert!(signals.is_empty());

        let (total, _, _, _) = store.get_total_counts().unwrap();
        assert_eq!(total, 0);
    }
}
