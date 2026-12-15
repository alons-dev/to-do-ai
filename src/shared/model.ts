// Model shared by the server (API and MCP connector), the web and the scripts.

/** idea: not ready yet; moves to Pendiente when it is. */
export const STATUSES = ['idea', 'todo', 'doing', 'done', 'archived'] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<Status, string> = {
  idea: 'Idea',
  todo: 'Pendiente',
  doing: 'En progreso',
  done: 'Listo',
  archived: 'Archivado',
};

export const PRIORITY = ['Urgente', 'Alta', 'Media', 'Baja'];
export const COMPLEXITY = ['Muy simple', 'Simple', 'Compleja', 'Muy compleja'];

// ── Model the agent uses for each task, by its complexity ──
// For each complexity the owner picks a Claude model and its effort (Ajustes).

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];
export const EFFORT_LABEL: Record<Effort, string> = { low: 'bajo', medium: 'medio', high: 'alto', xhigh: 'muy alto', max: 'máximo' };
const EFFORT_EN: Record<Effort, string> = { low: 'low', medium: 'medium', high: 'high', xhigh: 'extra high', max: 'max' };

export interface ClaudeModel {
  id: string;
  name: string;
  /** Effort used when none is picked (null: unknown). */
  defaultEffort: Effort | null;
  current: boolean;
}
/** Claude models: current ones first (with their default effort), then older ones. */
export const CLAUDE_MODELS: ClaudeModel[] = [
  { id: 'claude-fable-5-2', name: 'Fable 5.2', defaultEffort: 'high', current: true },
  { id: 'claude-opus-5-5', name: 'Opus 5.5', defaultEffort: 'medium', current: true },
  { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', defaultEffort: 'high', current: true },
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5', defaultEffort: 'medium', current: true },
  ...(
    [
      ['claude-fable-5-1', 'Fable 5.1'],
      ['claude-fable-5', 'Fable 5'],
      ['claude-opus-5', 'Opus 5'],
      ['claude-opus-4-8', 'Opus 4.8'],
      ['claude-opus-4-7', 'Opus 4.7'],
      ['claude-opus-4-6', 'Opus 4.6'],
      ['claude-opus-4-5', 'Opus 4.5'],
      ['claude-sonnet-5', 'Sonnet 5'],
      ['claude-sonnet-4-6', 'Sonnet 4.6'],
      ['claude-sonnet-4-5', 'Sonnet 4.5'],
      ['claude-haiku-4-5', 'Haiku 4.5'],
    ] as const
  ).map(([id, name]) => ({ id, name, defaultEffort: null, current: false })),
];

export interface ModelChoice {
  model: string;
  /** null: the model's default effort. */
  effort: Effort | null;
}
/** Key per complexity: 'none' (no c) and '0'…'3'. */
export const COMPLEXITY_KEYS = ['none', '0', '1', '2', '3'] as const;
export type ComplexityKey = (typeof COMPLEXITY_KEYS)[number];
export type ModelMap = Record<ComplexityKey, ModelChoice>;
export const DEFAULT_MODELS: ModelMap = {
  none: { model: 'claude-opus-5-5', effort: 'medium' },
  '0': { model: 'claude-haiku-5-5', effort: null },
  '1': { model: 'claude-sonnet-5-5', effort: null },
  '2': { model: 'claude-opus-5-5', effort: 'high' },
  '3': { model: 'claude-opus-5-5', effort: 'max' },
};
export const complexityKey = (c: number | null): ComplexityKey => (c === null ? 'none' : (String(c) as ComplexityKey));
const modelName = (id: string) => CLAUDE_MODELS.find((m) => m.id === id)?.name ?? id;
/** «Opus 5.5 · esfuerzo alto» (as the web shows it). */
export const modelLabel = (m: ModelChoice) => modelName(m.model) + (m.effort ? ` · esfuerzo ${EFFORT_LABEL[m.effort]}` : '');
/** For the agent's instructions: «Opus 5.5 (claude-opus-5-5), high effort». */
export const modelLabelEn = (m: ModelChoice) => `${modelName(m.model)} (${m.model})${m.effort ? `, ${EFFORT_EN[m.effort]} effort` : ''}`;
export const modelFor = (c: number | null, models: ModelMap = DEFAULT_MODELS) => modelLabel(models[complexityKey(c)] ?? DEFAULT_MODELS[complexityKey(c)]);

// ── Roles in a shared project ──
// owner: like the owner in that project (can also delete it). admin: everything but deleting the project; invites and removes
// anyone with their role or lower. editor: creates and changes tasks, categories and statuses; does not delete or invite.
// feedback: sees everything, but can only propose ideas.
export const ROLES = ['owner', 'admin', 'editor', 'feedback'] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABEL: Record<Role, string> = { owner: 'Propietario', admin: 'Admin', editor: 'Editor', feedback: 'Feedback' };
export const ROLE_HELP: Record<Role, string> = {
  owner: 'Todo, también borrar el proyecto',
  admin: 'Todo menos borrar el proyecto',
  editor: 'Crea y cambia tareas y categorías; no borra ni invita',
  feedback: 'Lo ve todo; solo propone ideas',
};
const RANK: Record<Role, number> = { feedback: 0, editor: 1, admin: 2, owner: 3 };
/** What can be done in a project. */
export type Capability = 'idea' | 'edit' | 'delete' | 'manage' | 'share' | 'destroy';
const NEEDS: Record<Capability, Role> = { idea: 'feedback', edit: 'editor', delete: 'admin', manage: 'admin', share: 'admin', destroy: 'owner' };
export const can = (role: Role | null | undefined, cap: Capability) => !!role && RANK[role] >= RANK[NEEDS[cap]];
/** Can `me` grant or remove the `target` role? The owner, any; the admin, up to admin. */
export const canAssign = (me: Role | null | undefined, target: Role) => can(me, 'share') && (me === 'owner' || RANK[target] <= RANK.admin);
export interface Member {
  login: string;
  role: Role;
}

export type Author = 'user' | 'agent';
export type ProjectKind = 'code' | 'life';

export interface Comment {
  id: number;
  author: Author;
  /** Who wrote it (or whose agent did). null on older items = the owner. */
  login?: string | null;
  text: string;
  createdAt: number;
}

export interface Task {
  /** Internal key (web API). */
  id: number;
  /** Visible number per project (#1, #2…); a deleted task's number is reused. */
  number: number;
  sectionId: number;
  text: string;
  status: Status;
  p: number | null;
  c: number | null;
  rp: number | null;
  rc: number | null;
  createdBy: Author;
  /** Who created it (or whose agent did). null on older items = the owner. */
  createdLogin?: string | null;
  /** Last change: `login` or `login/agent`. */
  updatedBy?: string | null;
  createdAt: number;
  updatedAt: number;
  comments: Comment[];
}

export interface Section {
  id: number;
  name: string;
  position: number;
  /** Status filter it was created in from the web: while empty, it shows there and in «Todas». */
  status: Status | null;
  tasks: Task[];
}

export interface Project {
  id: string;
  name: string;
  kind: ProjectKind;
  repo: string | null;
  description: string | null;
  position: number;
  createdAt: number;
  updatedAt: number;
}

export type Counts = Record<Status, number>;
export interface ProjectSummary extends Project {
  counts: Counts;
  /** Who it is shared with (GitHub users) and with which role. */
  members: Member[];
  /** My role in the project ('owner' for the owner). */
  role: Role;
}
export interface ProjectDetail {
  project: Project;
  sections: Section[];
  members?: Member[];
  role?: Role;
}

/** Who is in a project right now: on the web (and which task they edit) or through their agent. */
export interface Presence {
  login: string;
  client: 'web' | 'agent';
  editing: number | null;
  seenAt: number;
}

/** `updated_by` → who, and whether it was their agent. */
export function parseActor(v: string | null | undefined): { login: string | null; agent: boolean } {
  if (!v) return { login: null, agent: false };
  const agent = v.endsWith('/agent');
  return { login: agent ? v.slice(0, -6) : v, agent };
}

/** Valid GitHub username. */
export const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

export const emptyCounts = (): Counts => ({ idea: 0, todo: 0, doing: 0, done: 0, archived: 0 });

/** Readable id from the name, without repeating existing ones. */
/** App routes: a project cannot have these ids (its list lives at /<id>). */
export const RESERVED_IDS = ['api', 'auth', 'authorize', 'oauth', 'mcp', 'assets', 'index', 'icon', 'favicon', 'robots', 'manifest'];

export function slug(name: string, taken: Iterable<string>): string {
  const base =
    name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'proyecto';
  // A project's list lives at /<id>: it cannot be named like an app route.
  const used = new Set([...taken, ...RESERVED_IDS]);
  let id = base;
  for (let i = 2; used.has(id); i++) id = `${base}-${i}`;
  return id;
}

// ─── Markdown (import old lists and give context to the agent) ──────────────
// Task: `- [s] text <!-- p=1 c=2 rp=1 rc=2 -->`; s: '?' idea · ' ' todo · '~' doing · 'x' done · 'a' archived.
// Comments: indented lines `  - text`; those starting with `Claude:` are the agent's.

const FROM_MARK: Record<string, Status> = { '?': 'idea', ' ': 'todo', '': 'todo', '~': 'doing', x: 'done', a: 'archived', '-': 'archived' };
const TO_MARK: Record<Status, string> = { idea: '?', todo: ' ', doing: '~', done: 'x', archived: 'a' };
const META_KEYS = ['p', 'c', 'rp', 'rc'] as const;
const asLevel = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 3 ? (v as number) : null);

