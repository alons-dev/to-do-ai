// Acceso a D1. Cada escritura sube el contador `version` en el mismo lote, para que la web recargue.
// Con `viewer`, solo se ve y se toca lo suyo: el dueño, todo; un colaborador, los proyectos compartidos con él.

import { emptyCounts, slug, STATUSES } from '../shared/model';
import type { Author, Comment, Presence, ProjectDetail, ProjectKind, ProjectSummary, Section, Status, Task } from '../shared/model';

export class NotFound extends Error {}
/** Solo lo puede hacer el dueño. */
export class Forbidden extends Error {}

/** Quién hace la petición y por dónde (la web o su agente). */
export interface Viewer {
  login: string;
  owner: boolean;
  via: 'web' | 'agent';
}

/** Tras cuánto sin avisar deja de contar como presente. */
export const PRESENCE_TTL = { web: 45_000, agent: 120_000 } as const;

interface ProjectRow {
  id: string;
  name: string;
  kind: ProjectKind;
  repo: string | null;
  description: string | null;
  position: number;
  created_at: number;
  updated_at: number;
}
interface TaskRow {
  id: number;
  number: number;
  project_id: string;
  section_id: number;
  text: string;
  status: Status;
  p: number | null;
  c: number | null;
  rp: number | null;
  rc: number | null;
  created_by: Author;
  created_login: string | null;
  updated_by: string | null;
  created_at: number;
  updated_at: number;
}
interface CommentRow {
  id: number;
  task_id: number;
  author: Author;
  login: string | null;
  text: string;
  created_at: number;
}

