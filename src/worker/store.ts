// D1 access. Every write bumps the `version` counter in the same batch, so the web reloads.
// With `viewer`, only what is theirs is seen and touched: the owner, everything; a collaborator, the projects shared with them.

import { can, canAssign, COMPLEXITY_KEYS, DEFAULT_MODELS, emptyCounts, slug, STATUSES } from '../shared/model';
import type { Author, Capability, Comment, Member, ModelMap, Presence, ProjectDetail, ProjectKind, ProjectSummary, Role, Section, Status, Task } from '../shared/model';

export class NotFound extends Error {}
/** Only the owner can do this. */
export class Forbidden extends Error {}

/** Who makes the request and through what (the web or their agent). */
export interface Viewer {
  login: string;
  owner: boolean;
  via: 'web' | 'agent';
}

const DENIED: Record<Capability, string> = {
  idea: 'You cannot propose ideas in this project',
  edit: 'With the feedback role you can only propose ideas',
  delete: 'Your role cannot delete: it takes admin or owner',
  manage: 'Only an admin or owner can edit the project',
  share: 'Only an admin or owner can share the project',
  destroy: 'Only an owner can delete the project',
};

/** How long without a ping before no longer counting as present. */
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
  /** Without `viewer` (scripts, tests): full access. */
  constructor(
    private db: D1Database,
    readonly viewer?: Viewer,
  ) {}

  private get restricted() {
    return !!this.viewer && !this.viewer.owner;
  }
  /** What is stored as the author of the change. */
  private get actor(): string | null {
    if (!this.viewer) return null;
    return this.viewer.via === 'agent' ? `${this.viewer.login}/agent` : this.viewer.login;
  }
  private get login(): string | null {
    return this.viewer?.login ?? null;
  }

  private allowed: Promise<Map<string, Role>> | null = null;
  /** Projects shared with the collaborator and their role in each (one query per request). */
  private sharedWithMe() {
    return (this.allowed ??= this.db
      .prepare('SELECT project_id, role FROM project_members WHERE login = ?')
      .bind(this.viewer!.login.toLowerCase())
      .all<{ project_id: string; role: Role }>()
      .then((r) => new Map(r.results.map((x) => [x.project_id, x.role]))));
  }
  /** My role in the project (the owner: owner). If they cannot see it, «not found» (which projects exist is not revealed). */
  async check(projectId: string): Promise<Role> {
    if (!this.restricted) return 'owner';
    const role = (await this.sharedWithMe()).get(projectId);
    if (!role) throw new NotFound('That project does not exist');
    return role;
  }
  /** Requires a permission in the project according to the role. */
  async need(projectId: string, cap: Capability): Promise<Role> {
    const role = await this.check(projectId);
    if (!can(role, cap)) throw new Forbidden(DENIED[cap]);
    return role;
  }
  ownerOnly() {
    if (this.restricted) throw new Forbidden('Only the owner can do this');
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

  // ── Projects ──

  async listProjects(): Promise<ProjectSummary[]> {
    const [projects, counts, members] = await this.db.batch([
      this.db.prepare('SELECT * FROM projects ORDER BY position, created_at'),
      this.db.prepare('SELECT project_id, status, COUNT(*) AS n FROM tasks GROUP BY project_id, status'),
      this.db.prepare('SELECT project_id, login, role FROM project_members ORDER BY added_at'),
    ]);
    const byMembers = new Map<string, Member[]>();
    for (const m of members.results as { project_id: string; login: string; role: Role }[]) {
      byMembers.set(m.project_id, [...(byMembers.get(m.project_id) ?? []), { login: m.login, role: m.role }]);
    }
    const mine = this.restricted ? await this.sharedWithMe() : null;
    const byProject = new Map<string, ProjectSummary['counts']>();
    for (const row of counts.results as { project_id: string; status: Status; n: number }[]) {
      const c = byProject.get(row.project_id) ?? emptyCounts();
      c[row.status] = row.n;
      byProject.set(row.project_id, c);
    }
    return (projects.results as unknown as ProjectRow[])
      .filter((r) => !mine || mine.has(r.id))
      .map((r) => ({ ...toProject(r), counts: byProject.get(r.id) ?? emptyCounts(), members: byMembers.get(r.id) ?? [], role: mine?.get(r.id) ?? 'owner' }));
  }

  async getProject(id: string): Promise<ProjectDetail> {
    const role = await this.check(id);
    const [project, sections, tasks, comments, members] = await this.db.batch([
      this.db.prepare('SELECT * FROM projects WHERE id = ?').bind(id),
      this.db.prepare('SELECT id, name, position, status FROM sections WHERE project_id = ? ORDER BY position, id').bind(id),
      this.db.prepare('SELECT * FROM tasks WHERE project_id = ? ORDER BY id').bind(id),
      this.db
        .prepare('SELECT c.* FROM comments c JOIN tasks t ON t.id = c.task_id WHERE t.project_id = ? ORDER BY c.id')
        .bind(id),
      this.db.prepare('SELECT login, role FROM project_members WHERE project_id = ? ORDER BY added_at').bind(id),
    ]);
    const row = project.results[0] as unknown as ProjectRow | undefined;
    if (!row) throw new NotFound('That project does not exist');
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
      members: (members.results as { login: string; role: Role }[]).map((m) => ({ login: m.login, role: m.role })),
      role,
    };
  }

  /** Looks up by id or by name (case-insensitive), so the agent can say "My Project". */
  async resolveProject(ref: string): Promise<string> {
    const { results } = await this.db
      .prepare('SELECT id FROM projects WHERE id = ?1 OR lower(name) = lower(?1) ORDER BY id = ?1 DESC')
      .bind(ref.trim())
      .all<{ id: string }>();
    const mine = this.restricted ? await this.sharedWithMe() : null;
    if (mine) results.splice(0, results.length, ...results.filter((r) => mine.has(r.id)));
    if (!results.length) throw new NotFound(`There is no project "${ref}". Use list_projects to see them.`);
    if (results.length > 1 && results[0].id !== ref.trim()) {
      throw new NotFound(`Several projects are called "${ref}": use the id (${results.map((r) => r.id).join(', ')}).`);
    }
    return results[0].id;
  }

  async createProject(input: { name: string; kind: ProjectKind; repo?: string | null; description?: string | null }, firstSection = 'Tasks') {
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
    await this.need(id, 'manage');
    const fields = (['name', 'kind', 'repo', 'description'] as const).filter((k) => patch[k] !== undefined).map((k) => [k, patch[k]] as const);
    if (!fields.length) return;
    const now = Date.now();
    const [res] = await this.db.batch([
      this.db
        .prepare(`UPDATE projects SET ${fields.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
        .bind(...fields.map(([, v]) => v ?? null), now, id),
      this.bump(),
    ]);
    if (!res.meta.changes) throw new NotFound('That project does not exist');
  }

  async deleteProject(id: string) {
    await this.need(id, 'destroy');
    const [res] = await this.db.batch([this.db.prepare('DELETE FROM projects WHERE id = ?').bind(id), this.bump()]);
    if (!res.meta.changes) throw new NotFound('That project does not exist');
  }

  // ── Categories ──

  async addSection(projectId: string, name: string, status: Status | null = null): Promise<number> {
    await this.need(projectId, 'edit');
    const now = Date.now();
    const [res] = await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO sections (project_id, name, position, status)
           VALUES (?1, ?2, (SELECT COALESCE(MAX(position), 0) + 1 FROM sections WHERE project_id = ?1), ?3) RETURNING id`,
        )
        .bind(projectId, name, status),
      this.touch(projectId, now),
      this.bump(),
    ]);
    return (res.results[0] as { id: number }).id;
  }

  /** The category with that name (case-insensitive) or a new one. */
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
    return id ?? this.addSection(projectId, 'Tasks');
  }

  private async sectionProject(id: number): Promise<string> {
    const projectId = await this.db.prepare('SELECT project_id FROM sections WHERE id = ?').bind(id).first<string>('project_id');
    if (!projectId) throw new NotFound('That category does not exist');
    await this.check(projectId).catch(() => {
      throw new NotFound('That category does not exist');
    });
    return projectId;
  }

  async renameSection(id: number, name: string) {
    const projectId = await this.sectionProject(id);
    await this.need(projectId, 'edit');
    await this.db.batch([
      this.db.prepare('UPDATE sections SET name = ? WHERE id = ?').bind(name, id),
      this.touch(projectId, Date.now()),
      this.bump(),
    ]);
  }

  /** Deletes the category with its tasks: admin or owner. */
  async deleteSection(id: number) {
    const projectId = await this.sectionProject(id);
    await this.need(projectId, 'delete');
    await this.db.batch([this.db.prepare('DELETE FROM sections WHERE id = ?').bind(id), this.touch(projectId, Date.now()), this.bump()]);
  }

  // ── Tasks ──

  /** Creates the task with the lowest free number in the project (a deleted task's number is reused). */
  async addTask(sectionId: number, t: NewTask): Promise<{ id: number; number: number }> {
    const projectId = await this.sectionProject(sectionId);
    const role = await this.check(projectId);
    // feedback only proposes ideas.
    if (!can(role, 'edit') && !(can(role, 'idea') && t.status === 'idea')) throw new Forbidden('With the feedback role you can only create ideas (status idea)');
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

  /** Internal id of task #number in a project. */
  async taskId(projectId: string, number: number): Promise<number> {
    await this.check(projectId);
    const id = await this.db.prepare('SELECT id FROM tasks WHERE project_id = ? AND number = ?').bind(projectId, number).first<number>('id');
    if (!id) throw new NotFound(`There is no task #${number} in this project`);
    return id;
  }

  async getTask(id: number): Promise<Task & { projectId: string; sectionName: string }> {
    const [task, comments] = await this.db.batch([
      this.db.prepare('SELECT t.*, s.name AS section_name FROM tasks t JOIN sections s ON s.id = t.section_id WHERE t.id = ?').bind(id),
      this.db.prepare('SELECT * FROM comments WHERE task_id = ? ORDER BY id').bind(id),
    ]);
    const row = task.results[0] as unknown as (TaskRow & { section_name: string }) | undefined;
    if (!row) throw new NotFound('That task does not exist');
    await this.check(row.project_id).catch(() => {
      throw new NotFound('That task does not exist');
    });
    return { ...toTask(row, (comments.results as unknown as CommentRow[]).map(toComment)), projectId: row.project_id, sectionName: row.section_name };
  }

  async updateTask(id: number, changes: TaskChanges) {
    const current = await this.getTask(id);
    await this.need(current.projectId, 'edit');
    if (changes.sectionId !== undefined && (await this.sectionProject(changes.sectionId)) !== current.projectId) {
      throw new NotFound('That category belongs to another project');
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
   * Moves a task to a category and, if there is an `anchor`, next to that task (before or after in # order).
   * The numbers between the old and new position are redistributed in the new order: the other
   * tasks (and gaps) do not change.
   */
  async moveTask(id: number, sectionId: number, anchor?: { id: number; place: 'before' | 'after' }) {
    const task = await this.getTask(id);
    await this.need(task.projectId, 'edit');
    if ((await this.sectionProject(sectionId)) !== task.projectId) throw new NotFound('That category belongs to another project');
    const { results: all } = await this.db
      .prepare('SELECT id, number FROM tasks WHERE project_id = ? ORDER BY number')
      .bind(task.projectId)
      .all<{ id: number; number: number }>();
    const updates: D1PreparedStatement[] = [];
    if (anchor && anchor.id !== id) {
      const rest = all.filter((t) => t.id !== id);
      const at = rest.findIndex((t) => t.id === anchor.id);
      if (at < 0) throw new NotFound('That task belongs to another project');
      const order = [...rest];
      const to = anchor.place === 'before' ? at : at + 1;
      order.splice(to, 0, all.find((t) => t.id === id)!);
      const from = all.findIndex((t) => t.id === id);
      const lo = Math.min(from, to);
      const hi = Math.max(from, to);
      const numbers = all.slice(lo, hi + 1).map((t) => t.number); // already in ascending order
      const changed = order.slice(lo, hi + 1).map((t, k) => ({ id: t.id, number: numbers[k] })).filter((t, k) => t.number !== order[lo + k].number);
      // Two steps (negatives first) to avoid clashing with the unique index (project_id, number).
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
    await this.need(projectId, 'delete');
    await this.db.batch([this.db.prepare('DELETE FROM tasks WHERE id = ?').bind(id), this.touch(projectId, Date.now()), this.bump()]);
  }

  // ── Comments ──

  async addComment(taskId: number, author: Author, text: string): Promise<number> {
    const { projectId } = await this.getTask(taskId);
    await this.need(projectId, 'edit');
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
    if (!projectId) throw new NotFound('That comment does not exist');
    await this.check(projectId).catch(() => {
      throw new NotFound('That comment does not exist');
    });
    await this.need(projectId, 'delete');
    const [res] = await this.db.batch([this.db.prepare('DELETE FROM comments WHERE id = ?').bind(id), this.bump()]);
    if (!res.meta.changes) throw new NotFound('That comment does not exist');
  }

  /** Archives all done tasks at once (whole project or one category). Returns how many. */
  async archiveDone(projectId: string, sectionId?: number): Promise<number> {
    await this.need(projectId, 'edit');
    if (sectionId !== undefined && (await this.sectionProject(sectionId)) !== projectId) throw new NotFound('That category belongs to another project');
    const now = Date.now();
    const [res] = await this.db.batch([
      this.db
        .prepare(`UPDATE tasks SET status = 'archived', updated_at = ?, updated_by = ? WHERE project_id = ? AND status = 'done'${sectionId !== undefined ? ' AND section_id = ?' : ''}`)
        .bind(now, this.actor, projectId, ...(sectionId !== undefined ? [sectionId] : [])),
      this.touch(projectId, now),
      this.bump(),
    ]);
    return res.meta.changes ?? 0;
  }

  // ── Sharing: admin or owner (admin only with roles up to admin) ──

  async members(projectId: string): Promise<Member[]> {
    await this.check(projectId);
    const { results } = await this.db
      .prepare('SELECT login, role FROM project_members WHERE project_id = ? ORDER BY added_at')
      .bind(projectId)
      .all<Member>();
    return results;
  }

  private memberRole(projectId: string, login: string) {
    return this.db.prepare('SELECT role FROM project_members WHERE project_id = ? AND login = ?').bind(projectId, login).first<Role>('role');
  }

  /** Adds someone with a role, or changes their role if already a member. */
  async addMember(projectId: string, login: string, role: Role, ownerLogin: string) {
    const mine = await this.need(projectId, 'share');
    await this.getProject(projectId);
    const l = login.toLowerCase();
    if (l === ownerLogin.toLowerCase()) throw new Forbidden('That is the owner: they already have access');
    if (!canAssign(mine, role)) throw new Forbidden('An admin can only grant roles up to admin');
    const current = await this.memberRole(projectId, l);
    if (current && !canAssign(mine, current)) throw new Forbidden('You cannot change an owner');
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO project_members (project_id, login, role, added_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (project_id, login) DO UPDATE SET role = excluded.role`,
        )
        .bind(projectId, l, role, Date.now()),
      this.bump(),
    ]);
  }

  async setRole(projectId: string, login: string, role: Role, ownerLogin: string) {
    if (!(await this.memberRole(projectId, login.toLowerCase()))) {
      await this.check(projectId);
      throw new NotFound('It was not shared with that account');
    }
    await this.addMember(projectId, login, role, ownerLogin);
  }

  async removeMember(projectId: string, login: string) {
    const mine = await this.need(projectId, 'share');
    const l = login.toLowerCase();
    const current = await this.memberRole(projectId, l);
    if (!current) throw new NotFound('It was not shared with that account');
    if (!canAssign(mine, current)) throw new Forbidden('You cannot remove an owner');
    await this.db.batch([
      this.db.prepare('DELETE FROM project_members WHERE project_id = ? AND login = ?').bind(projectId, l),
      this.db.prepare('DELETE FROM presence WHERE project_id = ? AND login = ?').bind(projectId, l),
      this.bump(),
    ]);
  }

  // ── Owner settings ──

  /** Model and effort by complexity (anything missing, default). */
  async models(): Promise<ModelMap> {
    const raw = await this.db.prepare("SELECT value FROM settings WHERE key = 'models'").first<string>('value');
    let saved: Partial<ModelMap> = {};
    try {
      saved = raw ? JSON.parse(raw) : {};
    } catch {}
    return Object.fromEntries(COMPLEXITY_KEYS.map((k) => [k, saved[k] ?? DEFAULT_MODELS[k]])) as ModelMap;
  }

  async setModels(models: ModelMap) {
    this.ownerOnly();
    await this.db.batch([
      this.db
        .prepare("INSERT INTO settings (key, value, updated_at) VALUES ('models', ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
        .bind(JSON.stringify(models), Date.now()),
      this.bump(),
    ]);
  }

  /** Can they sign in? The owner always; others, if they have a shared project. */
  async canEnter(login: string, ownerLogin: string): Promise<boolean> {
    if (login.toLowerCase() === ownerLogin.toLowerCase()) return true;
    return !!(await this.db.prepare('SELECT 1 AS ok FROM project_members WHERE login = ? LIMIT 1').bind(login.toLowerCase()).first('ok'));
  }

  // ── Presence (does not bump the version) ──

  /** Signals that they are still in the project (and which task they edit). */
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

  // ── Web sessions ──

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