export interface ParsedTask {
  status: Status;
  text: string;
  p: number | null;
  c: number | null;
  rp: number | null;
  rc: number | null;
  comments: { author: Author; text: string }[];
}
export interface ParsedDoc {
  sections: { name: string; tasks: ParsedTask[] }[];
}

export function parseMarkdown(md: string): ParsedDoc {
  const sections: ParsedDoc['sections'] = [];
  let section: ParsedDoc['sections'][number] | null = null;
  let task: ParsedTask | null = null;
  for (const line of md.replace(/\r\n/g, '\n').split('\n')) {
    const heading = line.match(/^##\s+(.*\S)\s*$/);
    if (heading) {
      section = { name: heading[1], tasks: [] };
      sections.push(section);
      task = null;
      continue;
    }
    if (!section) continue;
    const item = line.match(/^[-*] \[(.?)\]\s*(.*)$/);
    if (item) {
      let body = item[2].trim();
      const meta: Record<string, number> = {};
      const m = body.match(/\s*<!--(.*?)-->\s*$/);
      if (m) {
        body = body.slice(0, m.index).trim();
        for (const [, k, v] of m[1].matchAll(/(\w+)=(\d)/g)) meta[k] = Number(v);
      }
      task = {
        status: FROM_MARK[item[1].toLowerCase()] ?? 'todo',
        text: body,
        p: asLevel(meta.p),
        c: asLevel(meta.c),
        rp: asLevel(meta.rp),
        rc: asLevel(meta.rc),
        comments: [],
      };
      section.tasks.push(task);
      continue;
    }
    const comment = line.match(/^\s+[-*]\s+(.*\S)\s*$/);
    if (comment && task) {
      const agent = comment[1].match(/^Claude(?: \(@[\w-]+\))?:\s*(.*)$/);
      task.comments.push(agent ? { author: 'agent', text: agent[1] } : { author: 'user', text: comment[1] });
    }
  }
  return { sections: sections.filter((s) => s.name) };
}

const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' ').trim();

