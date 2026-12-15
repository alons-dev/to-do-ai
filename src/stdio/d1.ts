// A small D1 stand-in over Node's built-in SQLite, so the MCP tools can run outside Cloudflare.
// It covers only what `Store` and `migrate.ts` use: prepare/bind, first, all, run and batch.

import { DatabaseSync } from 'node:sqlite';

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: true; meta: { changes: number } };

/** SELECTs and statements with RETURNING give rows; the rest give a change count. */
const returnsRows = (sql: string) => /^\s*(SELECT|WITH|PRAGMA)\b/i.test(sql) || /\bRETURNING\b/i.test(sql);

class Statement {
  constructor(
    private readonly db: DatabaseSync,
    readonly sql: string,
    private readonly params: unknown[] = [],
  ) {}

  bind(...params: unknown[]) {
    return new Statement(this.db, this.sql, params);
  }

  execute(): Result {
    const stmt = this.db.prepare(this.sql);
    const params = this.params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? Number(p) : p)) as never[];
    if (returnsRows(this.sql)) {
      const rows = stmt.all(...params) as Row[];
      return { results: rows.map((r) => ({ ...r })), success: true, meta: { changes: /^\s*(SELECT|WITH|PRAGMA)\b/i.test(this.sql) ? 0 : rows.length } };
    }
    const { changes } = stmt.run(...params);
    return { results: [], success: true, meta: { changes: Number(changes) } };
  }

  async first<T = Row>(column?: string): Promise<T | null> {
    const row = this.execute().results[0];
    if (!row) return null;
    return (column ? (row[column] ?? null) : row) as T;
  }

  async all<T = Row>() {
    return this.execute() as unknown as { results: T[]; success: true; meta: { changes: number } };
  }

  async run() {
    return this.execute();
  }
}

export class LocalD1 {
  private readonly db: DatabaseSync;

  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA foreign_keys = ON');
  }

  prepare(sql: string) {
    return new Statement(this.db, sql);
  }

  /** Like D1: every statement in one transaction, all or nothing. */
  async batch(statements: Statement[]) {
    this.db.exec('BEGIN');
    try {
      const results = statements.map((s) => s.execute());
      this.db.exec('COMMIT');
      return results;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
}
