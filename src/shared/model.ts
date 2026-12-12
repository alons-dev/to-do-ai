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
/** Modelo con el que el agente resuelve la tarea, según la complejidad que fija el dueño. */
export const MODEL = ['Haiku 5.5', 'Sonnet 5.5', 'Opus 5.5 · esfuerzo alto', 'Opus 5.5 · esfuerzo máximo'];
export const DEFAULT_MODEL = 'Opus 5.5 · esfuerzo medio';
export const modelFor = (c: number | null) => (c === null ? DEFAULT_MODEL : MODEL[c]);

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
  /** Con quién está compartido (usuarios de GitHub). */
  members: string[];
}
export interface ProjectDetail {
  project: Project;
  sections: Section[];
  members?: string[];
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
export function slug(name: string, taken: Iterable<string>): string {
  const base =
    name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'proyecto';
  const used = new Set(taken);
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
  { project, sections, members }: ProjectDetail,
  opts: { archived?: boolean; models?: boolean; owner?: string } = {},
): string {
  const out = [`# ${project.name}`];
  const shared = !!members?.length;
  const info = [
    `id: ${project.id}`,
    project.kind === 'code' ? `proyecto de código${project.repo ? ` · repo: https://github.com/${project.repo}` : ''}` : 'proyecto personal (sin repo)',
  ];
  if (shared) info.push(`compartido: ${[opts.owner, ...members!].filter(Boolean).map((l) => '@' + l).join(', ')}`);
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
      const model = opts.models && (t.status === 'todo' || t.status === 'doing') ? ` (modelo: ${modelFor(t.c)})` : '';
      out.push(`- [${TO_MARK[t.status]}] #${t.number} ${oneLine(t.text)}${meta.length ? ` <!-- ${meta.join(' ')} -->` : ''}${model}`);
      for (const c of t.comments) out.push(`  - ${who(c)}${oneLine(c.text)}`);
    }
  }
  return out.join('\n') + '\n';
}
