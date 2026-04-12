use std::path::Path;

use anyhow::{Context, Result};
use rusqlite::{params, Connection};

use crate::models::{EdgeKind, GraphEdge, GraphNode, GraphStats, ImpactResult, NodeKind};
use crate::schema::migrations;

/// The core graph database. Wraps a SQLite connection with WAL mode.
pub struct GraphStore {
    conn: Connection,
}

impl GraphStore {
    /// Open or create a graph database at the given path.
    pub fn open(path: &Path) -> Result<Self> {
        let conn = Connection::open(path)
            .with_context(|| format!("Failed to open graph database at {}", path.display()))?;

        // Set pragmas for performance — must be outside transactions
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.pragma_update(None, "cache_size", "-64000")?; // 64MB cache (default is 2MB)
        conn.pragma_update(None, "mmap_size", "268435456")?; // 256MB memory-mapped I/O
        conn.pragma_update(None, "temp_store", "MEMORY")?; // Temp tables in memory

        let mut store = Self { conn };
        store.run_migrations()?;
        Ok(store)
    }

    /// Open an in-memory database (for testing).
    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        conn.pragma_update(None, "foreign_keys", "ON")?;

        let mut store = Self { conn };
        store.run_migrations()?;
        Ok(store)
    }

    fn run_migrations(&mut self) -> Result<()> {
        migrations()
            .to_latest(&mut self.conn)
            .context("Failed to run schema migrations")?;
        Ok(())
    }

    /// Insert or update a node. Uses qualified_name as the unique key.
    /// Uses prepare_cached for ~30% faster inserts on bulk operations.
    pub fn upsert_node(&self, node: &GraphNode) -> Result<()> {
        self.conn
            .prepare_cached(
                "INSERT INTO nodes (kind, name, qualified_name, file_path, line_start, line_end,
                language, parent_name, params, return_type, is_test, file_hash, signature, extra)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
             ON CONFLICT(qualified_name) DO UPDATE SET
                kind=excluded.kind, name=excluded.name, file_path=excluded.file_path,
                line_start=excluded.line_start, line_end=excluded.line_end,
                language=excluded.language, parent_name=excluded.parent_name,
                params=excluded.params, return_type=excluded.return_type,
                is_test=excluded.is_test, file_hash=excluded.file_hash,
                signature=excluded.signature, extra=excluded.extra,
                updated_at=datetime('now')",
            )?
            .execute(params![
                node.kind.as_str(),
                node.name,
                node.qualified_name,
                node.file_path,
                node.line_start,
                node.line_end,
                node.language,
                node.parent_name,
                node.params,
                node.return_type,
                node.is_test as i32,
                node.file_hash,
                node.signature,
                node.extra,
            ])?;
        Ok(())
    }

    /// Insert an edge. Does not deduplicate — caller should manage.
    pub fn insert_edge(&self, edge: &GraphEdge) -> Result<()> {
        self.conn.prepare_cached(
            "INSERT INTO edges (kind, source_qualified, target_qualified, file_path, line, extra)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )?.execute(
            params![
                edge.kind.as_str(),
                edge.source_qualified,
                edge.target_qualified,
                edge.file_path,
                edge.line,
                edge.extra,
            ],
        )?;
        Ok(())
    }

    /// Delete all nodes and edges for a given file path.
    pub fn delete_file(&self, file_path: &str) -> Result<()> {
        self.conn
            .prepare_cached("DELETE FROM edges WHERE file_path = ?1")?
            .execute(params![file_path])?;
        self.conn
            .prepare_cached("DELETE FROM nodes WHERE file_path = ?1")?
            .execute(params![file_path])?;
        Ok(())
    }

    /// Look up a node by qualified name.
    pub fn get_node(&self, qualified_name: &str) -> Result<Option<GraphNode>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, kind, name, qualified_name, file_path, line_start, line_end,
                    language, parent_name, params, return_type, is_test, file_hash,
                    signature, extra
             FROM nodes WHERE qualified_name = ?1",
        )?;

        let result = stmt.query_row(params![qualified_name], |row| Ok(row_to_node(row)));

        match result {
            Ok(node) => Ok(Some(node)),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    /// Search nodes by name. Uses LIKE for reliable matching across all SQLite versions.
    /// Search nodes using a 3-tier strategy (ported from code-review-graph):
    /// 1. FTS5 MATCH with porter stemmer — handles natural language, stemming, camelCase
    /// 2. LIKE pattern matching — handles exact substrings
    /// 3. camelCase-aware split — handles "RegionsStatusBar" → "Region" + "Status" + "Bar"
    pub fn search_nodes(&self, query: &str, limit: usize) -> Result<Vec<GraphNode>> {
        // Tier 1: FTS5 full-text search with porter stemmer
        // "regions status bar" matches "RegionStatusBar" because porter stems "regions" → "region"
        let fts_nodes = self.search_fts5(query, limit);
        if let Ok(ref nodes) = fts_nodes {
            if !nodes.is_empty() {
                return fts_nodes;
            }
        }

        // Tier 2: LIKE pattern matching (exact substring)
        let pattern = format!("%{}%", query);
        let like_nodes: Vec<GraphNode> = self
            .conn
            .prepare(
                "SELECT id, kind, name, qualified_name, file_path, line_start,
                    line_end, language, parent_name, params, return_type,
                    is_test, file_hash, signature, extra
             FROM nodes
             WHERE name LIKE ?1 OR qualified_name LIKE ?1
             ORDER BY
                CASE WHEN name = ?2 THEN 0
                     WHEN name LIKE ?2 || '%' THEN 1
                     ELSE 2
                END
             LIMIT ?3",
            )?
            .query_map(params![pattern, query, limit as i64], |row| {
                Ok(row_to_node(row))
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        if !like_nodes.is_empty() {
            return Ok(like_nodes);
        }

        // Tier 3: camelCase-aware split
        // "RegionsStatusBar" → ["Regions", "Status", "Bar"] → each must appear in name
        let camel_tokens = split_camel_case(query);
        if camel_tokens.len() > 1 {
            let conditions: Vec<String> = camel_tokens
                .iter()
                .enumerate()
                .map(|(i, _)| format!("(name LIKE ?{0} OR qualified_name LIKE ?{0})", i + 1))
                .collect();
            let sql = format!(
                "SELECT id, kind, name, qualified_name, file_path, line_start,
                        line_end, language, parent_name, params, return_type,
                        is_test, file_hash, signature, extra
                 FROM nodes WHERE {} LIMIT ?{}",
                conditions.join(" AND "),
                camel_tokens.len() + 1
            );
            let mut stmt = self.conn.prepare(&sql)?;

            let token_patterns: Vec<String> =
                camel_tokens.iter().map(|t| format!("%{}%", t)).collect();
            let mut pv: Vec<Box<dyn rusqlite::types::ToSql>> = Vec::new();
            for tp in &token_patterns {
                pv.push(Box::new(tp.as_str()));
            }
            pv.push(Box::new(limit as i64));
            let pr: Vec<&dyn rusqlite::types::ToSql> = pv.iter().map(|b| b.as_ref()).collect();

            let nodes: Vec<GraphNode> = stmt
                .query_map(pr.as_slice(), |row| Ok(row_to_node(row)))?
                .collect::<std::result::Result<Vec<_>, _>>()?;

            if !nodes.is_empty() {
                return Ok(nodes);
            }
        }

        Ok(vec![])
    }

    /// FTS5 full-text search with BM25 ranking.
    /// The porter tokenizer stems words: "regions" → "region", "implemented" → "implement".
    /// FTS5 can't split camelCase, so we also search the `name` column against
    /// individual tokens with prefix matching.
    fn search_fts5(&self, query: &str, limit: usize) -> Result<Vec<GraphNode>> {
        // Build FTS5 query: split words, use prefix matching (word*) for partial matches
        let tokens: Vec<&str> = query.split_whitespace().filter(|w| w.len() >= 2).collect();
        if tokens.is_empty() {
            return Ok(vec![]);
        }

        // Strategy: try each token with prefix matching (OR between tokens)
        // "regions status bar" → "region* OR status* OR bar*"
        // This gives us good recall — FTS5 porter stems "regions" → "region"
        let fts_query = tokens
            .iter()
            .map(|w| format!("{}*", w.replace('"', "\"\"")))
            .collect::<Vec<_>>()
            .join(" OR ");

        let sql = "SELECT n.id, n.kind, n.name, n.qualified_name, n.file_path, n.line_start,
                          n.line_end, n.language, n.parent_name, n.params, n.return_type,
                          n.is_test, n.file_hash, n.signature, n.extra
                   FROM nodes_fts f
                   JOIN nodes n ON n.id = f.rowid
                   WHERE nodes_fts MATCH ?1
                   ORDER BY f.rank
                   LIMIT ?2";

        let nodes: Vec<GraphNode> = self
            .conn
            .prepare(sql)?
            .query_map(params![fts_query, limit as i64], |row| Ok(row_to_node(row)))?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        Ok(nodes)
    }

    /// Get all edges where source or target matches the given qualified name.
    pub fn get_edges_for(&self, qualified_name: &str) -> Result<Vec<GraphEdge>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, kind, source_qualified, target_qualified, file_path, line, extra
             FROM edges
             WHERE source_qualified = ?1 OR target_qualified = ?1",
        )?;

        let edges = stmt
            .query_map(params![qualified_name], |row| Ok(row_to_edge(row)))?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        Ok(edges)
    }

    /// Compute the blast radius from a set of changed file paths.
    /// Uses a recursive CTE for BFS traversal.
    pub fn get_impact_radius(
        &self,
        changed_files: &[String],
        max_depth: usize,
        max_nodes: usize,
    ) -> Result<ImpactResult> {
        // Seed: all qualified names in changed files
        let placeholders: Vec<String> = changed_files
            .iter()
            .enumerate()
            .map(|(i, _)| format!("?{}", i + 1))
            .collect();
        if placeholders.is_empty() {
            return Ok(ImpactResult {
                changed_nodes: vec![],
                impacted_nodes: vec![],
                impacted_files: vec![],
                edges: vec![],
                truncated: false,
                total_impacted: 0,
            });
        }

        let seed_query = format!(
            "SELECT id, kind, name, qualified_name, file_path, line_start, line_end,
                    language, parent_name, params, return_type, is_test, file_hash,
                    signature, extra
             FROM nodes WHERE file_path IN ({})",
            placeholders.join(", ")
        );

        let mut stmt = self.conn.prepare(&seed_query)?;
        let changed_nodes: Vec<GraphNode> = stmt
            .query_map(rusqlite::params_from_iter(changed_files.iter()), |row| {
                Ok(row_to_node(row))
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        let seed_qns: Vec<String> = changed_nodes
            .iter()
            .map(|n| n.qualified_name.clone())
            .collect();
        if seed_qns.is_empty() {
            return Ok(ImpactResult {
                changed_nodes,
                impacted_nodes: vec![],
                impacted_files: vec![],
                edges: vec![],
                truncated: false,
                total_impacted: 0,
            });
        }

        // BFS: iteratively collect impacted nodes up to max_depth hops
        let mut visited: std::collections::HashSet<String> = seed_qns.iter().cloned().collect();
        let mut frontier: Vec<String> = seed_qns.clone();

        for _depth in 0..max_depth {
            if frontier.is_empty() || visited.len() >= max_nodes {
                break;
            }

            let mut next_frontier = Vec::new();
            for qn in &frontier {
                let edges = self.get_edges_for(qn).unwrap_or_default();
                for edge in &edges {
                    let neighbor = if edge.source_qualified == *qn {
                        &edge.target_qualified
                    } else {
                        &edge.source_qualified
                    };
                    if !visited.contains(neighbor) {
                        visited.insert(neighbor.clone());
                        next_frontier.push(neighbor.clone());
                        if visited.len() >= max_nodes {
                            break;
                        }
                    }
                }
            }
            frontier = next_frontier;
        }

        // Remove seed nodes from impacted set
        let impacted_qns: Vec<String> = visited
            .into_iter()
            .filter(|qn| !seed_qns.contains(qn))
            .collect();

        // Fetch impacted nodes
        let mut impacted_nodes = Vec::new();
        for qn in &impacted_qns {
            if let Some(node) = self.get_node(qn)? {
                impacted_nodes.push(node);
            }
        }

        let impacted_files: Vec<String> = impacted_nodes
            .iter()
            .map(|n| n.file_path.clone())
            .collect::<std::collections::HashSet<_>>()
            .into_iter()
            .collect();

        let total_impacted = impacted_nodes.len();
        let truncated = total_impacted >= max_nodes;

        Ok(ImpactResult {
            changed_nodes,
            impacted_nodes,
            impacted_files,
            edges: vec![],
            truncated,
            total_impacted,
        })
    }

    /// Get aggregate statistics about the graph.
    pub fn get_stats(&self) -> Result<GraphStats> {
        let total_nodes: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM nodes", [], |r| r.get(0))?;
        let total_edges: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM edges", [], |r| r.get(0))?;

        let count_kind = |kind: &str| -> Result<i64> {
            Ok(self.conn.query_row(
                "SELECT COUNT(*) FROM nodes WHERE kind = ?1",
                params![kind],
                |r| r.get(0),
            )?)
        };

        let files = count_kind("file")?;
        let functions = count_kind("function")?;
        let classes = count_kind("class")?;
        let types = count_kind("type")?;
        let enums = count_kind("enum")?;
        let tests: i64 =
            self.conn
                .query_row("SELECT COUNT(*) FROM nodes WHERE is_test = 1", [], |r| {
                    r.get(0)
                })?;

        let mut lang_stmt = self.conn.prepare(
            "SELECT DISTINCT language FROM nodes WHERE language IS NOT NULL ORDER BY language",
        )?;
        let languages: Vec<String> = lang_stmt
            .query_map([], |row| row.get(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        let last_built: Option<String> = self
            .conn
            .query_row(
                "SELECT value FROM metadata WHERE key = 'last_built'",
                [],
                |r| r.get(0),
            )
            .ok();

        let git_ref: Option<String> = self
            .conn
            .query_row(
                "SELECT value FROM metadata WHERE key = 'git_ref'",
                [],
                |r| r.get(0),
            )
            .ok();

        Ok(GraphStats {
            total_nodes,
            total_edges,
            files,
            functions,
            classes,
            types,
            enums,
            tests,
            languages,
            last_built,
            git_ref,
        })
    }

    /// Set a metadata key-value pair.
    pub fn set_metadata(&self, key: &str, value: &str) -> Result<()> {
        self.conn.execute(
            "INSERT INTO metadata (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    /// Get a metadata value by key.
    pub fn get_metadata(&self, key: &str) -> Result<Option<String>> {
        let result = self.conn.query_row(
            "SELECT value FROM metadata WHERE key = ?1",
            params![key],
            |r| r.get(0),
        );
        match result {
            Ok(v) => Ok(Some(v)),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    /// Begin a transaction for batch operations.
    pub fn begin_transaction(&self) -> Result<()> {
        self.conn.execute_batch("BEGIN")?;
        Ok(())
    }

    /// Commit the current transaction.
    pub fn commit(&self) -> Result<()> {
        self.conn.execute_batch("COMMIT")?;
        Ok(())
    }

    /// Rollback the current transaction.
    pub fn rollback(&self) -> Result<()> {
        self.conn.execute_batch("ROLLBACK")?;
        Ok(())
    }

    /// Get a reference to the underlying connection (for advanced queries).
    pub fn connection(&self) -> &Connection {
        &self.conn
    }
}

/// Helper to convert a rusqlite Row into a GraphNode.
fn row_to_node(row: &rusqlite::Row) -> GraphNode {
    GraphNode {
        id: row.get_unwrap(0),
        kind: NodeKind::from_str(row.get_ref_unwrap(1).as_str().unwrap())
            .unwrap_or(NodeKind::Function),
        name: row.get_unwrap(2),
        qualified_name: row.get_unwrap(3),
        file_path: row.get_unwrap(4),
        line_start: row.get_unwrap(5),
        line_end: row.get_unwrap(6),
        language: row.get_unwrap(7),
        parent_name: row.get_unwrap(8),
        params: row.get_unwrap(9),
        return_type: row.get_unwrap(10),
        is_test: row.get::<_, i32>(11).unwrap_or(0) != 0,
        file_hash: row.get_unwrap(12),
        signature: row.get_unwrap(13),
        extra: row.get_unwrap(14),
    }
}

/// Helper to convert a rusqlite Row into a GraphEdge.
fn row_to_edge(row: &rusqlite::Row) -> GraphEdge {
    GraphEdge {
        id: row.get_unwrap(0),
        kind: EdgeKind::from_str(row.get_ref_unwrap(1).as_str().unwrap())
            .unwrap_or(EdgeKind::Calls),
        source_qualified: row.get_unwrap(2),
        target_qualified: row.get_unwrap(3),
        file_path: row.get_unwrap(4),
        line: row.get_unwrap(5),
        extra: row.get_unwrap(6),
    }
}

/// Split a PascalCase/camelCase identifier into words.
/// "RegionsStatusBar" → ["Regions", "Status", "Bar"]
/// "getUserById" → ["get", "User", "By", "Id"]
fn split_camel_case(s: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut current = String::new();

    for ch in s.chars() {
        if ch.is_uppercase() && !current.is_empty() {
            words.push(current.clone());
            current.clear();
        }
        current.push(ch);
    }
    if !current.is_empty() {
        words.push(current);
    }

    // Only return if we actually split something
    if words.len() <= 1 {
        return vec![s.to_string()];
    }

    words
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::*;

    fn make_node(name: &str, file_path: &str, kind: NodeKind) -> GraphNode {
        GraphNode {
            id: 0,
            kind,
            name: name.to_string(),
            qualified_name: format!("{}::{}", file_path, name),
            file_path: file_path.to_string(),
            line_start: Some(1),
            line_end: Some(10),
            language: Some("typescript".to_string()),
            parent_name: None,
            params: None,
            return_type: None,
            is_test: false,
            file_hash: Some("abc123".to_string()),
            signature: Some(format!("fn {}()", name)),
            extra: None,
        }
    }

    fn make_edge(source: &str, target: &str, kind: EdgeKind) -> GraphEdge {
        GraphEdge {
            id: 0,
            kind,
            source_qualified: source.to_string(),
            target_qualified: target.to_string(),
            file_path: None,
            line: None,
            extra: None,
        }
    }

    #[test]
    fn upsert_and_query_node() {
        let store = GraphStore::open_in_memory().unwrap();
        let node = make_node("verify", "src/auth.ts", NodeKind::Function);
        store.upsert_node(&node).unwrap();

        let found = store.get_node("src/auth.ts::verify").unwrap();
        assert!(found.is_some());
        let found = found.unwrap();
        assert_eq!(found.name, "verify");
        assert_eq!(found.kind, NodeKind::Function);
        assert_eq!(found.file_path, "src/auth.ts");
    }

    #[test]
    fn upsert_updates_existing_node() {
        let store = GraphStore::open_in_memory().unwrap();
        let mut node = make_node("verify", "src/auth.ts", NodeKind::Function);
        store.upsert_node(&node).unwrap();

        node.return_type = Some("boolean".to_string());
        store.upsert_node(&node).unwrap();

        let found = store.get_node("src/auth.ts::verify").unwrap().unwrap();
        assert_eq!(found.return_type, Some("boolean".to_string()));

        // Verify no duplicate — still only one node with this qualified name
        let count: i64 = store
            .connection()
            .query_row("SELECT COUNT(*) FROM nodes", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn insert_and_query_edges() {
        let store = GraphStore::open_in_memory().unwrap();
        let node_a = make_node("verify", "src/auth.ts", NodeKind::Function);
        let node_b = make_node("login", "src/login.ts", NodeKind::Function);
        store.upsert_node(&node_a).unwrap();
        store.upsert_node(&node_b).unwrap();

        let edge = make_edge(
            "src/login.ts::login",
            "src/auth.ts::verify",
            EdgeKind::Calls,
        );
        store.insert_edge(&edge).unwrap();

        let edges = store.get_edges_for("src/auth.ts::verify").unwrap();
        assert_eq!(edges.len(), 1);
        assert_eq!(edges[0].source_qualified, "src/login.ts::login");
    }

    #[test]
    fn delete_file_removes_nodes_and_edges() {
        let store = GraphStore::open_in_memory().unwrap();
        let node = make_node("verify", "src/auth.ts", NodeKind::Function);
        store.upsert_node(&node).unwrap();

        let edge = GraphEdge {
            id: 0,
            kind: EdgeKind::Calls,
            source_qualified: "src/login.ts::login".to_string(),
            target_qualified: "src/auth.ts::verify".to_string(),
            file_path: Some("src/auth.ts".to_string()),
            line: Some(5),
            extra: None,
        };
        store.insert_edge(&edge).unwrap();

        store.delete_file("src/auth.ts").unwrap();

        assert!(store.get_node("src/auth.ts::verify").unwrap().is_none());
        let edge_count: i64 = store
            .connection()
            .query_row(
                "SELECT COUNT(*) FROM edges WHERE file_path = 'src/auth.ts'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(edge_count, 0);
    }

    #[test]
    fn fts5_search_finds_nodes() {
        let store = GraphStore::open_in_memory().unwrap();
        store
            .upsert_node(&make_node("verifyToken", "src/auth.ts", NodeKind::Function))
            .unwrap();
        store
            .upsert_node(&make_node("createUser", "src/users.ts", NodeKind::Function))
            .unwrap();

        let results = store.search_nodes("verify", 10).unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].name, "verifyToken");
    }

    #[test]
    fn get_stats_returns_correct_counts() {
        let store = GraphStore::open_in_memory().unwrap();
        store
            .upsert_node(&make_node("verify", "src/auth.ts", NodeKind::Function))
            .unwrap();
        store
            .upsert_node(&make_node("User", "src/user.ts", NodeKind::Class))
            .unwrap();

        let edge = make_edge("src/user.ts::User", "src/auth.ts::verify", EdgeKind::Calls);
        store.insert_edge(&edge).unwrap();

        let stats = store.get_stats().unwrap();
        assert_eq!(stats.total_nodes, 2);
        assert_eq!(stats.total_edges, 1);
        assert_eq!(stats.functions, 1);
        assert_eq!(stats.classes, 1);
    }

    #[test]
    fn metadata_set_and_get() {
        let store = GraphStore::open_in_memory().unwrap();
        store
            .set_metadata("last_built", "2026-04-10T12:00:00")
            .unwrap();

        let val = store.get_metadata("last_built").unwrap();
        assert_eq!(val, Some("2026-04-10T12:00:00".to_string()));

        // Missing key returns None
        let missing = store.get_metadata("nonexistent").unwrap();
        assert!(missing.is_none());
    }

    #[test]
    fn transaction_rollback_leaves_no_state() {
        let store = GraphStore::open_in_memory().unwrap();
        store.begin_transaction().unwrap();
        store
            .upsert_node(&make_node("temp", "src/temp.ts", NodeKind::Function))
            .unwrap();
        store.rollback().unwrap();

        let count: i64 = store
            .connection()
            .query_row("SELECT COUNT(*) FROM nodes", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 0);
    }

    #[test]
    fn impact_radius_finds_transitive_dependents() {
        let store = GraphStore::open_in_memory().unwrap();

        // Build a chain: auth -> session -> middleware
        store
            .upsert_node(&make_node("verify", "src/auth.ts", NodeKind::Function))
            .unwrap();
        store
            .upsert_node(&make_node(
                "createSession",
                "src/session.ts",
                NodeKind::Function,
            ))
            .unwrap();
        store
            .upsert_node(&make_node(
                "handle",
                "src/middleware.ts",
                NodeKind::Function,
            ))
            .unwrap();

        store
            .insert_edge(&make_edge(
                "src/session.ts::createSession",
                "src/auth.ts::verify",
                EdgeKind::Calls,
            ))
            .unwrap();
        store
            .insert_edge(&make_edge(
                "src/middleware.ts::handle",
                "src/session.ts::createSession",
                EdgeKind::Calls,
            ))
            .unwrap();

        let result = store
            .get_impact_radius(&["src/auth.ts".to_string()], 2, 500)
            .unwrap();
        assert!(!result.changed_nodes.is_empty());

        let impacted_files: Vec<&str> = result
            .impacted_nodes
            .iter()
            .map(|n| n.file_path.as_str())
            .collect();
        assert!(impacted_files.contains(&"src/session.ts"));
        assert!(impacted_files.contains(&"src/middleware.ts"));
    }

    #[test]
    fn impact_radius_empty_input_returns_empty() {
        let store = GraphStore::open_in_memory().unwrap();
        let result = store.get_impact_radius(&[], 2, 500).unwrap();
        assert!(result.changed_nodes.is_empty());
        assert!(result.impacted_nodes.is_empty());
        assert_eq!(result.total_impacted, 0);
    }
}
