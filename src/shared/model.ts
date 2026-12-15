// Modelo compartido por el servidor (API y conector MCP), la web y los scripts.

/** idea: aún no está lista; pasa a Pendiente cuando lo esté. */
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

// ── Modelo con el que el agente resuelve cada tarea, según su complejidad ──
// El dueño elige, para cada complejidad, un modelo de Claude y su esfuerzo (Ajustes).

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];
export const EFFORT_LABEL: Record<Effort, string> = { low: 'bajo', medium: 'medio', high: 'alto', xhigh: 'muy alto', max: 'máximo' };
const EFFORT_EN: Record<Effort, string> = { low: 'low', medium: 'medium', high: 'high', xhigh: 'extra high', max: 'max' };

export interface ClaudeModel {
  id: string;
  name: string;
  /** Esfuerzo que usa si no se elige otro (null: no se sabe). */
  defaultEffort: Effort | null;
  current: boolean;
}
/** Modelos de Claude: los actuales primero (con su esfuerzo por defecto) y después los anteriores. */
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
  /** null: el esfuerzo por defecto del modelo. */
  effort: Effort | null;
}
/** Clave por complejidad: 'none' (sin c) y '0'…'3'. */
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
/** «Opus 5.5 · esfuerzo alto». */
export const modelLabel = (m: ModelChoice) => modelName(m.model) + (m.effort ? ` · esfuerzo ${EFFORT_LABEL[m.effort]}` : '');
/** Para las instrucciones del agente: «Opus 5.5 (claude-opus-5-5), high effort». */
export const modelLabelEn = (m: ModelChoice) => `${modelName(m.model)} (${m.model})${m.effort ? `, ${EFFORT_EN[m.effort]} effort` : ''}`;
export const modelFor = (c: number | null, models: ModelMap = DEFAULT_MODELS) => modelLabel(models[complexityKey(c)] ?? DEFAULT_MODELS[complexityKey(c)]);

// ── Roles en un proyecto compartido ──
// owner: como el dueño en ese proyecto (también borrarlo). admin: todo menos borrar el proyecto; invita y quita
// a quien tenga su rol o menos. editor: crea y cambia tareas, categorías y estados; no borra ni invita.
// feedback: lo ve todo, pero solo puede proponer ideas.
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
/** Lo que se puede hacer en un proyecto. */
export type Capability = 'idea' | 'edit' | 'delete' | 'manage' | 'share' | 'destroy';
const NEEDS: Record<Capability, Role> = { idea: 'feedback', edit: 'editor', delete: 'admin', manage: 'admin', share: 'admin', destroy: 'owner' };
export const can = (role: Role | null | undefined, cap: Capability) => !!role && RANK[role] >= RANK[NEEDS[cap]];
/** ¿Puede `me` dar o quitar el rol `target`? El owner, cualquiera; el admin, hasta admin. */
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
  /** Quién lo escribió (o de quién es el agente). null en lo antiguo = el dueño. */
  login?: string | null;
  text: string;
  createdAt: number;
}

export interface Task {
  /** Clave interna (API de la web). */
  id: number;
  /** Número visible por proyecto (#1, #2…); el de una tarea borrada se reutiliza. */
  number: number;
  sectionId: number;
  text: string;
  status: Status;
  p: number | null;
  c: number | null;
  rp: number | null;
  rc: number | null;
  createdBy: Author;
  /** Quién la creó (o de quién es el agente). null en lo antiguo = el dueño. */
  createdLogin?: string | null;
  /** Último cambio: `login` o `login/agent`. */
  updatedBy?: string | null;
  createdAt: number;
  updatedAt: number;
  comments: Comment[];
}

export interface Section {
  id: number;
  name: string;
  position: number;
  /** Estado del filtro en el que se creó desde la web: vacía, se ve ahí y en «Todas». */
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
  /** Con quién está compartido (usuarios de GitHub) y con qué rol. */
  members: Member[];
  /** Mi rol en el proyecto ('owner' para el dueño). */
  role: Role;
}
export interface ProjectDetail {
  project: Project;
  sections: Section[];
  members?: Member[];
  role?: Role;
}

/** Quién está ahora en un proyecto: en la web (y qué tarea edita) o con su agente. */
export interface Presence {
  login: string;
  client: 'web' | 'agent';
  editing: number | null;
  seenAt: number;
}

/** `updated_by` → quién y si fue su agente. */
export function parseActor(v: string | null | undefined): { login: string | null; agent: boolean } {
  if (!v) return { login: null, agent: false };
  const agent = v.endsWith('/agent');
  return { login: agent ? v.slice(0, -6) : v, agent };
}

/** Usuario de GitHub válido. */
export const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

export const emptyCounts = (): Counts => ({ idea: 0, todo: 0, doing: 0, done: 0, archived: 0 });

/** Identificador legible a partir del nombre, sin repetir los que ya existen. */
/** Rutas de la app: un proyecto no puede tener estos ids (su lista está en /<id>). */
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
  // La lista de un proyecto vive en /<id>: no puede llamarse como una ruta de la app.
  const used = new Set([...taken, ...RESERVED_IDS]);
  let id = base;
  for (let i = 2; used.has(id); i++) id = `${base}-${i}`;
  return id;
}

// ─── Markdown (importar listas antiguas y dar contexto al agente) ────────────
// Tarea: `- [s] texto <!-- p=1 c=2 rp=1 rc=2 -->`; s: '?' idea · ' ' pendiente · '~' en progreso · 'x' listo · 'a' archivado.
// Comentarios: líneas sangradas `  - texto`; los que empiezan por `Claude:` son del agente.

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

/** El proyecto en Markdown: lo que lee el agente y lo que se exporta. */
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
  // En un proyecto compartido, cada comentario dice de quién es.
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
