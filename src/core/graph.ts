import type Database from 'better-sqlite3';
import { openDatabase, openMemoryDatabase } from './sqlite.js';
import { generateNodeId } from '../utils/hash.js';
import type { ExtractedNode, ExtractedEdge } from '../extract/types.js';

// ── Row types ────────────────────────────────────────────────────────

export interface NodeRow {
  id: string;
  type: string;
  name: string;
  qualified_name: string;
  file_path: string;
  start_line: number | null;
  end_line: number | null;
  language: string;
  layer: string | null;
  visibility: string | null;
  metadata: string; // JSON string
  created_at: string;
  last_modified: string;
  change_count: number;
  risk_score: number;
  feature_cluster: string | null;
  superseded_by: string | null;
}

export interface EdgeRow {
  id: number;
  source_id: string;
  target_id: string;
  type: string;
  metadata: string; // JSON string
  confidence: number;
}

export interface FeatureRow {
  id: string;
  name: string;
  description: string | null;
  module_count: number;
  primary_modules: string; // JSON string
  detected_via: string;
}

export interface HallucinationRow {
  id: number;
  node_id: string | null;
  hallucinated_value: string;
  correct_value: string;
  provider: string | null;
  model: string | null;
  detected_at: string;
  source: string;
}

export interface HallucinationSummary {
  hallucinatedValue: string;
  correctValue: string;
  count: number;
  lastSeen: string;
  source: string;
}

export interface EdgeQueryOptions {
  sourceId?: string;
  targetId?: string;
  type?: string;
}

export interface GraphStats {
  nodesByType: Record<string, number>;
  edgesByType: Record<string, number>;
  languageDistribution: Record<string, number>;
  totalNodes: number;
  totalEdges: number;
}

// ── Schema SQL ───────────────────────────────────────────────────────

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS nodes (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  qualified_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  start_line INTEGER,
  end_line INTEGER,
  language TEXT NOT NULL,
  layer TEXT,
  visibility TEXT,
  metadata JSON NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  last_modified TEXT NOT NULL,
  change_count INTEGER DEFAULT 0,
  risk_score REAL DEFAULT 0.0,
  feature_cluster TEXT,
  superseded_by TEXT,
  UNIQUE(type, qualified_name)
);

CREATE TABLE IF NOT EXISTS edges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id TEXT NOT NULL REFERENCES nodes(id),
  target_id TEXT NOT NULL REFERENCES nodes(id),
  type TEXT NOT NULL,
  metadata JSON NOT NULL DEFAULT '{}',
  confidence REAL DEFAULT 1.0,
  UNIQUE(source_id, target_id, type)
);

CREATE TABLE IF NOT EXISTS features (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  module_count INTEGER DEFAULT 0,
  primary_modules JSON DEFAULT '[]',
  detected_via TEXT DEFAULT 'import_analysis'
);

CREATE TABLE IF NOT EXISTS build_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hallucinations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  node_id TEXT REFERENCES nodes(id),
  hallucinated_value TEXT NOT NULL,
  correct_value TEXT NOT NULL,
  provider TEXT,
  model TEXT,
  detected_at TEXT NOT NULL,
  source TEXT DEFAULT 'validate'
);
`;

const INDEX_SQL = `
CREATE INDEX IF NOT EXISTS idx_nodes_type ON nodes(type);
CREATE INDEX IF NOT EXISTS idx_nodes_file_path ON nodes(file_path);
CREATE INDEX IF NOT EXISTS idx_nodes_name ON nodes(name);
CREATE INDEX IF NOT EXISTS idx_nodes_feature ON nodes(feature_cluster);
CREATE INDEX IF NOT EXISTS idx_nodes_layer ON nodes(layer);
CREATE INDEX IF NOT EXISTS idx_edges_source ON edges(source_id);
CREATE INDEX IF NOT EXISTS idx_edges_target ON edges(target_id);
CREATE INDEX IF NOT EXISTS idx_edges_type ON edges(type);
`;

const FTS_SQL = `
CREATE VIRTUAL TABLE IF NOT EXISTS nodes_fts USING fts5(
  name, qualified_name, file_path, feature_cluster,
  content=nodes,
  content_rowid=rowid
);
`;

// Triggers to keep FTS in sync with nodes table
const FTS_TRIGGERS_SQL = `
CREATE TRIGGER IF NOT EXISTS nodes_ai AFTER INSERT ON nodes BEGIN
  INSERT INTO nodes_fts(rowid, name, qualified_name, file_path, feature_cluster)
  VALUES (new.rowid, new.name, new.qualified_name, new.file_path, new.feature_cluster);
