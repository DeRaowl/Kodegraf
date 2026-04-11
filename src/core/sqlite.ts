import Database from 'better-sqlite3';

export interface SqliteOptions {
  readonly?: boolean;
  verbose?: boolean;
}

/**
 * Thin SQLite wrapper: open database, set pragmas (WAL mode, foreign keys),
 * and provide close functionality.
 */
export function openDatabase(filePath: string, options: SqliteOptions = {}): Database.Database {
  const db = new Database(filePath, {
    readonly: options.readonly ?? false,
    verbose: options.verbose ? console.log : undefined,
  });

  // Enable WAL mode for better concurrent read performance
  db.pragma('journal_mode = WAL');

  // Enable foreign keys
  db.pragma('foreign_keys = ON');

  // Synchronous mode: NORMAL is safe with WAL and faster than FULL
  db.pragma('synchronous = NORMAL');

  return db;
}

/**
 * Open an in-memory database (for testing).
 */
export function openMemoryDatabase(options: SqliteOptions = {}): Database.Database {
  const db = new Database(':memory:', {
    verbose: options.verbose ? console.log : undefined,
  });

  // Foreign keys still apply in memory
  db.pragma('foreign_keys = ON');

  return db;
}
