import type Database from 'better-sqlite3';

// ── Row types ────────────────────────────────────────────────────────

export interface SessionRow {
  id: string;
  project_path: string | null;
  started_at: string | null;
  ended_at: string | null;
  model: string | null;
  total_input_tokens: number;
  total_output_tokens: number;
  total_tool_calls: number;
  pr_number: number | null;
  ci_passed: number | null;
  ci_fix_cycles: number;
  review_cycles: number;
  quality_score: number | null;
}

export interface CheckSignalRow {
  id: number;
  session_id: string | null;
  file_path: string;
  check_type: string;
  severity: string;
  message: string | null;
  suggestion: string | null;
  self_corrected: number;
  detected_at: string;
}

export interface RuleRow {
  id: number;
  category: string;
  rule_text: string;
  source_pattern: string | null;
  hit_count: number;
  last_hit_at: string | null;
  created_at: string;
  expires_at: string;
  active: number;
}

// ── Input types (omit auto-generated fields) ─────────────────────────

export type SessionInput = Omit<SessionRow, 'total_input_tokens' | 'total_output_tokens' | 'total_tool_calls' | 'ci_fix_cycles' | 'review_cycles'> & {
  total_input_tokens?: number;
  total_output_tokens?: number;
  total_tool_calls?: number;
  ci_fix_cycles?: number;
  review_cycles?: number;
};

export type CheckSignalInput = Omit<CheckSignalRow, 'id' | 'self_corrected'> & {
  self_corrected?: number;
};

export type RuleInput = Omit<RuleRow, 'id' | 'hit_count' | 'last_hit_at' | 'active'> & {
  hit_count?: number;
  last_hit_at?: string | null;
  active?: number;
};

export interface CheckSignalQuery {
  session_id?: string;
  check_type?: string;
  file_path?: string;
  severity?: string;
}

// ── SignalStore ───────────────────────────────────────────────────────

