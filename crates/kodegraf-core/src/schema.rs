use rusqlite_migration::{Migrations, M};

/// All schema migrations for the graph database.
/// Uses rusqlite_migration which tracks version via SQLite's user_version pragma.
pub fn migrations() -> Migrations<'static> {
    Migrations::new(vec![
        // v1: Core graph tables
        M::up(
            "CREATE TABLE IF NOT EXISTS nodes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                kind TEXT NOT NULL,
                name TEXT NOT NULL,
                qualified_name TEXT NOT NULL UNIQUE,
                file_path TEXT NOT NULL,
                line_start INTEGER,
                line_end INTEGER,
                language TEXT,
                parent_name TEXT,
                params TEXT,
                return_type TEXT,
                is_test INTEGER NOT NULL DEFAULT 0,
                file_hash TEXT,
                signature TEXT,
                extra TEXT,
                updated_at TEXT DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS edges (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                kind TEXT NOT NULL,
                source_qualified TEXT NOT NULL,
                target_qualified TEXT NOT NULL,
                file_path TEXT,
                line INTEGER,
                extra TEXT,
                updated_at TEXT DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS metadata (
                key TEXT PRIMARY KEY,
                value TEXT
            );

            -- Indexes for fast lookups
            CREATE INDEX IF NOT EXISTS idx_nodes_file_path ON nodes(file_path);
            CREATE INDEX IF NOT EXISTS idx_nodes_kind ON nodes(kind);
            CREATE INDEX IF NOT EXISTS idx_nodes_language ON nodes(language);
            CREATE INDEX IF NOT EXISTS idx_edges_source ON edges(source_qualified);
            CREATE INDEX IF NOT EXISTS idx_edges_target ON edges(target_qualified);
            CREATE INDEX IF NOT EXISTS idx_edges_kind ON edges(kind);
            CREATE INDEX IF NOT EXISTS idx_edges_file_path ON edges(file_path);

            -- FTS5 full-text search on node names and paths
            CREATE VIRTUAL TABLE IF NOT EXISTS nodes_fts USING fts5(
                name,
                qualified_name,
                file_path,
                signature,
                content='nodes',
                content_rowid='id'
            );

            -- Triggers to keep FTS in sync
            CREATE TRIGGER IF NOT EXISTS nodes_ai AFTER INSERT ON nodes BEGIN
                INSERT INTO nodes_fts(rowid, name, qualified_name, file_path, signature)
                VALUES (new.id, new.name, new.qualified_name, new.file_path, new.signature);
            END;

            CREATE TRIGGER IF NOT EXISTS nodes_ad AFTER DELETE ON nodes BEGIN
                INSERT INTO nodes_fts(nodes_fts, rowid, name, qualified_name, file_path, signature)
                VALUES ('delete', old.id, old.name, old.qualified_name, old.file_path, old.signature);
            END;

            CREATE TRIGGER IF NOT EXISTS nodes_au AFTER UPDATE ON nodes BEGIN
                INSERT INTO nodes_fts(nodes_fts, rowid, name, qualified_name, file_path, signature)
                VALUES ('delete', old.id, old.name, old.qualified_name, old.file_path, old.signature);
                INSERT INTO nodes_fts(rowid, name, qualified_name, file_path, signature)
                VALUES (new.id, new.name, new.qualified_name, new.file_path, new.signature);
            END;"
        ),
        // v2: Signals and rules tables for the self-improving loop
        M::up(
            "CREATE TABLE IF NOT EXISTS signals (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT NOT NULL DEFAULT (datetime('now')),
                session_id TEXT NOT NULL,
                file_path TEXT NOT NULL,
                check_type TEXT NOT NULL,
                severity TEXT NOT NULL,
                wrote_value TEXT,
                actual_value TEXT,
                self_corrected INTEGER NOT NULL DEFAULT 0,
                extra TEXT
            );

            CREATE TABLE IF NOT EXISTS rules (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                check_type TEXT NOT NULL,
                region TEXT,
                symbol TEXT,
                rule_text TEXT NOT NULL,
                occurrence_count INTEGER NOT NULL DEFAULT 0,
                sessions_count INTEGER NOT NULL DEFAULT 0,
                last_hit TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                active INTEGER NOT NULL DEFAULT 1
            );

            CREATE INDEX IF NOT EXISTS idx_signals_session ON signals(session_id);
            CREATE INDEX IF NOT EXISTS idx_signals_check_type ON signals(check_type, file_path);
            CREATE INDEX IF NOT EXISTS idx_signals_timestamp ON signals(timestamp);
            CREATE INDEX IF NOT EXISTS idx_rules_active ON rules(active);"
        ),
        // v3: Recreate FTS5 with porter stemmer for better search
        // "regions" will now match "region", "RegionStatusBar" etc.
        M::up(
            "DROP TABLE IF EXISTS nodes_fts;
            DROP TRIGGER IF EXISTS nodes_ai;
            DROP TRIGGER IF EXISTS nodes_ad;
            DROP TRIGGER IF EXISTS nodes_au;

            CREATE VIRTUAL TABLE nodes_fts USING fts5(
                name,
                qualified_name,
                file_path,
                signature,
                content='nodes',
                content_rowid='id',
                tokenize='porter unicode61'
            );

            -- Repopulate from existing nodes
            INSERT INTO nodes_fts(rowid, name, qualified_name, file_path, signature)
            SELECT id, name, qualified_name, file_path, COALESCE(signature, '')
            FROM nodes;

            -- Triggers to keep FTS in sync
            CREATE TRIGGER nodes_ai AFTER INSERT ON nodes BEGIN
                INSERT INTO nodes_fts(rowid, name, qualified_name, file_path, signature)
                VALUES (new.id, new.name, new.qualified_name, new.file_path, new.signature);
            END;

            CREATE TRIGGER nodes_ad AFTER DELETE ON nodes BEGIN
                INSERT INTO nodes_fts(nodes_fts, rowid, name, qualified_name, file_path, signature)
                VALUES ('delete', old.id, old.name, old.qualified_name, old.file_path, old.signature);
            END;

            CREATE TRIGGER nodes_au AFTER UPDATE ON nodes BEGIN
                INSERT INTO nodes_fts(nodes_fts, rowid, name, qualified_name, file_path, signature)
                VALUES ('delete', old.id, old.name, old.qualified_name, old.file_path, old.signature);
                INSERT INTO nodes_fts(rowid, name, qualified_name, file_path, signature)
                VALUES (new.id, new.name, new.qualified_name, new.file_path, new.signature);
            END;"
        ),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    #[test]
    fn migrations_apply_cleanly() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrations().to_latest(&mut conn).unwrap();

        // Verify tables exist
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('nodes', 'edges', 'metadata', 'signals', 'rules')",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 5);
    }

    #[test]
    fn migrations_are_idempotent() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrations().to_latest(&mut conn).unwrap();
        // Running again should not error
        migrations().to_latest(&mut conn).unwrap();
    }
}