/** The project as Markdown: what the agent reads and what gets exported. */
export function toMarkdown(
  { project, sections, members, role }: ProjectDetail,
  opts: { archived?: boolean; models?: boolean | ModelMap; owner?: string } = {},
): string {
  const out = [`# ${project.name}`];
  const shared = !!members?.length;
  const info = [
    `id: ${project.id}`,
    project.kind === 'code' ? `proyecto de código${project.repo ? ` · repo: https://github.com/${project.repo}` : ''}` : 'proyecto personal (sin repo)',
  ];
  if (shared) {
    const people = [...(opts.owner ? [`@${opts.owner} (dueño)`] : []), ...members!.map((m) => `@${m.login} (${m.role})`)];
    info.push(`compartido: ${people.join(', ')}`);
    if (role && role !== 'owner') info.push(`tu rol: ${role}`);
  }
  const models = opts.models === true ? DEFAULT_MODELS : opts.models || null;
  // In a shared project, each comment says who wrote it.
  const who = (c: Comment) => {
    const login = c.login ?? opts.owner;
    if (c.author === 'agent') return shared && login ? `Claude (@${login}): ` : 'Claude: ';
    return shared && login ? `@${login}: ` : '';
  };
  out.push('', info.join(' · '));
  if (project.description) out.push('', project.description.trim());
  for (const s of sections) {
    const tasks = s.tasks.filter((t) => opts.archived || t.status !== 'archived');
    out.push('', `## ${oneLine(s.name)}`, '');
    if (!tasks.length) out.push('_(sin tareas)_');
    for (const t of tasks) {
      const meta = META_KEYS.filter((k) => t[k] !== null).map((k) => `${k}=${t[k]}`);
      const model = models && (t.status === 'todo' || t.status === 'doing') ? ` (modelo: ${modelFor(t.c, models)})` : '';
      out.push(`- [${TO_MARK[t.status]}] #${t.number} ${oneLine(t.text)}${meta.length ? ` <!-- ${meta.join(' ')} -->` : ''}${model}`);
      for (const c of t.comments) out.push(`  - ${who(c)}${oneLine(c.text)}`);
    }
  }
  return out.join('\n') + '\n';
}