export class SignalStore {
  private readonly db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
    this.createTables();
  }

  // ── Schema ──────────────────────────────────────────────────────

  private createTables(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        project_path TEXT,
        started_at TEXT,
        ended_at TEXT,
        model TEXT,
        total_input_tokens INTEGER DEFAULT 0,
        total_output_tokens INTEGER DEFAULT 0,
        total_tool_calls INTEGER DEFAULT 0,
        pr_number INTEGER,
        ci_passed INTEGER,
        ci_fix_cycles INTEGER DEFAULT 0,
        review_cycles INTEGER DEFAULT 0,
        quality_score REAL
      );

      CREATE TABLE IF NOT EXISTS check_signals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT,
        file_path TEXT NOT NULL,
        check_type TEXT NOT NULL,
        severity TEXT NOT NULL,
        message TEXT,
        suggestion TEXT,
        self_corrected INTEGER DEFAULT 0,
        detected_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category TEXT NOT NULL,
        rule_text TEXT NOT NULL,
        source_pattern TEXT,
        hit_count INTEGER DEFAULT 0,
        last_hit_at TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        active INTEGER DEFAULT 1
      );

      CREATE INDEX IF NOT EXISTS idx_check_signals_session ON check_signals(session_id);
      CREATE INDEX IF NOT EXISTS idx_check_signals_detected ON check_signals(detected_at);
      CREATE INDEX IF NOT EXISTS idx_rules_category ON rules(category);
      CREATE INDEX IF NOT EXISTS idx_rules_active ON rules(active);
    `);
  }

  // ── Sessions ────────────────────────────────────────────────────

  createSession(session: SessionInput): void {
    this.db.prepare(`
      INSERT INTO sessions (id, project_path, started_at, ended_at, model,
        total_input_tokens, total_output_tokens, total_tool_calls,
        pr_number, ci_passed, ci_fix_cycles, review_cycles, quality_score)
      VALUES (@id, @project_path, @started_at, @ended_at, @model,
        @total_input_tokens, @total_output_tokens, @total_tool_calls,
        @pr_number, @ci_passed, @ci_fix_cycles, @review_cycles, @quality_score)
    `).run({
      id: session.id,
      project_path: session.project_path ?? null,
      started_at: session.started_at ?? null,
      ended_at: session.ended_at ?? null,
      model: session.model ?? null,
      total_input_tokens: session.total_input_tokens ?? 0,
      total_output_tokens: session.total_output_tokens ?? 0,
      total_tool_calls: session.total_tool_calls ?? 0,
      pr_number: session.pr_number ?? null,
      ci_passed: session.ci_passed ?? null,
      ci_fix_cycles: session.ci_fix_cycles ?? 0,
      review_cycles: session.review_cycles ?? 0,
      quality_score: session.quality_score ?? null,
    });
  }

  updateSession(id: string, updates: Partial<Omit<SessionRow, 'id'>>): void {
    const fields = Object.keys(updates).filter(k => k !== 'id');
    if (fields.length === 0) return;

    const setClauses = fields.map(f => `${f} = @${f}`).join(', ');
    this.db.prepare(`UPDATE sessions SET ${setClauses} WHERE id = @id`).run({
      id,
      ...updates,
    });
  }

  getSession(id: string): SessionRow | undefined {
    return this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRow | undefined;
  }

  getRecentSessions(limit: number = 10): SessionRow[] {
    return this.db.prepare('SELECT * FROM sessions ORDER BY started_at DESC LIMIT ?').all(limit) as SessionRow[];
  }

  // ── Check signals ───────────────────────────────────────────────

  addCheckSignal(signal: CheckSignalInput): void {
    this.db.prepare(`
      INSERT INTO check_signals (session_id, file_path, check_type, severity, message, suggestion, self_corrected, detected_at)
      VALUES (@session_id, @file_path, @check_type, @severity, @message, @suggestion, @self_corrected, @detected_at)
    `).run({
      session_id: signal.session_id ?? null,
      file_path: signal.file_path,
      check_type: signal.check_type,
      severity: signal.severity,
      message: signal.message ?? null,
      suggestion: signal.suggestion ?? null,
      self_corrected: signal.self_corrected ?? 0,
      detected_at: signal.detected_at,
    });
  }

  getCheckSignals(options: CheckSignalQuery = {}): CheckSignalRow[] {
    const conditions: string[] = [];
    const params: Record<string, string> = {};

    if (options.session_id !== undefined) {
      conditions.push('session_id = @session_id');
      params.session_id = options.session_id;
    }
    if (options.check_type !== undefined) {
      conditions.push('check_type = @check_type');
      params.check_type = options.check_type;
    }
    if (options.file_path !== undefined) {
      conditions.push('file_path = @file_path');
      params.file_path = options.file_path;
    }
    if (options.severity !== undefined) {
      conditions.push('severity = @severity');
      params.severity = options.severity;
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return this.db.prepare(`SELECT * FROM check_signals ${where} ORDER BY detected_at DESC`).all(params) as CheckSignalRow[];
  }

  markSelfCorrected(sessionId: string, filePath: string): number {
    const result = this.db.prepare(`
      UPDATE check_signals SET self_corrected = 1
      WHERE session_id = @session_id AND file_path = @file_path AND self_corrected = 0
    `).run({ session_id: sessionId, file_path: filePath });
    return result.changes;
  }

  // ── Rules ───────────────────────────────────────────────────────

  createRule(rule: RuleInput): void {
    this.db.prepare(`
      INSERT INTO rules (category, rule_text, source_pattern, hit_count, last_hit_at, created_at, expires_at, active)
      VALUES (@category, @rule_text, @source_pattern, @hit_count, @last_hit_at, @created_at, @expires_at, @active)
    `).run({
      category: rule.category,
      rule_text: rule.rule_text,
      source_pattern: rule.source_pattern ?? null,
      hit_count: rule.hit_count ?? 0,
      last_hit_at: rule.last_hit_at ?? null,
      created_at: rule.created_at,
      expires_at: rule.expires_at,
      active: rule.active ?? 1,
    });
  }

  getActiveRules(): RuleRow[] {
    return this.db.prepare('SELECT * FROM rules WHERE active = 1 ORDER BY category').all() as RuleRow[];
  }

  expireStaleRules(days: number = 30): number {
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const result = this.db.prepare(`
      UPDATE rules SET active = 0
      WHERE active = 1
        AND (
          (last_hit_at IS NOT NULL AND last_hit_at < @cutoff)
          OR (last_hit_at IS NULL AND created_at < @cutoff)
        )
    `).run({ cutoff });
    return result.changes;
  }

  recordRuleHit(category: string): number {
    const now = new Date().toISOString();
    const result = this.db.prepare(`
      UPDATE rules SET hit_count = hit_count + 1, last_hit_at = @now
      WHERE category = @category AND active = 1
    `).run({ category, now });
    return result.changes;
  }

  // ── Maintenance ─────────────────────────────────────────────────

  pruneOldSignals(days: number = 90): { sessions: number; checkSignals: number } {
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    const checkResult = this.db.prepare('DELETE FROM check_signals WHERE detected_at < ?').run(cutoff);
    const sessionResult = this.db.prepare('DELETE FROM sessions WHERE started_at < ?').run(cutoff);

    return {
      sessions: sessionResult.changes,
      checkSignals: checkResult.changes,
    };
  }

  getSignalCounts(): { sessions: number; checkSignals: number; rules: number } {
    const sessions = (this.db.prepare('SELECT COUNT(*) AS count FROM sessions').get() as { count: number }).count;
    const checkSignals = (this.db.prepare('SELECT COUNT(*) AS count FROM check_signals').get() as { count: number }).count;
    const rules = (this.db.prepare('SELECT COUNT(*) AS count FROM rules').get() as { count: number }).count;
    return { sessions, checkSignals, rules };
  }
}