END;

CREATE TRIGGER IF NOT EXISTS nodes_ad AFTER DELETE ON nodes BEGIN
  INSERT INTO nodes_fts(nodes_fts, rowid, name, qualified_name, file_path, feature_cluster)
  VALUES ('delete', old.rowid, old.name, old.qualified_name, old.file_path, old.feature_cluster);
END;

CREATE TRIGGER IF NOT EXISTS nodes_au AFTER UPDATE ON nodes BEGIN
  INSERT INTO nodes_fts(nodes_fts, rowid, name, qualified_name, file_path, feature_cluster)
  VALUES ('delete', old.rowid, old.name, old.qualified_name, old.file_path, old.feature_cluster);
  INSERT INTO nodes_fts(rowid, name, qualified_name, file_path, feature_cluster)
  VALUES (new.rowid, new.name, new.qualified_name, new.file_path, new.feature_cluster);
END;
`;

// ── Batch size for chunked inserts ───────────────────────────────────

const BATCH_SIZE = 1000;

// ── Graph class ──────────────────────────────────────────────────────

export class Graph {
  private db: Database.Database;

  constructor(filePath: string);
  constructor(db: Database.Database);
  constructor(filePathOrDb: string | Database.Database) {
    if (typeof filePathOrDb === 'string') {
      this.db = filePathOrDb === ':memory:'
        ? openMemoryDatabase()
        : openDatabase(filePathOrDb);
    } else {
      this.db = filePathOrDb;
    }
    this.createSchema();
  }

  // ── Schema creation ──────────────────────────────────────────────

  private createSchema(): void {
    this.db.exec(SCHEMA_SQL);
    this.db.exec(INDEX_SQL);
    this.db.exec(FTS_SQL);
    this.db.exec(FTS_TRIGGERS_SQL);
  }

  // ── Node operations ──────────────────────────────────────────────

  /**
   * Batch insert/upsert nodes. Accepts ExtractedNode arrays and generates
   * deterministic IDs internally. Uses prepared statements + transactions
   * with chunks of BATCH_SIZE.
   */
  addNodes(nodes: ExtractedNode[]): void {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO nodes
        (id, type, name, qualified_name, file_path, start_line, end_line,
         language, layer, visibility, metadata, created_at, last_modified,
         change_count, risk_score, feature_cluster, superseded_by)
      VALUES
        (@id, @type, @name, @qualified_name, @file_path, @start_line, @end_line,
         @language, @layer, @visibility, @metadata, @created_at, @last_modified,
         0, 0.0, NULL, NULL)
    `);

    for (let i = 0; i < nodes.length; i += BATCH_SIZE) {
      const chunk = nodes.slice(i, i + BATCH_SIZE);
      const insertChunk = this.db.transaction((batch: ExtractedNode[]) => {
        for (const node of batch) {
          const id = generateNodeId(node.type, node.qualifiedName);
          stmt.run({
            id,
            type: node.type,
            name: node.name,
            qualified_name: node.qualifiedName,
            file_path: node.filePath,
            start_line: node.startLine ?? null,
            end_line: node.endLine ?? null,
            language: node.language,
            layer: node.layer ?? null,
            visibility: node.visibility ?? null,
            metadata: JSON.stringify(node.metadata),
            created_at: now,
            last_modified: now,
          });
        }
      });
      insertChunk(chunk);
    }
  }

  /**
   * Batch insert/upsert edges. Resolves source/target IDs from qualified names
   * and types using the hash utility.
   */
  addEdges(edges: ExtractedEdge[]): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO edges (source_id, target_id, type, metadata, confidence)
      VALUES (@source_id, @target_id, @type, @metadata, @confidence)
    `);

    for (let i = 0; i < edges.length; i += BATCH_SIZE) {
      const chunk = edges.slice(i, i + BATCH_SIZE);
      const insertChunk = this.db.transaction((batch: ExtractedEdge[]) => {
        for (const edge of batch) {
          const sourceId = generateNodeId(edge.sourceType, edge.sourceQualifiedName);
          const targetId = generateNodeId(edge.targetType, edge.targetQualifiedName);
          stmt.run({
            source_id: sourceId,
            target_id: targetId,
            type: edge.edgeType,
            metadata: JSON.stringify(edge.metadata ?? {}),
            confidence: edge.confidence ?? 1.0,
          });
        }
      });
      insertChunk(chunk);
    }
  }

  /**
   * Get a node by its deterministic ID.
   */
  getNode(id: string): NodeRow | undefined {
    return this.db.prepare('SELECT * FROM nodes WHERE id = ?').get(id) as NodeRow | undefined;
  }

  /**
   * Get a node by type and qualified name (resolves ID internally).
   */
  getNodeByName(type: string, qualifiedName: string): NodeRow | undefined {
    const id = generateNodeId(type, qualifiedName);
    return this.getNode(id);
  }

  /**
   * Get all nodes in a given file.
   */
  getNodesByFile(filePath: string): NodeRow[] {
    return this.db.prepare('SELECT * FROM nodes WHERE file_path = ?').all(filePath) as NodeRow[];
  }

  /**
   * Get all nodes of a given type.
   */
  getNodesByType(type: string): NodeRow[] {
    return this.db.prepare('SELECT * FROM nodes WHERE type = ?').all(type) as NodeRow[];
  }

  // ── Edge operations ──────────────────────────────────────────────

  /**
   * Flexible edge query with optional filters.
   */
  getEdges(options: EdgeQueryOptions = {}): EdgeRow[] {
    const conditions: string[] = [];
    const params: Record<string, string> = {};

    if (options.sourceId) {
      conditions.push('source_id = @sourceId');
      params.sourceId = options.sourceId;
    }
    if (options.targetId) {
      conditions.push('target_id = @targetId');
      params.targetId = options.targetId;
    }
    if (options.type) {
      conditions.push('type = @type');
      params.type = options.type;
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return this.db.prepare(`SELECT * FROM edges ${where}`).all(params) as EdgeRow[];
  }

  /**
   * Get nodes that depend on / import the given node (incoming edges).
   */
  getDependents(nodeId: string): NodeRow[] {
    return this.db.prepare(`
      SELECT n.* FROM nodes n
      JOIN edges e ON e.source_id = n.id
      WHERE e.target_id = ?
    `).all(nodeId) as NodeRow[];
  }

  /**
   * Get nodes that the given node depends on / imports (outgoing edges).
   */
  getDependencies(nodeId: string): NodeRow[] {
    return this.db.prepare(`
      SELECT n.* FROM nodes n
      JOIN edges e ON e.target_id = n.id
      WHERE e.source_id = ?
    `).all(nodeId) as NodeRow[];
  }

  // ── Node updates ─────────────────────────────────────────────────

  /**
   * Update computed properties on a node (risk_score, feature_cluster, etc.).
   */
  updateNodeMetadata(id: string, updates: Partial<Pick<NodeRow, 'risk_score' | 'feature_cluster' | 'superseded_by' | 'layer' | 'change_count' | 'last_modified'>>): void {
    const setClauses: string[] = [];
    const params: Record<string, any> = { id };

    if (updates.risk_score !== undefined) {
      setClauses.push('risk_score = @risk_score');
      params.risk_score = updates.risk_score;
    }
    if (updates.feature_cluster !== undefined) {
      setClauses.push('feature_cluster = @feature_cluster');
      params.feature_cluster = updates.feature_cluster;
    }
    if (updates.superseded_by !== undefined) {
      setClauses.push('superseded_by = @superseded_by');
      params.superseded_by = updates.superseded_by;
    }
    if (updates.layer !== undefined) {
      setClauses.push('layer = @layer');
      params.layer = updates.layer;
    }
    if (updates.change_count !== undefined) {
      setClauses.push('change_count = @change_count');
      params.change_count = updates.change_count;
    }
    if (updates.last_modified !== undefined) {
      setClauses.push('last_modified = @last_modified');
      params.last_modified = updates.last_modified;
    }

    if (setClauses.length === 0) return;

    this.db.prepare(`UPDATE nodes SET ${setClauses.join(', ')} WHERE id = @id`).run(params);
  }

  // ── FTS search ───────────────────────────────────────────────────

  /**
   * Full-text search across name, qualified_name, file_path, feature_cluster.
   */
  search(query: string): NodeRow[] {
    return this.db.prepare(`
      SELECT n.* FROM nodes n
      JOIN nodes_fts fts ON n.rowid = fts.rowid
      WHERE nodes_fts MATCH ?
      ORDER BY rank
    `).all(query) as NodeRow[];
  }

  // ── Bulk operations ──────────────────────────────────────────────

  /**
   * Clear only graph-specific tables (nodes, edges, features, build_meta).
   * Preserves hallucinations and signal tables across graph rebuilds.
   */
  clearGraph(): void {
    this.db.exec(`
      DELETE FROM edges;
      DELETE FROM features;
      DELETE FROM nodes;
      DELETE FROM build_meta;
    `);
  }

  /**
   * Clear all data from all tables including hallucinations and signal tables.
   * Use clearGraph() for normal rebuilds; this is for full reset only.
   */
  clearAll(): void {
    this.db.exec(`
      DELETE FROM hallucinations;
      DELETE FROM edges;
      DELETE FROM features;
      DELETE FROM nodes;
      DELETE FROM build_meta;
    `);
    // Also clear signal tables if they exist
    try {
      this.db.exec(`
        DELETE FROM check_signals;
        DELETE FROM rules;
        DELETE FROM sessions;
      `);
    } catch {
      // Signal tables may not exist yet — that's fine
    }
  }

  // ── Stats ────────────────────────────────────────────────────────

  /**
   * Get node/edge counts by type and language distribution.
   */
  getStats(): GraphStats {
    const nodesByType: Record<string, number> = {};
    const nodeTypeRows = this.db.prepare(
      'SELECT type, COUNT(*) as count FROM nodes GROUP BY type'
    ).all() as { type: string; count: number }[];
    for (const row of nodeTypeRows) {
      nodesByType[row.type] = row.count;
    }

    const edgesByType: Record<string, number> = {};
    const edgeTypeRows = this.db.prepare(
      'SELECT type, COUNT(*) as count FROM edges GROUP BY type'
    ).all() as { type: string; count: number }[];
    for (const row of edgeTypeRows) {
      edgesByType[row.type] = row.count;
    }

    const languageDistribution: Record<string, number> = {};
    const langRows = this.db.prepare(
      'SELECT language, COUNT(*) as count FROM nodes GROUP BY language'
    ).all() as { language: string; count: number }[];
    for (const row of langRows) {
      languageDistribution[row.language] = row.count;
    }

    const totalNodes = (this.db.prepare('SELECT COUNT(*) as count FROM nodes').get() as { count: number }).count;
    const totalEdges = (this.db.prepare('SELECT COUNT(*) as count FROM edges').get() as { count: number }).count;

    return { nodesByType, edgesByType, languageDistribution, totalNodes, totalEdges };
  }

  // ── Build metadata ───────────────────────────────────────────────

  /**
   * Set a build metadata key-value pair.
   */
  setBuildMeta(key: string, value: string): void {
    this.db.prepare(
      'INSERT OR REPLACE INTO build_meta (key, value) VALUES (?, ?)'
    ).run(key, value);
  }

  /**
   * Get a build metadata value by key.
   */
  getBuildMeta(key: string): string | undefined {
    const row = this.db.prepare(
      'SELECT value FROM build_meta WHERE key = ?'
    ).get(key) as { value: string } | undefined;
    return row?.value;
  }

  // ── Feature operations ───────────────────────────────────────────

  /**
   * Add or replace a feature.
   */
  addFeature(feature: { id: string; name: string; description?: string; moduleCount?: number; primaryModules?: string[]; detectedVia?: string }): void {
    this.db.prepare(`
      INSERT OR REPLACE INTO features (id, name, description, module_count, primary_modules, detected_via)
      VALUES (@id, @name, @description, @module_count, @primary_modules, @detected_via)
    `).run({
      id: feature.id,
      name: feature.name,
      description: feature.description ?? null,
      module_count: feature.moduleCount ?? 0,
      primary_modules: JSON.stringify(feature.primaryModules ?? []),
      detected_via: feature.detectedVia ?? 'import_analysis',
    });
  }

  /**
   * Get all features.
   */
  getFeatures(): FeatureRow[] {
    return this.db.prepare('SELECT * FROM features').all() as FeatureRow[];
  }

  // ── Hallucination operations ─────────────────────────────────────

  /**
   * Record a hallucination (wrong value and its correction).
   */
  addHallucination(entry: {
    hallucinatedValue: string;
    correctValue: string;
    checkId?: string;
    filePath?: string;
    nodeId?: string;
    provider?: string;
    model?: string;
    source?: string;
  }): void {
    this.db.prepare(`
      INSERT INTO hallucinations
        (node_id, hallucinated_value, correct_value, provider, model, detected_at, source)
      VALUES (@node_id, @hallucinated_value, @correct_value, @provider, @model, @detected_at, @source)
    `).run({
      node_id: entry.nodeId ?? null,
      hallucinated_value: entry.hallucinatedValue,
      correct_value: entry.correctValue,
      provider: entry.provider ?? null,
      model: entry.model ?? null,
      detected_at: new Date().toISOString(),
      source: entry.source ?? 'validate',
    });
  }

  /**
   * Get top hallucinations grouped by (hallucinated_value, correct_value),
   * ordered by frequency descending.
   */
  getTopHallucinations(limit = 10): HallucinationSummary[] {
    return this.db.prepare(`
      SELECT
        hallucinated_value AS hallucinatedValue,
        correct_value AS correctValue,
        COUNT(*) AS count,
        MAX(detected_at) AS lastSeen,
        source
      FROM hallucinations
      GROUP BY hallucinated_value, correct_value
      ORDER BY count DESC
      LIMIT ?
    `).all(limit) as HallucinationSummary[];
  }

  /**
   * Delete hallucinations older than the given number of days.
   */
  expireHallucinations(olderThanDays = 30): void {
    const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000).toISOString();
    this.db.prepare('DELETE FROM hallucinations WHERE detected_at < ?').run(cutoff);
  }

  /**
   * Get total count of hallucination records.
   */
  getHallucinationCount(): number {
    return (this.db.prepare('SELECT COUNT(*) AS count FROM hallucinations').get() as { count: number }).count;
  }

  /**
   * Get all hallucination rows ordered by most recent first.
   */
  getAllHallucinations(): HallucinationRow[] {
    return this.db.prepare('SELECT * FROM hallucinations ORDER BY detected_at DESC').all() as HallucinationRow[];
  }

  /**
   * Delete all hallucination records.
   */
  clearHallucinations(): void {
    this.db.prepare('DELETE FROM hallucinations').run();
  }

  // ── Lifecycle ────────────────────────────────────────────────────

  /**
   * Close the database connection.
   */
  close(): void {
    this.db.close();
  }

  /**
   * Get the underlying database instance (for advanced/testing use).
   */
  getDatabase(): Database.Database {
    return this.db;
  }
}