const toProject = (r: ProjectRow) => ({
  id: r.id,
  name: r.name,
  kind: r.kind,
  repo: r.repo,
  description: r.description,
  position: r.position,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toComment = (r: CommentRow): Comment => ({ id: r.id, author: r.author, login: r.login, text: r.text, createdAt: r.created_at });
const toTask = (r: TaskRow, comments: Comment[]): Task => ({
  id: r.id,
  number: r.number,
  sectionId: r.section_id,
  text: r.text,
  status: r.status,
  p: r.p,
  c: r.c,
  rp: r.rp,
  rc: r.rc,
  createdBy: r.created_by,
  createdLogin: r.created_login,
  updatedBy: r.updated_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  comments,
});

export interface NewTask {
  text: string;
  status?: Status;
  p?: number | null;
  c?: number | null;
  rp?: number | null;
  rc?: number | null;
  createdBy: Author;
}

export type TaskChanges = Partial<Pick<Task, 'text' | 'status' | 'p' | 'c' | 'rp' | 'rc' | 'sectionId'>>;

export class Store {
  /** Sin `viewer` (scripts, tests): acceso completo. */
  constructor(
    private db: D1Database,
    readonly viewer?: Viewer,
  ) {}

  private get restricted() {
    return !!this.viewer && !this.viewer.owner;
  }
  /** Lo que se guarda como autor del cambio. */
  private get actor(): string | null {
    if (!this.viewer) return null;
    return this.viewer.via === 'agent' ? `${this.viewer.login}/agent` : this.viewer.login;
  }
  private get login(): string | null {
    return this.viewer?.login ?? null;
  }

  private allowed: Promise<Set<string>> | null = null;
  /** Proyectos compartidos con el colaborador (una consulta por petición). */
  private sharedWithMe() {
    return (this.allowed ??= this.db
      .prepare('SELECT project_id FROM project_members WHERE login = ?')
      .bind(this.viewer!.login.toLowerCase())
      .all<{ project_id: string }>()
      .then((r) => new Set(r.results.map((x) => x.project_id))));
  }
  /** Si no puede verlo, «no existe» (no se revela qué proyectos hay). */
  async check(projectId: string) {
    if (this.restricted && !(await this.sharedWithMe()).has(projectId)) throw new NotFound('No existe ese proyecto');
  }
  ownerOnly() {
    if (this.restricted) throw new Forbidden('Solo el dueño puede hacer esto');
  }

  private bump() {
    return this.db.prepare("UPDATE meta SET value = value + 1 WHERE key = 'version'");
  }

  private touch(projectId: string, now: number) {
    return this.db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').bind(now, projectId);
  }

  async version(): Promise<number> {
    return (await this.db.prepare("SELECT value FROM meta WHERE key = 'version'").first<number>('value')) ?? 0;
  }

  // ── Proyectos ──

  async listProjects(): Promise<ProjectSummary[]> {
    const [projects, counts, members] = await this.db.batch([
      this.db.prepare('SELECT * FROM projects ORDER BY position, created_at'),
      this.db.prepare('SELECT project_id, status, COUNT(*) AS n FROM tasks GROUP BY project_id, status'),
      this.db.prepare('SELECT project_id, login FROM project_members ORDER BY added_at'),
    ]);
    const byMembers = new Map<string, string[]>();
    for (const m of members.results as { project_id: string; login: string }[]) byMembers.set(m.project_id, [...(byMembers.get(m.project_id) ?? []), m.login]);
    const mine = this.restricted ? await this.sharedWithMe() : null;
    const byProject = new Map<string, ProjectSummary['counts']>();
    for (const row of counts.results as { project_id: string; status: Status; n: number }[]) {
      const c = byProject.get(row.project_id) ?? emptyCounts();
      c[row.status] = row.n;
      byProject.set(row.project_id, c);
    }
    return (projects.results as unknown as ProjectRow[])
      .filter((r) => !mine || mine.has(r.id))
      .map((r) => ({ ...toProject(r), counts: byProject.get(r.id) ?? emptyCounts(), members: byMembers.get(r.id) ?? [] }));
  }

  async getProject(id: string): Promise<ProjectDetail> {
    await this.check(id);
    const [project, sections, tasks, comments, members] = await this.db.batch([
      this.db.prepare('SELECT * FROM projects WHERE id = ?').bind(id),
      this.db.prepare('SELECT id, name, position FROM sections WHERE project_id = ? ORDER BY position, id').bind(id),
      this.db.prepare('SELECT * FROM tasks WHERE project_id = ? ORDER BY id').bind(id),
      this.db
        .prepare('SELECT c.* FROM comments c JOIN tasks t ON t.id = c.task_id WHERE t.project_id = ? ORDER BY c.id')
        .bind(id),
      this.db.prepare('SELECT login FROM project_members WHERE project_id = ? ORDER BY added_at').bind(id),
    ]);
    const row = project.results[0] as unknown as ProjectRow | undefined;
    if (!row) throw new NotFound('No existe ese proyecto');
    const byTask = new Map<number, Comment[]>();
    for (const c of comments.results as unknown as CommentRow[]) {
      byTask.set(c.task_id, [...(byTask.get(c.task_id) ?? []), toComment(c)]);
    }
    const bySection = new Map<number, Task[]>();
    for (const t of tasks.results as unknown as TaskRow[]) {
      bySection.set(t.section_id, [...(bySection.get(t.section_id) ?? []), toTask(t, byTask.get(t.id) ?? [])]);
    }
    return {
      project: toProject(row),
      sections: (sections.results as unknown as Omit<Section, 'tasks'>[]).map((s) => ({ ...s, tasks: bySection.get(s.id) ?? [] })),
      members: (members.results as { login: string }[]).map((m) => m.login),
    };
  }

  /** Busca por id o por nombre (sin distinguir mayúsculas), para que el agente pueda decir «Colony Tracker». */
  async resolveProject(ref: string): Promise<string> {
    const { results } = await this.db
      .prepare('SELECT id FROM projects WHERE id = ?1 OR lower(name) = lower(?1) ORDER BY id = ?1 DESC')
      .bind(ref.trim())
      .all<{ id: string }>();
    const mine = this.restricted ? await this.sharedWithMe() : null;
    if (mine) results.splice(0, results.length, ...results.filter((r) => mine.has(r.id)));
    if (!results.length) throw new NotFound(`No existe el proyecto «${ref}». Usa list_projects para ver los que hay.`);
    if (results.length > 1 && results[0].id !== ref.trim()) {
      throw new NotFound(`Hay varios proyectos llamados «${ref}»: usa su id (${results.map((r) => r.id).join(', ')}).`);
    }
    return results[0].id;
  }

  async createProject(input: { name: string; kind: ProjectKind; repo?: string | null; description?: string | null }, firstSection = 'Tareas') {
    this.ownerOnly();
    const ids = await this.db.prepare('SELECT id FROM projects').all<{ id: string }>();
    const id = slug(input.name, ids.results.map((r) => r.id));
    const now = Date.now();
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO projects (id, name, kind, repo, description, position, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM projects), ?, ?)`,
        )
        .bind(id, input.name, input.kind, input.repo ?? null, input.description ?? null, now, now),
      this.db.prepare('INSERT INTO sections (project_id, name, position) VALUES (?, ?, 1)').bind(id, firstSection),
      this.bump(),
    ]);
    return id;
  }

  async updateProject(id: string, patch: { name?: string; kind?: ProjectKind; repo?: string | null; description?: string | null }) {
    this.ownerOnly();
    const fields = (['name', 'kind', 'repo', 'description'] as const).filter((k) => patch[k] !== undefined).map((k) => [k, patch[k]] as const);
    if (!fields.length) return;
    const now = Date.now();
    const [res] = await this.db.batch([
      this.db
        .prepare(`UPDATE projects SET ${fields.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
        .bind(...fields.map(([, v]) => v ?? null), now, id),
      this.bump(),
    ]);
    if (!res.meta.changes) throw new NotFound('No existe ese proyecto');
  }

  async deleteProject(id: string) {
    this.ownerOnly();
    const [res] = await this.db.batch([this.db.prepare('DELETE FROM projects WHERE id = ?').bind(id), this.bump()]);
    if (!res.meta.changes) throw new NotFound('No existe ese proyecto');
  }

  // ── Categorías ──

  async addSection(projectId: string, name: string): Promise<number> {
    await this.check(projectId);
    const now = Date.now();
    const [res] = await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO sections (project_id, name, position)
           VALUES (?1, ?2, (SELECT COALESCE(MAX(position), 0) + 1 FROM sections WHERE project_id = ?1)) RETURNING id`,
        )
        .bind(projectId, name),
      this.touch(projectId, now),
      this.bump(),
    ]);
    return (res.results[0] as { id: number }).id;
  }

  /** La categoría con ese nombre (sin distinguir mayúsculas) o una nueva. */
  async sectionByName(projectId: string, name: string): Promise<number> {
    await this.check(projectId);
    const id = await this.db
      .prepare('SELECT id FROM sections WHERE project_id = ? AND lower(name) = lower(?) LIMIT 1')
      .bind(projectId, name.trim())
      .first<number>('id');
    return id ?? this.addSection(projectId, name.trim());
  }

  async firstSection(projectId: string): Promise<number> {
    await this.check(projectId);
    const id = await this.db
      .prepare('SELECT id FROM sections WHERE project_id = ? ORDER BY position, id LIMIT 1')
      .bind(projectId)
      .first<number>('id');
    return id ?? this.addSection(projectId, 'Tareas');
  }

  private async sectionProject(id: number): Promise<string> {
    const projectId = await this.db.prepare('SELECT project_id FROM sections WHERE id = ?').bind(id).first<string>('project_id');
    if (!projectId) throw new NotFound('No existe esa categoría');
    await this.check(projectId).catch(() => {
      throw new NotFound('No existe esa categoría');
    });
    return projectId;
  }

  async renameSection(id: number, name: string) {
    const projectId = await this.sectionProject(id);
    await this.db.batch([
      this.db.prepare('UPDATE sections SET name = ? WHERE id = ?').bind(name, id),
      this.touch(projectId, Date.now()),
      this.bump(),
    ]);
  }

  /** Borra la categoría con sus tareas: solo el dueño. */
  async deleteSection(id: number) {
    const projectId = await this.sectionProject(id);
    this.ownerOnly();
    await this.db.batch([this.db.prepare('DELETE FROM sections WHERE id = ?').bind(id), this.touch(projectId, Date.now()), this.bump()]);
  }

  // ── Tareas ──

  /** Crea la tarea con el número libre más bajo del proyecto (el de una tarea borrada vuelve a usarse). */
  async addTask(sectionId: number, t: NewTask): Promise<{ id: number; number: number }> {
    const projectId = await this.sectionProject(sectionId);
    const now = Date.now();
    const [res] = await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO tasks (project_id, section_id, number, text, status, p, c, rp, rc, created_by, created_login, updated_by, created_at, updated_at)
           VALUES (?1, ?2, (
             SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM tasks WHERE project_id = ?1 AND number = 1) THEN 1
               ELSE (SELECT MIN(a.number) + 1 FROM tasks a WHERE a.project_id = ?1
                     AND NOT EXISTS (SELECT 1 FROM tasks b WHERE b.project_id = ?1 AND b.number = a.number + 1)) END
           ), ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?11, ?12, ?10, ?10) RETURNING id, number`,
        )
        .bind(projectId, sectionId, t.text, t.status ?? 'todo', t.p ?? null, t.c ?? null, t.rp ?? null, t.rc ?? null, t.createdBy, now, this.login, this.actor),
      this.touch(projectId, now),
      this.bump(),
    ]);
    return res.results[0] as { id: number; number: number };
  }

  /** Id interno de la tarea #number de un proyecto. */
  async taskId(projectId: string, number: number): Promise<number> {
    await this.check(projectId);
    const id = await this.db.prepare('SELECT id FROM tasks WHERE project_id = ? AND number = ?').bind(projectId, number).first<number>('id');
    if (!id) throw new NotFound(`No existe la tarea #${number} en este proyecto`);
    return id;
  }

  async getTask(id: number): Promise<Task & { projectId: string; sectionName: string }> {
    const [task, comments] = await this.db.batch([
      this.db.prepare('SELECT t.*, s.name AS section_name FROM tasks t JOIN sections s ON s.id = t.section_id WHERE t.id = ?').bind(id),
      this.db.prepare('SELECT * FROM comments WHERE task_id = ? ORDER BY id').bind(id),
    ]);
    const row = task.results[0] as unknown as (TaskRow & { section_name: string }) | undefined;
    if (!row) throw new NotFound('No existe esa tarea');
    await this.check(row.project_id).catch(() => {
      throw new NotFound('No existe esa tarea');
    });
    return { ...toTask(row, (comments.results as unknown as CommentRow[]).map(toComment)), projectId: row.project_id, sectionName: row.section_name };
  }

  async updateTask(id: number, changes: TaskChanges) {
    const current = await this.getTask(id);
    if (changes.sectionId !== undefined && (await this.sectionProject(changes.sectionId)) !== current.projectId) {
      throw new NotFound('Esa categoría es de otro proyecto');
    }
    const columns: Record<keyof TaskChanges, string> = { text: 'text', status: 'status', p: 'p', c: 'c', rp: 'rp', rc: 'rc', sectionId: 'section_id' };
    const fields = (Object.keys(columns) as (keyof TaskChanges)[]).filter((k) => changes[k] !== undefined);
    if (!fields.length) return;
    const now = Date.now();
    await this.db.batch([
      this.db
        .prepare(`UPDATE tasks SET ${fields.map((k) => `${columns[k]} = ?`).join(', ')}, updated_at = ?, updated_by = ? WHERE id = ?`)
        .bind(...fields.map((k) => changes[k] ?? null), now, this.actor, id),
      this.touch(current.projectId, now),
      this.bump(),
    ]);
  }

  /**
   * Mueve una tarea a una categoría y, si hay `anchor`, junto a esa tarea (antes o después en orden de #).
   * Los números del tramo entre la posición vieja y la nueva se reparten en el nuevo orden: el resto
   * de tareas (y los huecos) no cambian.
   */
  async moveTask(id: number, sectionId: number, anchor?: { id: number; place: 'before' | 'after' }) {
    const task = await this.getTask(id);
    if ((await this.sectionProject(sectionId)) !== task.projectId) throw new NotFound('Esa categoría es de otro proyecto');
    const { results: all } = await this.db
      .prepare('SELECT id, number FROM tasks WHERE project_id = ? ORDER BY number')
      .bind(task.projectId)
      .all<{ id: number; number: number }>();
    const updates: D1PreparedStatement[] = [];
    if (anchor && anchor.id !== id) {
      const rest = all.filter((t) => t.id !== id);
      const at = rest.findIndex((t) => t.id === anchor.id);
      if (at < 0) throw new NotFound('Esa tarea es de otro proyecto');
      const order = [...rest];
      const to = anchor.place === 'before' ? at : at + 1;
      order.splice(to, 0, all.find((t) => t.id === id)!);
      const from = all.findIndex((t) => t.id === id);
      const lo = Math.min(from, to);
      const hi = Math.max(from, to);
      const numbers = all.slice(lo, hi + 1).map((t) => t.number); // ya en orden ascendente
      const changed = order.slice(lo, hi + 1).map((t, k) => ({ id: t.id, number: numbers[k] })).filter((t, k) => t.number !== order[lo + k].number);
      // Dos pasos (negativos primero) para no chocar con el índice único (project_id, number).
      for (const t of changed) updates.push(this.db.prepare('UPDATE tasks SET number = -number WHERE id = ?').bind(t.id));
      for (const t of changed) updates.push(this.db.prepare('UPDATE tasks SET number = ? WHERE id = ?').bind(t.number, t.id));
    }
    const now = Date.now();
    await this.db.batch([
      ...updates,
      this.db.prepare('UPDATE tasks SET section_id = ?, updated_at = ?, updated_by = ? WHERE id = ?').bind(sectionId, now, this.actor, id),
      this.touch(task.projectId, now),
      this.bump(),
    ]);
  }

  async deleteTask(id: number) {
    const { projectId } = await this.getTask(id);
    await this.db.batch([this.db.prepare('DELETE FROM tasks WHERE id = ?').bind(id), this.touch(projectId, Date.now()), this.bump()]);
  }

  // ── Comentarios ──

  async addComment(taskId: number, author: Author, text: string): Promise<number> {
    const { projectId } = await this.getTask(taskId);
    const now = Date.now();
    const [res] = await this.db.batch([
      this.db
        .prepare('INSERT INTO comments (task_id, author, login, text, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id')
        .bind(taskId, author, this.login, text, now),
      this.db.prepare('UPDATE tasks SET updated_at = ?, updated_by = ? WHERE id = ?').bind(now, this.actor, taskId),
      this.touch(projectId, now),
      this.bump(),
    ]);
    return (res.results[0] as { id: number }).id;
  }

  async deleteComment(id: number) {
    const projectId = await this.db
      .prepare('SELECT t.project_id FROM comments c JOIN tasks t ON t.id = c.task_id WHERE c.id = ?')
      .bind(id)
      .first<string>('project_id');
    if (!projectId) throw new NotFound('No existe ese comentario');
    await this.check(projectId).catch(() => {
      throw new NotFound('No existe ese comentario');
    });
    const [res] = await this.db.batch([this.db.prepare('DELETE FROM comments WHERE id = ?').bind(id), this.bump()]);
    if (!res.meta.changes) throw new NotFound('No existe ese comentario');
  }

  // ── Compartir (solo el dueño) ──

  async members(projectId: string): Promise<string[]> {
    await this.check(projectId);
    const { results } = await this.db.prepare('SELECT login FROM project_members WHERE project_id = ? ORDER BY added_at').bind(projectId).all<{ login: string }>();
    return results.map((r) => r.login);
  }

  async addMember(projectId: string, login: string, ownerLogin: string) {
    this.ownerOnly();
    await this.getProject(projectId);
    const l = login.toLowerCase();
    if (l === ownerLogin.toLowerCase()) throw new Forbidden('Ese es el dueño: ya tiene acceso');
    await this.db.batch([
      this.db.prepare('INSERT OR IGNORE INTO project_members (project_id, login, added_at) VALUES (?, ?, ?)').bind(projectId, l, Date.now()),
      this.bump(),
    ]);
  }

  async removeMember(projectId: string, login: string) {
    this.ownerOnly();
    const l = login.toLowerCase();
    const [res] = await this.db.batch([
      this.db.prepare('DELETE FROM project_members WHERE project_id = ? AND login = ?').bind(projectId, l),
      this.db.prepare('DELETE FROM presence WHERE project_id = ? AND login = ?').bind(projectId, l),
      this.bump(),
    ]);
    if (!res.meta.changes) throw new NotFound('No estaba compartido con esa cuenta');
  }

  /** ¿Puede entrar? El dueño siempre; los demás, si tienen algún proyecto compartido. */
  async canEnter(login: string, ownerLogin: string): Promise<boolean> {
    if (login.toLowerCase() === ownerLogin.toLowerCase()) return true;
    return !!(await this.db.prepare('SELECT 1 AS ok FROM project_members WHERE login = ? LIMIT 1').bind(login.toLowerCase()).first('ok'));
  }

  // ── Presencia (no sube la versión) ──

  /** Avisa de que sigue en el proyecto (y qué tarea edita). */
  async heartbeat(projectId: string, client: 'web' | 'agent', editing: number | null = null) {
    if (!this.viewer) return;
    await this.check(projectId);
    await this.db
      .prepare(
        `INSERT INTO presence (project_id, login, client, editing, seen_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (project_id, login, client) DO UPDATE SET editing = excluded.editing, seen_at = excluded.seen_at`,
      )
      .bind(projectId, this.viewer.login.toLowerCase(), client, editing, Date.now())
      .run();
  }

  async leave(projectId: string) {
    if (!this.viewer) return;
    await this.db.prepare("DELETE FROM presence WHERE project_id = ? AND login = ? AND client = 'web'").bind(projectId, this.viewer.login.toLowerCase()).run();
  }

  async online(projectId: string): Promise<Presence[]> {
    await this.check(projectId);
    const now = Date.now();
    const { results } = await this.db
      .prepare(
        `SELECT login, client, editing, seen_at FROM presence
         WHERE project_id = ? AND seen_at > CASE client WHEN 'web' THEN ? ELSE ? END ORDER BY login, client`,
      )
      .bind(projectId, now - PRESENCE_TTL.web, now - PRESENCE_TTL.agent)
      .all<{ login: string; client: 'web' | 'agent'; editing: number | null; seen_at: number }>();
    return results.map((r) => ({ login: r.login, client: r.client, editing: r.editing, seenAt: r.seen_at }));
  }

  // ── Sesiones de la web ──

  async createSession(tokenHash: string, login: string, ttlMs: number) {
    const now = Date.now();
    await this.db.batch([
      this.db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
      this.db.prepare('INSERT INTO sessions (token_hash, login, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(tokenHash, login, now, now + ttlMs),
    ]);
  }

  sessionLogin(tokenHash: string): Promise<string | null> {
    return this.db.prepare('SELECT login FROM sessions WHERE token_hash = ? AND expires_at > ?').bind(tokenHash, Date.now()).first<string>('login');
  }

  async deleteSession(tokenHash: string) {
    await this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
  }
}

export const isStatus = (s: unknown): s is Status => (STATUSES as readonly unknown[]).includes(s);
