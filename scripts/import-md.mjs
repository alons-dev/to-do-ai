// Importa una lista TODO.md (formato del antiguo todo.mjs) como proyecto nuevo.
//   node scripts/import-md.mjs <TODO.md> --name "Colony Tracker" [--repo alons-dev/colony-tracker] [--kind code|life] [--remote]
// Sin --remote va a la base de datos local de `npm run dev`. Usa la sesión de wrangler (no pide credenciales).

import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseMarkdown, slug } from '../src/shared/model.ts';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { name: { type: 'string' }, repo: { type: 'string' }, kind: { type: 'string', default: 'code' }, remote: { type: 'boolean', default: false } },
});
const [file] = positionals;
if (!file || !values.name) {
  console.error('Uso: node scripts/import-md.mjs <TODO.md> --name "Nombre" [--repo usuario/repo] [--kind code|life] [--remote]');
  process.exit(1);
}
if (values.repo && !/^[\w.-]+\/[\w.-]+$/.test(values.repo)) throw new Error('--repo debe ser usuario/repositorio');
if (!['code', 'life'].includes(values.kind)) throw new Error('--kind debe ser code o life');

const doc = parseMarkdown(readFileSync(file, 'utf8'));
const where = values.remote ? '--remote' : '--local';
const WRANGLER = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
const wrangler = (args) => execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'todo-ai', where, ...args], { encoding: 'utf8' });

const taken = JSON.parse(wrangler(['--json', '--command', 'SELECT id FROM projects']))[0].results.map((r) => r.id);
const id = slug(values.name, taken);

const q = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const now = Date.now();
const sql = [
  `INSERT INTO projects (id, name, kind, repo, description, position, created_at, updated_at) VALUES (${q(id)}, ${q(values.name)}, ${q(values.kind)}, ${q(values.repo)}, NULL, (SELECT COALESCE(MAX(position), 0) + 1 FROM projects), ${now}, ${now});`,
];
let number = 0;
doc.sections.forEach((s, i) => {
  sql.push(`INSERT INTO sections (project_id, name, position) VALUES (${q(id)}, ${q(s.name)}, ${i + 1});`);
  for (const t of s.tasks) {
    sql.push(
      `INSERT INTO tasks (project_id, section_id, number, text, status, p, c, rp, rc, created_by, created_at, updated_at) VALUES (${q(id)}, (SELECT MAX(id) FROM sections), ${++number}, ${q(t.text)}, ${q(t.status)}, ${q(t.p)}, ${q(t.c)}, ${q(t.rp)}, ${q(t.rc)}, 'user', ${now}, ${now});`,
    );
    for (const c of t.comments) {
      sql.push(`INSERT INTO comments (task_id, author, text, created_at) VALUES ((SELECT MAX(id) FROM tasks), ${q(c.author)}, ${q(c.text)}, ${now});`);
    }
  }
});
sql.push("UPDATE meta SET value = value + 1 WHERE key = 'version';");

const tmp = join(tmpdir(), `todo-ai-import-${now}.sql`);
writeFileSync(tmp, sql.join('\n') + '\n');
try {
  wrangler(['--file', tmp]);
} finally {
  rmSync(tmp, { force: true });
}
const tasks = doc.sections.reduce((n, s) => n + s.tasks.length, 0);
console.log(`Importado «${values.name}» (id: ${id}): ${doc.sections.length} categorías y ${tasks} tareas (${values.remote ? 'remoto' : 'local'}).`);
