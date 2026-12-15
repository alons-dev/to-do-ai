// Applies pending D1 migrations when the Worker starts, so a fresh copy (for example one created with the
// "Deploy my own TODOAI" button) works without running any command. It uses the same `d1_migrations` table
// as `wrangler d1 migrations apply`, so both ways can be mixed: whichever runs first applies a migration.

import m0001 from '../../migrations/0001_init.sql';
import m0002 from '../../migrations/0002_task_numbers.sql';
import m0003 from '../../migrations/0003_idea_status.sql';
import m0004 from '../../migrations/0004_sharing.sql';
import m0005 from '../../migrations/0005_roles_settings.sql';
import m0006 from '../../migrations/0006_section_status.sql';

/** Every file in `migrations/`, in order. A unit test checks that none is missing. */
export const MIGRATIONS: [name: string, sql: string][] = [
  ['0001_init.sql', m0001],
  ['0002_task_numbers.sql', m0002],
  ['0003_idea_status.sql', m0003],
  ['0004_sharing.sql', m0004],
  ['0005_roles_settings.sql', m0005],
  ['0006_section_status.sql', m0006],
];

/** The statements of a migration file: comments removed, split on the `;` that ends a line. */
export function statements(sql: string): string[] {
  return sql
    .replace(/\r\n/g, '\n')
    .replace(/--[^\n]*/g, '')
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const TABLE = `CREATE TABLE IF NOT EXISTS d1_migrations(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE,
  applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
)`;

async function applied(db: D1Database): Promise<Set<string>> {
  const { results } = await db.prepare('SELECT name FROM d1_migrations').all<{ name: string }>();
  return new Set(results.map((r) => r.name));
}

async function migrate(db: D1Database) {
  await db.prepare(TABLE).run();
  let done = await applied(db);
  for (const [name, sql] of MIGRATIONS) {
    if (done.has(name)) continue;
    try {
      // One batch per migration: it is applied whole or not at all.
      await db.batch([...statements(sql).map((s) => db.prepare(s)), db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').bind(name)]);
    } catch (e) {
      // Another instance may have applied it at the same time.
      done = await applied(db);
      if (!done.has(name)) throw e;
    }
  }
}

let ready: Promise<void> | null = null;

/** Once per Worker instance: makes sure the database schema is up to date. */
export function ensureSchema(db: D1Database): Promise<void> {
  ready ??= migrate(db).catch((e) => {
    ready = null; // try again on the next request
    throw e;
  });
  return ready;
}
