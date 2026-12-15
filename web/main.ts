// TODO-AI · la web. Sin framework: el DOM se construye con `el()` (nunca innerHTML: el texto no se interpreta como HTML).

import {
  can,
  canAssign,
  CLAUDE_MODELS,
  COMPLEXITY,
  COMPLEXITY_KEYS,
  EFFORT_LABEL,
  EFFORTS,
  emptyCounts,
  GITHUB_LOGIN,
  modelFor,
  ROLE_HELP,
  ROLE_LABEL,
  ROLES,
  parseActor,
  PRIORITY,
  STATUS_LABEL,
  STATUSES,
  type Author,
  type Capability,
  type Comment,
  type Counts,
  type Effort,
  type ComplexityKey,
  type Member,
  type ModelChoice,
  type ModelMap,
  type Role,
  type Presence,
  type ProjectDetail,
  type ProjectKind,
  type ProjectSummary,
  type Section,
  type Status,
  type Task,
} from '../src/shared/model';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const has = (v: number | null | undefined): v is number => v !== null && v !== undefined;
const isOpen = (t: Task) => t.status === 'todo' || t.status === 'doing';
/** En «Todas»: lo abierto y las ideas. */
const inAll = (t: Task) => isOpen(t) || t.status === 'idea';

let projectId: string | null = null; // null = portada con los proyectos
let projects: ProjectSummary[] = [];
let detail: ProjectDetail | null = null;
let version: number | null = null;
let filter: Status | null = null;
const expanded = new Set<number>(); // tareas con los detalles abiertos

// ── Quién soy y quién más está (proyectos compartidos) ──
interface Me {
  login: string;
  owner: boolean;
  ownerLogin: string;
  models: ModelMap;
}
let me: Me | null = null;
let online: Presence[] = [];
const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
/** Lo antiguo no guarda autor: es del dueño. */
const whoOf = (login: string | null | undefined) => login ?? me?.ownerLogin ?? null;
const isMe = (login: string | null | undefined) => same(whoOf(login), me?.login);
const isShared = () => !!detail?.members?.length;
/** Mi rol en el proyecto abierto y lo que me deja hacer. */
const myRole = (): Role => detail?.role ?? 'owner';
const allowed = (cap: Capability) => can(myRole(), cap);
const model = (c: number | null) => modelFor(c, me?.models);
/** Tareas que acaba de cambiar otra persona (o un agente): se resaltan unos segundos. */
const live = new Map<number, { by: string; until: number }>();
const LIVE_MS = 6000;
let folded = new Set<number>(); // categorías plegadas (por proyecto, en este navegador)

const foldKey = () => 'todo-ai-folded:' + projectId;
function loadFolded() {
  try {
    folded = new Set(JSON.parse(localStorage.getItem(foldKey()) || '[]'));
  } catch {
    folded = new Set();
  }
}
function rememberFolded() {
  try {
    localStorage.setItem(foldKey(), JSON.stringify([...folded]));
  } catch {}
}

// Orden y filtros del botón «Filtrar» (por proyecto, en este navegador). 'none' = sin valor.
type Level = number | 'none';
type SortKey = 'id' | 'id-desc' | 'p' | 'c' | 'updated';
interface View {
  sort: SortKey;
  p: Level[];
  c: Level[];
  by: Author[];
}
const defaultView = (): View => ({ sort: 'id', p: [], c: [], by: [] });
let view = defaultView();
let toolsOpen = false;
const viewKey = () => 'todo-ai-view:' + projectId;
function loadView() {
  try {
    view = { ...defaultView(), ...JSON.parse(localStorage.getItem(viewKey()) || '{}') };
  } catch {
    view = defaultView();
  }
}
function setView(changes: Partial<View>) {
  view = { ...view, ...changes };
  try {
    localStorage.setItem(viewKey(), JSON.stringify(view));
  } catch {}
  render();
}
const activeFilters = () => view.p.length + view.c.length + view.by.length;
const matches = (t: Task) =>
  (!view.p.length || view.p.includes(t.p ?? 'none')) && (!view.c.length || view.c.includes(t.c ?? 'none')) && (!view.by.length || view.by.includes(t.createdBy));
/** Sin valor, al final; a igualdad, por número. */
const byLevel = (k: 'p' | 'c') => (a: Task, b: Task) => (has(a[k]) ? a[k]! : 9) - (has(b[k]) ? b[k]! : 9) || a.number - b.number;
const SORTS: Record<SortKey, [string, (a: Task, b: Task) => number]> = {
  id: ['# ascendente', (a, b) => a.number - b.number],
  'id-desc': ['# descendente', (a, b) => b.number - a.number],
  p: ['Prioridad', byLevel('p')],
  c: ['Complejidad', byLevel('c')],
  updated: ['Último cambio', (a, b) => b.updatedAt - a.updatedAt],
};

// ── DOM ──
type Child = Node | string | null | undefined | false | Child[];
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = String(v);
    else if (k === 'style') node.style.cssText = String(v); // CSSOM: lo permite la CSP (un atributo style no)
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v as EventListener);
    else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? '' : String(v));
  }
  const add = (c: Child) => {
    if (Array.isArray(c)) c.forEach(add);
    else if (c !== null && c !== undefined && c !== false) node.append(c);
  };
  children.forEach(add);
  return node;
}

/** Texto con `código` y enlaces. */
function rich(text: string): Child[] {
  return text
    .split(/(`[^`]+`|https?:\/\/[^\s)]+)/g)
    .filter(Boolean)
    .map((part) => {
      if (part[0] === '`') return el('code', {}, part.slice(1, -1));
      if (/^https?:/.test(part)) return el('a', { href: part, target: '_blank', rel: 'noreferrer' }, part.replace(/^https?:\/\//, ''));
      return part;
    });
}

const dot = (status: Status) => el('span', { class: 'dot s-' + status });

function setSaved(text: string, err = false) {
  const s = $('saved');
  s.textContent = text;
  s.className = 'saved' + (err ? ' err' : '');
}

// ── Servidor ──
class Unauthorized extends Error {}

async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch('/api' + path, {
    method,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? (method === 'GET' ? undefined : '{}') : JSON.stringify(body),
  });
  if (r.status === 401) throw new Unauthorized();
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as { error?: string }).error || 'Error ' + r.status);
  return data as T;
}

/** Guarda un cambio y vuelve a pedir la lista (la fuente de verdad es el servidor). */
let saving = Promise.resolve();
function change(method: string, path: string, body?: unknown, after?: (result: any) => void) {
  render();
  setSaved('Guardando…');
  saving = saving.then(async () => {
    try {
      const result = await api(method, path, body);
      after?.(result);
      await refresh();
      setSaved(''); // sin «Guardado»: solo se avisa mientras guarda o si falla
    } catch (e) {
      handleError(e);
      await refresh().catch(() => {});
    }
  });
  return saving;
}

function handleError(e: unknown) {
  if (e instanceof Unauthorized) return showLogin();
  setSaved(e instanceof Error ? e.message : 'No se pudo guardar', true);
}

async function refresh() {
  const [v, who] = await Promise.all([api<{ version: number }>('GET', '/version'), api<Me>('GET', '/me')]);
  version = v.version;
  me = who; // también trae los modelos, que el dueño puede cambiar
  if (projectId) {
    const id = projectId;
    const d = await api<ProjectDetail>('GET', '/projects/' + id).catch((e) => {
      if (e instanceof Unauthorized) throw e;
      go('/', true);
      return null;
    });
    if (id !== projectId || !d) return;
    markLive(detail, d);
    detail = d;
    // Al entrar en un proyecto compartido (o al compartirlo), los demás te ven enseguida.
    if (isShared() && Date.now() - lastBeat > 14000) heartbeat();
  } else {
    projects = await api<ProjectSummary[]>('GET', '/projects');
  }
  render();
}

/** Compara con lo que había y resalta lo que cambió otra persona o un agente. */
function markLive(before: ProjectDetail | null, after: ProjectDetail) {
  if (!before || before.project.id !== after.project.id) return;
  const old = new Map(before.sections.flatMap((s) => s.tasks).map((t) => [t.id, t.updatedAt]));
  const now = Date.now();
  for (const t of after.sections.flatMap((s) => s.tasks)) {
    if (old.get(t.id) === t.updatedAt) continue;
    const { login, agent } = parseActor(t.updatedBy ?? (old.has(t.id) ? null : t.createdLogin));
    if (!agent && isMe(login)) continue; // lo he hecho yo
    live.set(t.id, { by: agent ? (isMe(login) ? 'Tu Claude' : 'Claude de ' + whoOf(login)) : whoOf(login) ?? '', until: now + LIVE_MS });
  }
  if (live.size) setTimeout(() => !typing() && render(), LIVE_MS + 50);
}

function showLogin() {
  for (const id of ['home', 'project', 'back', 'search-btn', 'settings-btn', 'connect-btn', 'logout-btn']) $(id).hidden = true;
  me = null;
  $('login').hidden = false;
  // Tras entrar, vuelve a la misma lista.
  $<HTMLAnchorElement>('login-link').href = '/auth/login?next=' + encodeURIComponent(location.pathname);
  document.body.classList.add('logged-out'); // la tarjeta de entrada ya lleva el nombre
  $('title').textContent = 'TODO-AI';
  $('subtitle').replaceChildren();
  setSaved('');
}

// ── Direcciones: / = portada; /<id> = lista de un proyecto ──
/** El id del proyecto de la dirección actual, o null en la portada. */
const pathId = () => location.pathname.match(/^\/([\w-]+)\/?$/)?.[1] ?? null;
/** Navega sin recargar (`replace`: sin dejar la página anterior en el historial). */
function go(path: string, replace = false) {
  if (location.pathname !== path) history[replace ? 'replaceState' : 'pushState'](null, '', path);
  route();
}
// Los enlaces antiguos (#/p/<id>) siguen funcionando.
if (location.hash.startsWith('#/')) history.replaceState(null, '', '/' + (location.hash.match(/^#\/p\/([\w-]+)/)?.[1] ?? ''));
window.addEventListener('popstate', route);
$('back').addEventListener('click', (e) => {
  e.preventDefault();
  go('/');
});

async function route() {
  const id = pathId();
  if (id !== projectId) {
    if (projectId && isShared()) api('DELETE', `/projects/${projectId}/presence`).catch(() => {});
    projectId = id;
    detail = null;
    online = [];
    live.clear();
    lastBeat = 0;
    filter = null;
    draft = null;
    expanded.clear();
    closeMenu();
    if (id) {
      loadFolded();
      loadView();
      toolsOpen = false;
    }
  }
  $('home').hidden = !!id;
  $('project').hidden = !id;
  $('back').hidden = !id;
  if (!id) {
    $('title').textContent = 'Proyectos';
    $('subtitle').replaceChildren();
    document.title = 'TODO-AI';
  }
  try {
    me ??= await api<Me>('GET', '/me');
    await refresh();
    $('login').hidden = true;
    document.body.classList.remove('logged-out');
    $('search-btn').hidden = !!id;
    $('connect-btn').hidden = false;
    $('settings-btn').hidden = !me?.owner;
    $('logout-btn').hidden = false;
  } catch (e) {
    handleError(e);
  }
}

// Cambios hechos fuera (el agente, otro dispositivo): se recarga si no estás escribiendo ni con un menú abierto.
setInterval(async () => {
  if (document.hidden || !$('login').hidden || menu || drag || document.querySelector('.overlay, .icon.del.armed')) return;
  if (typing()) return;
  try {
    const id = projectId;
    const v = await api<{ version: number; online?: Presence[] }>('GET', '/version' + (id && isShared() ? '?project=' + id : ''));
    const moved = !!v.online && id === projectId && setOnline(v.online);
    if (v.version !== version) await refresh();
    else if (moved) render();
    if ($('saved').classList.contains('err') && $('saved').textContent === 'Sin conexión') setSaved('');
  } catch (e) {
    if (e instanceof Unauthorized) showLogin();
    else setSaved('Sin conexión', true);
  }
}, 4000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && $('login').hidden && !typing()) refresh().catch(handleError);
  if (!document.hidden) heartbeat();
});

/** Guarda quién está; true si cambió algo que se ve. */
function setOnline(list: Presence[]) {
  const key = (l: Presence[]) => JSON.stringify(l.map((p) => [p.login, p.client, p.editing]));
  const changed = key(list) !== key(online);
  online = list;
  return changed;
}

// En un proyecto compartido, la web avisa de que sigues ahí cada 15 s (y al empezar o dejar de editar una tarea).
let editingTask: number | null = null;
let lastBeat = 0;
async function heartbeat() {
  const id = projectId;
  if (!id || !isShared() || document.hidden || !$('login').hidden) return;
  lastBeat = Date.now();
  try {
    const r = await api<{ online: Presence[] }>('POST', `/projects/${id}/presence`, { editing: editingTask });
    if (id === projectId && setOnline(r.online) && !typing()) render();
  } catch {}
}
setInterval(heartbeat, 15000);
function setEditing(taskId: number | null) {
  if (editingTask === taskId) return;
  editingTask = taskId;
  heartbeat();
}
window.addEventListener('pagehide', () => {
  // keepalive: la petición sale aunque se cierre la página.
  if (projectId && isShared()) fetch(`/api/projects/${projectId}/presence`, { method: 'DELETE', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
});

/** Hay algo a medio escribir: no se repinta para no perderlo. */
function typing() {
  return [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')].some(
    (i) => i.value.trim() && (i.classList.contains('edit') || i === document.activeElement),
  );
}

// ── Edición en línea ──
function inlineEdit(target: HTMLElement, value: string, onDone: (v: string) => void) {
  const input = el('input', { class: 'edit', value });
  let done = false;
  const finish = (ok: boolean) => {
    if (done) return;
    done = true;
    const v = input.value.trim();
    if (ok && v && v !== value) onDone(v);
    else render();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', (e) => e.stopPropagation());
  target.replaceWith(input);
  input.focus();
  input.select();
}

/**
 * Texto de una tarea que se edita igual que se ve: el # delante, las líneas partidas en el mismo sitio
 * y los saltos de línea que tenga. Crece con el texto (por si el navegador no admite `field-sizing`).
 */
function taskTextarea(number: number, value: string, cls: string, placeholder?: string) {
  const id = el('span', { class: 'task-id' }, '#' + number);
  const input = el('textarea', { class: 'edit task-input ' + cls, rows: 1, placeholder, enterkeyhint: coarse() ? 'enter' : 'done' });
  input.value = value;
  const grow = () => {
    if (id.offsetWidth) input.style.textIndent = id.offsetWidth + 4 + 'px';
    input.style.height = 'auto';
    input.style.height = input.scrollHeight + 'px';
  };
  input.addEventListener('input', grow);
  requestAnimationFrame(grow); // cuando ya está en la página y tiene ancho
  return { box: el('div', { class: 'text task-edit' }, id, input), input, grow };
}

/** Pantalla táctil sin teclado físico: Intro escribe un salto de línea y se guarda al salir. */
const coarse = () => matchMedia('(hover: none) and (pointer: coarse)').matches;
/** Intro guarda; Mayús+Intro (o Intro en el móvil) parte la línea. */
const isSubmit = (e: KeyboardEvent) => e.key === 'Enter' && !e.shiftKey && !e.isComposing && !coarse();

function editTask(target: HTMLElement, task: Task) {
  const { box, input } = taskTextarea(task.number, task.text, '');
  let done = false;
  setEditing(task.id);
  const finish = (ok: boolean) => {
    if (done) return;
    done = true;
    setEditing(null);
    const v = input.value.trim();
    if (ok && v && v !== task.text) patchTask(task, { text: v });
    else render();
  };
  input.addEventListener('keydown', (e) => {
    if (isSubmit(e)) e.preventDefault(), finish(true);
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', (e) => e.stopPropagation());
  target.replaceWith(box);
  input.focus();
  // El cursor al final, sin seleccionar todo (así no se borra el texto de un toque en el móvil).
  input.setSelectionRange(input.value.length, input.value.length);
}

// ── Menús ──
let menu: HTMLElement | null = null;
function closeMenu() {
  menu?.remove();
  menu = null;
}
document.addEventListener('click', (e) => {
  if (menu && !menu.contains(e.target as Node)) closeMenu();
});

interface MenuItem {
  label: string;
  hint?: string;
  dot?: Status;
  current?: boolean;
  run: () => void;
}
function popup(anchor: HTMLElement, title: string | null, items: MenuItem[]) {
  closeMenu();
  const r = anchor.getBoundingClientRect();
  menu = el(
    'div',
    { class: 'menu' },
    title ? el('div', { class: 'title' }, title) : null,
    items.map((it) =>
      el('button', { class: it.current ? 'cur' : '', onclick: () => (closeMenu(), it.run()) }, it.dot ? dot(it.dot) : null, it.label, it.hint ? el('small', {}, it.hint) : null),
    ),
  );
  menu.style.top = r.bottom + window.scrollY + 4 + 'px';
  document.body.append(menu);
  // Que no se salga por la derecha en pantallas estrechas.
  menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8)) + window.scrollX + 'px';
}

/**
 * ✕ que pide confirmación en el propio botón: el primer toque lo cambia a «¿Eliminar?» y el segundo borra.
 * Sin confirm(): algunos navegadores (y apps instaladas) bloquean sus ventanas.
 */
function deleteButton(title: string, onConfirm: () => void) {
  let armed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const b = el('button', { class: 'icon del', title }, '✕');
  const disarm = () => {
    armed = false;
    b.classList.remove('armed');
    b.textContent = '✕';
  };
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    clearTimeout(timer);
    if (armed) return disarm(), onConfirm();
    armed = true;
    b.classList.add('armed');
    b.textContent = '¿Eliminar?';
    timer = setTimeout(disarm, 6000);
  });
  return b;
}

const patchTask = (task: Task, changes: Partial<Pick<Task, 'text' | 'status' | 'p' | 'c' | 'sectionId'>>) => {
  Object.assign(task, changes);
  change('PATCH', '/tasks/' + task.id, changes);
};

function statusMenu(anchor: HTMLElement, task: Task) {
  popup(anchor, null, STATUSES.map((s) => ({ label: STATUS_LABEL[s], dot: s, current: task.status === s, run: () => patchTask(task, { status: s }) })));
}

/** Prioridad o complejidad: solo las fija el dueño. La sugerencia del agente se acepta con un clic. */
type Levels = Pick<Task, 'p' | 'c' | 'rp' | 'rc'>;

function levelMenu(anchor: HTMLElement, task: Levels, field: 'p' | 'c', set: (v: number | null) => void) {
  const isP = field === 'p';
  const names = isP ? PRIORITY : COMPLEXITY;
  const letter = isP ? 'P' : 'C';
  const rec = isP ? task.rp : task.rc;
  const items: MenuItem[] = [];
  if (has(rec) && task[field] !== rec) items.push({ label: 'Usar sugerencia: ' + letter + rec, hint: names[rec], run: () => set(rec) });
  names.forEach((n, i) =>
    items.push({ label: letter + i + ' · ' + n, hint: isP ? '' : model(i), current: task[field] === i, run: () => set(i) }),
  );
  items.push({ label: 'Sin valor', hint: isP ? '' : model(null), current: !has(task[field]), run: () => set(null) });
  popup(anchor, isP ? 'Prioridad' : 'Complejidad', items);
}

function levelBadge(task: Levels, field: 'p' | 'c', set: ((v: number | null) => void) | null = (v) => patchTask(task as Task, { [field]: v })) {
  const isP = field === 'p';
  const v = task[field];
  const rec = isP ? task.rp : task.rc;
  const letter = isP ? 'P' : 'C';
  const names = isP ? PRIORITY : COMPLEXITY;
  let cls = 'lvl ' + field;
  let text = letter + '–';
  let title = (isP ? 'Prioridad' : 'Complejidad') + ': sin valor';
  if (has(v)) {
    cls += ' set';
    text = letter + v;
    title = (isP ? 'Prioridad: ' : 'Complejidad: ') + names[v];
  } else if (has(rec)) {
    cls += ' rec';
    text = letter + rec;
    title = 'Sugerencia del agente: ' + names[rec] + ' (clic para elegir)';
  } else {
    cls += ' none';
  }
  if (!isP) title += ' · Modelo: ' + model(task.c);
  // Sin permiso para cambiarla (feedback), solo se ve.
  const b = set
    ? el('button', { class: cls, title, onclick: (e: Event) => (e.stopPropagation(), levelMenu(e.currentTarget as HTMLElement, task, field, set)) }, text)
    : el('span', { class: cls + ' static', title }, text);
  if (isP && has(v)) b.style.setProperty('--lc', 'var(--p' + v + ')');
  return b;
}

// ── Pintar ──
function commentBox(task: Task) {
  const input = el('textarea', { class: 'add', rows: 1, placeholder: 'Añadir comentario…' });
  const send = () => {
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    change('POST', `/tasks/${task.id}/comments`, { text }).then(() => focusComment(task.id));
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  });
  return el('div', { class: 'add-row', 'data-task': task.id }, '+', input, el('button', { class: 'icon', title: 'Enviar', onclick: send }, 'Enviar'));
}

function focusComment(taskId: number) {
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(`.add-row[data-task="${taskId}"] textarea`)?.focus());
}

function taskItem(task: Task) {
  const edit = allowed('edit');
  const textNode = el('div', { class: 'text' + (edit ? '' : ' readonly'), title: edit ? 'Clic para editar' : undefined }, el('span', { class: 'task-id' }, '#' + task.number), rich(task.text));
  textNode.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).tagName === 'A' || !edit) return;
    editTask(textNode, task);
  });
  const n = task.comments.length;
  const toggle = () => {
    expanded.has(task.id) ? expanded.delete(task.id) : expanded.add(task.id);
    render();
  };
  const row = el(
    'div',
    { class: 'row' },
    edit
      ? el('button', { class: 'status-btn', title: 'Estado: ' + STATUS_LABEL[task.status], onclick: (e: Event) => (e.stopPropagation(), statusMenu(e.currentTarget as HTMLElement, task)) }, dot(task.status))
      : el('span', { class: 'status-btn static', title: 'Estado: ' + STATUS_LABEL[task.status] }, dot(task.status)),
    el('div', { class: 'levels' }, levelBadge(task, 'p', edit ? undefined : null), levelBadge(task, 'c', edit ? undefined : null)),
    textNode,
    el(
      'div',
      { class: 'actions' },
      task.createdBy === 'agent' ? el('span', { class: 'tag agent', title: 'La creó el agente' }, 'IA') : null,
      task.status === 'doing' ? el('span', { class: 'tag' }, 'En progreso') : null,
      task.status === 'done' && edit ? el('button', { class: 'icon archive', title: 'Revisada: pasar a archivadas', onclick: () => patchTask(task, { status: 'archived' }) }, 'Archivar') : null,
      task.status === 'idea' && edit ? el('button', { class: 'icon archive', title: 'La idea está lista: pasar a pendientes', onclick: () => patchTask(task, { status: 'todo' }) }, '→ Pendiente') : null,
      el('button', { class: 'icon', title: 'Detalles y comentarios', onclick: toggle }, n ? '💬 ' + n : '💬'),
      allowed('delete') ? deleteButton('Eliminar tarea', () => change('DELETE', '/tasks/' + task.id)) : null,
    ),
  );
  // Proyecto compartido: quién la está editando ahora y quién la acaba de cambiar.
  const editors = online.filter((o) => o.client === 'web' && o.editing === task.id && !same(o.login, me?.login));
  const recent = live.get(task.id);
  const fresh = recent && recent.until > Date.now() ? recent : null;
  row.querySelector('.actions')!.prepend(
    ...editors.map((o) => el('span', { class: 'tag editing', title: o.login + ' está editando esta tarea' }, avatar(o.login, 14), '✎')),
    ...(fresh ? [el('span', { class: 'tag live-tag', title: 'Cambio de ' + fresh.by }, fresh.by)] : []),
  );
  const li = el('li', { class: 'task s-' + task.status + (fresh ? ' live' : ''), 'data-task-id': task.id }, row);
  if (fresh) li.style.setProperty('--live-ms', fresh.until - Date.now() + 'ms');
  if (expanded.has(task.id)) {
    li.append(
      el(
        'div',
        { class: 'details' },
        el(
          'div',
          { class: 'meta' },
          el('span', {}, 'Modelo: ', el('b', {}, model(task.c))),
        ),
        task.comments.map((c) =>
          el(
            'div',
            { class: 'comment' + (c.author === 'agent' ? ' agent' : '') },
            el('div', { class: 'body' }, el('span', { class: 'who' }, commentAuthor(c) + ' · ' + when(c.createdAt)), rich(c.text)),
            allowed('delete') ? deleteButton('Eliminar comentario', () => change('DELETE', '/comments/' + c.id)) : null,
          ),
        ),
        edit ? commentBox(task) : null,
      ),
    );
  }
  return li;
}

/** «Tú», «Claude», o quién (y de quién es el agente) en un proyecto compartido. */
function commentAuthor(c: Comment) {
  const mine = isMe(c.login);
  if (c.author === 'agent') return mine || !isShared() ? 'Claude' : 'Claude de ' + whoOf(c.login);
  return mine ? 'Tú' : whoOf(c.login) ?? 'Tú';
}

/** Foto de GitHub; si no carga, la inicial. */
function avatar(login: string, size = 22) {
  // Un color por persona, para distinguir dos iniciales iguales.
  const hue = [...login.toLowerCase()].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7);
  const fallback = () =>
    el('span', { class: 'avatar initial', title: login, style: `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.5)}px;background:hsl(${hue} 45% 52%)` }, login[0]?.toUpperCase() ?? '?');
  if (!GITHUB_LOGIN.test(login)) return fallback();
  const img = el('img', { class: 'avatar', src: `https://avatars.githubusercontent.com/${login}?s=${size * 2}`, alt: '', width: size, height: size, loading: 'lazy', referrerpolicy: 'no-referrer' });
  img.addEventListener('error', () => img.replaceWith(fallback()));
  return img;
}

const when = (ms: number) => {
  const d = new Date(ms);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('es', { day: 'numeric', month: 'short' });
};

// ── Tarea nueva ──
// «+ Añadir tarea» abre una tarea en blanco al final de la categoría, con P y C como las demás.
// Enter o «+» la crean; ✕, Esc o salir sin escribir nada la descartan. Sobrevive a los repintados.
interface Draft extends Levels {
  sectionId: number;
  text: string;
}
let draft: Draft | null = null;

function openDraft(sectionId: number) {
  draft = { sectionId, text: '', p: null, c: null, rp: null, rc: null };
  render();
  focusDraft();
}

const focusDraft = () => document.querySelector<HTMLTextAreaElement>('.draft-input')?.focus();

function createDraft() {
  if (!draft) return;
  const { sectionId, text, p, c } = draft;
  draft = null;
  if (!text.trim()) return render();
  // La tarea nueva nace en el estado del filtro activo, para que se vea donde la añades.
  // Con el rol feedback solo se proponen ideas.
  change('POST', `/sections/${sectionId}/tasks`, { text: text.trim(), status: allowed('edit') ? filter ?? 'todo' : 'idea', p, c });
}

function discardDraft() {
  draft = null;
  render();
}

function draftItem(d: Draft) {
  // Mismo texto que la tarea ya creada: el # que recibirá (el menor libre) delante y las líneas partidas igual.
  const taken = new Set(detail?.sections.flatMap((s) => s.tasks.map((t) => t.number)));
  let next = 1;
  while (taken.has(next)) next++;
  const { box, input } = taskTextarea(next, d.text, 'draft-input', 'Escribe la tarea…');
  box.classList.add('draft-text');
  const plus = el('button', { class: 'add-btn' + (d.text.trim() ? ' ready' : ''), type: 'button', title: 'Crear tarea', onclick: createDraft }, '+');
  // Que pulsar el «+» no quite el foco al texto (si no, contaría como salir).
  plus.addEventListener('pointerdown', (e) => e.preventDefault());
  const cancel = el('button', { class: 'icon del', type: 'button', title: 'Descartar', onclick: discardDraft }, '✕');
  cancel.addEventListener('pointerdown', (e) => e.preventDefault());
  input.addEventListener('input', () => {
    d.text = input.value;
    plus.classList.toggle('ready', !!d.text.trim());
  });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    // En el móvil, Intro también crea (alta rápida); Mayús+Intro parte la línea.
    if (e.key === 'Enter' && !e.shiftKey) e.preventDefault(), createDraft();
    else if (e.key === 'Escape') discardDraft();
  });
  // Al salir: si hay texto se crea; si no, se descarta. Elegir P o C no cuenta como salir.
  input.addEventListener('blur', () =>
    setTimeout(() => {
      // Cambiar de ventana o de app no cuenta: al volver sigue a medio escribir.
      if (draft !== d || menu || document.activeElement === input || !document.hasFocus() || document.hidden) return;
      if (document.querySelector('.draft-input') !== input) return; // ya se repintó
      createDraft();
    }, 150),
  );
  const set = (field: 'p' | 'c') => (v: number | null) => {
    d[field] = v;
    render();
    focusDraft();
  };
  return el(
    'li',
    { class: 'task draft s-' + (filter ?? 'todo') },
    el(
      'div',
      { class: 'row' },
      plus,
      el('div', { class: 'levels' }, levelBadge(d, 'p', set('p')), levelBadge(d, 'c', set('c'))),
      box,
      el(
        'div',
        { class: 'actions' },
        // Hueco de 💬, para que las líneas se partan donde lo harán al crearla.
        el('span', { class: 'icon draft-space', 'aria-hidden': 'true' }, '💬'),
        cancel,
      ),
    ),
  );
}

function addTaskRow(section: Section, status: Status) {
  return el(
    'button',
    { class: 'add-row add-trigger', type: 'button', onclick: () => openDraft(section.id) },
    el('span', { class: 'add-btn' }, '+'),
    status === 'todo' ? 'Añadir tarea…' : status === 'idea' ? 'Añadir idea…' : `Añadir tarea (${STATUS_LABEL[status].toLowerCase()})…`,
  );
}

/** El «+» de una fila de alta: crea al pulsarlo, y se ilumina solo cuando hay algo escrito. */
function addButton(input: HTMLInputElement, create: () => void, title: string) {
  const button = el('button', { class: 'add-btn' + (input.value.trim() ? ' ready' : ''), type: 'button', title, onclick: create }, '+');
  input.addEventListener('input', () => button.classList.toggle('ready', !!input.value.trim()));
  return button;
}


const progressBar = (counts: Counts) => {
  // Las ideas aún no son trabajo: no cuentan en el progreso.
  const total = counts.todo + counts.doing + counts.done + counts.archived || 1;
  return (['archived', 'done', 'doing'] as Status[]).map((s) =>
    el('span', { style: `width:${(100 * counts[s]) / total}%;background:var(--${s === 'archived' ? 'done' : s})`, title: STATUS_LABEL[s] + ': ' + counts[s] }),
  );
};

const KIND_LABEL: Record<ProjectKind, string> = { code: 'Código', life: 'Personal' };

// ── Portada: buscar proyectos ──
// La lupa abre un campo que filtra al escribir (nombre, id, repo y contexto), sin tildes ni mayúsculas.
let query = '';
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const searchMatches = (p: ProjectSummary) => {
  const q = fold(query.trim());
  return !q || [p.name, p.id, p.repo ?? '', p.description ?? ''].some((f) => fold(f).includes(q));
};
/** El nombre con lo buscado resaltado (las letras se cuentan sobre el texto sin tildes, que mide lo mismo). */
function highlight(name: string): Child[] {
  const q = fold(query.trim());
  const at = q ? fold(name).indexOf(q) : -1;
  if (at < 0 || fold(name).length !== name.length) return [name];
  return [name.slice(0, at), el('mark', {}, name.slice(at, at + q.length)), name.slice(at + q.length)];
}

function openSearch() {
  $('search').hidden = false;
  $('search-btn').setAttribute('aria-expanded', 'true');
  $<HTMLInputElement>('search-input').focus();
}
function closeSearch() {
  query = '';
  $<HTMLInputElement>('search-input').value = '';
  $('search').hidden = true;
  $('search-btn').setAttribute('aria-expanded', 'false');
  if (!projectId) renderHome();
}
$('search-btn').addEventListener('click', () => ($('search').hidden ? openSearch() : closeSearch()));
$('search-close').addEventListener('click', closeSearch);
$('search-input').addEventListener('input', (e) => {
  query = (e.target as HTMLInputElement).value;
  renderHome();
});
$('search-input').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeSearch();
  // Intro abre el primer proyecto que coincide.
  if (e.key === 'Enter' && !e.isComposing) {
    const first = projects.find(searchMatches);
    if (first && query.trim()) go('/' + first.id);
  }
});
// «/» abre la búsqueda desde la portada.
document.addEventListener('keydown', (e) => {
  if (e.key !== '/' || projectId || !$('login').hidden || e.metaKey || e.ctrlKey || e.altKey) return;
  if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
  e.preventDefault();
  openSearch();
});

// ── Portada: proyectos ──
function renderHome() {
  const newInput = el('input', { class: 'add', placeholder: 'Nuevo proyecto…' });
  const kind = el('select', { title: 'Tipo de proyecto' }, el('option', { value: 'code' }, 'Código'), el('option', { value: 'life' }, 'Personal'));
  const create = () => {
    const name = newInput.value.trim();
    if (!name) return;
    newInput.value = '';
    change('POST', '/projects', { name, kind: kind.value }, (r: { id: string }) => go('/' + r.id));
  };
  newInput.addEventListener('keydown', (e) => e.key === 'Enter' && !e.isComposing && create());
  const searching = !!query.trim();
  const found = projects.filter(searchMatches);
  $('projects').replaceChildren(
    ...(searching && !found.length ? [el('div', { class: 'empty' }, `Ningún proyecto coincide con «${query.trim()}».`)] : []),
    ...found.map((p) =>
      el(
        'div',
        { class: 'project', role: 'link', tabindex: '0', onclick: () => go('/' + p.id), onkeydown: (e: KeyboardEvent) => e.key === 'Enter' && go('/' + p.id) },
        el(
          'div',
          { class: 'project-head' },
          el('h2', {}, highlight(p.name)),
          p.members.length ? sharedBadge(p.members) : null,
          el('span', { class: 'kind' }, p.repo ?? KIND_LABEL[p.kind]),
          p.role !== 'owner' || !me?.owner ? el('span', { class: 'role-tag', title: ROLE_HELP[p.role] }, ROLE_LABEL[p.role]) : null,
          // Editar: admin o propietario. Borrar: propietario.
          can(p.role, 'manage') ? el('button', { class: 'icon', title: 'Editar proyecto', onclick: (e: Event) => (e.stopPropagation(), projectDialog(p)) }, '✎') : null,
          can(p.role, 'destroy') ? deleteButton(`Eliminar el proyecto y sus ${STATUSES.reduce((n, s) => n + p.counts[s], 0)} tareas`, () => change('DELETE', '/projects/' + p.id)) : null,
        ),
        el('div', { class: 'bar' }, progressBar(p.counts)),
        el('div', { class: 'project-counts' }, STATUSES.map((s) => el('span', {}, dot(s), STATUS_LABEL[s] + ' ' + p.counts[s]))),
      ),
    ),
    ...(searching || !me?.owner ? [] : [el('div', { class: 'new-project' }, el('div', { class: 'add-row' }, addButton(newInput, create, 'Crear proyecto'), newInput, kind))]),
  );
}

/** Todos los del proyecto: el dueño y los miembros con su rol. */
const everyone = (members: Member[]): Member[] => [{ login: me?.ownerLogin ?? '', role: 'owner' as Role }, ...members].filter((m) => m.login);
const describe = (m: Member) => m.login + (same(m.login, me?.ownerLogin) ? ' (dueño)' : ' (' + ROLE_LABEL[m.role] + ')');

/** «Compartido» en la tarjeta del proyecto: las fotos de quien lo comparte. */
function sharedBadge(members: Member[]) {
  const all = everyone(members).filter((m) => !same(m.login, me?.login));
  return el('span', { class: 'shared', title: 'Compartido: ' + everyone(members).map(describe).join(', ') }, all.slice(0, 4).map((m) => avatar(m.login, 18)), all.length > 4 ? '+' + (all.length - 4) : null);
}

/** Quién hay en el proyecto y quién está ahora (en la web o con su agente). */
function people(members: Member[]) {
  // Los demás (tú ya sabes que estás).
  const all = everyone(members).filter((m) => !same(m.login, me?.login)).map((m) => m.login);
  return el(
    'div',
    { class: 'people' },
    all.map((login) => {
      const web = online.some((o) => o.client === 'web' && same(o.login, login));
      const agent = online.some((o) => o.client === 'agent' && same(o.login, login));
      const status = [web ? 'aquí ahora' : 'no está', agent ? 'su Claude está trabajando' : ''].filter(Boolean).join(' · ');
      return el(
        'span',
        { class: 'person' + (web ? ' on' : ''), title: describe(everyone(detail?.members ?? []).find((m) => same(m.login, login)) ?? { login, role: 'editor' }) + ': ' + status },
        avatar(login, 22),
        agent ? el('span', { class: 'agent-badge' }, 'IA') : null,
      );
    }),
  );
}

function renderHeader(d: ProjectDetail) {
  const { project } = d;
  $('title').textContent = project.name;
  document.title = project.name + ' · TODO-AI';
  $('subtitle').replaceChildren(
    ...[
    el('span', { class: 'kind' }, KIND_LABEL[project.kind]),
    project.repo ? el('a', { href: 'https://github.com/' + project.repo, target: '_blank', rel: 'noreferrer' }, project.repo) : null,
    d.role && !me?.owner ? el('span', { class: 'role-tag', title: ROLE_HELP[d.role] }, 'Tu rol: ' + ROLE_LABEL[d.role]) : null,
    allowed('manage') ? el('button', { class: 'icon', title: 'Editar proyecto', onclick: () => projectDialog(project) }, '✎ Editar') : null,
    // Compartir: admin o propietario. Los demás ven quién está en el proyecto.
    allowed('share') || d.members?.length
      ? el('button', { class: 'icon', title: allowed('share') ? 'Compartir con amigos' : 'Quién está en el proyecto', onclick: () => shareDialog(project.id, project.name) }, allowed('share') ? (d.members?.length ? '👥 Compartido' : '👥 Compartir') : '👥 Personas')
      : null,
    d.members?.length ? people(d.members) : null,
    project.description ? el('div', { class: 'desc' }, rich(project.description)) : null,
    ].filter((n) => n !== null),
  );
}

function render() {
  if (!projectId) return renderHome();
  const draftFocused = document.activeElement?.classList.contains('draft-input');
  if (!detail) return;
  const d = detail;
  renderHeader(d);
  const all = d.sections.flatMap((s) => s.tasks);
  const counts = emptyCounts();
  for (const t of all) counts[t.status]++;

  // Resumen y filtro
  $('stats').replaceChildren(
    el('button', { class: 'chip' + (filter === null ? ' on' : ''), onclick: () => ((filter = null), render()) }, 'Todas ', el('b', {}, String(counts.todo + counts.doing))),
    ...STATUSES.map((s) =>
      el('button', { class: 'chip' + (filter === s ? ' on' : ''), onclick: () => ((filter = filter === s ? null : s), render()) }, dot(s), STATUS_LABEL[s] + ' ', el('b', {}, String(counts[s]))),
    ),
  );
  $('bar').replaceChildren(...progressBar(counts));
  renderTools();

  // Categorías: en «Todas», todas con sus tareas abiertas y sus ideas; en cada estado, las que tienen alguna tarea
  // de ese estado. Una vacía (sin tareas, o solo archivadas) sale también en el estado en el que se creó,
  // para poder llenarla desde ahí. Se edita todo en cualquier filtro.
  const shown = (section: Section) =>
    section.tasks.filter((t) => (filter === null ? inAll(t) : t.status === filter) && matches(t)).sort(SORTS[view.sort][1]);
  const isEmpty = (section: Section) => section.tasks.every((t) => t.status === 'archived');
  const narrowed = filter !== null || activeFilters() > 0;
  const visible = d.sections.filter((s) => !narrowed || shown(s).length || (filter !== null && s.status === filter && isEmpty(s)));
  const sectionsBox = $('sections');
  const edit = allowed('edit');
  $('new-section').hidden = !edit;
  // En Listo: archivar todo de una vez (lo que se ve con los filtros activos no importa: es todo lo que está en Listo).
  const doneTotal = d.sections.reduce((n, s) => n + s.tasks.filter((t) => t.status === 'done').length, 0);
  sectionsBox.replaceChildren(
    ...(filter === 'done' && edit && doneTotal
      ? [
          el(
            'div',
            { class: 'bulk-bar' },
            el('span', {}, doneTotal === 1 ? '1 tarea por revisar' : `${doneTotal} tareas por revisar`),
            el('button', { class: 'chip primary', onclick: () => archiveDone() }, doneTotal === 1 ? 'Archivarla' : `Archivar las ${doneTotal}`),
          ),
        ]
      : []),
    ...(narrowed && !visible.length ? [el('div', { class: 'empty' }, activeFilters() ? 'Ninguna tarea con estos filtros.' : filter === 'idea' ? 'Sin ideas todavía.' : 'Nada con este estado.')] : []),
    ...visible.map((section) => {
      const tasks = shown(section);
      const doneCount = section.tasks.filter((t) => t.status === 'done').length;
      const ideaCount = section.tasks.filter((t) => t.status === 'idea').length;
      const count =
        filter === null
          ? tasks.filter(isOpen).length + ' abiertas' + (doneCount ? ' · ' + doneCount + ' por revisar' : '') + (ideaCount ? ' · ' + ideaCount + (ideaCount === 1 ? ' idea' : ' ideas') : '')
          : tasks.length + (tasks.length === 1 ? ' tarea' : ' tareas');
      const isFolded = folded.has(section.id);
      const toggle = () => {
        isFolded ? folded.delete(section.id) : folded.add(section.id);
        // Al plegar (y al volver a desplegar) los comentarios de la categoría quedan cerrados.
        section.tasks.forEach((t) => expanded.delete(t.id));
        rememberFolded();
        render();
      };
      const title = el('h2', {}, section.name);
      return el(
        'section',
        { class: 'card' + (isFolded ? ' folded' : ''), id: 'sec-' + section.id, 'data-section-id': section.id },
        el(
          'div',
          { class: 'card-head', onclick: toggle },
          el('span', { class: 'chev' }, '▾'),
          title,
          el('span', { class: 'count' }, count),
          filter === 'done' && edit && tasks.length > 1
            ? el('button', { class: 'icon archive', title: 'Archivar las tareas en Listo de esta categoría', onclick: (e: Event) => (e.stopPropagation(), archiveDone(section.id)) }, 'Archivar todo')
            : null,
          edit
            ? el('button', { class: 'icon', title: 'Renombrar categoría', onclick: (e: Event) => {
                e.stopPropagation();
                inlineEdit(title, section.name, (name) => {
                  section.name = name;
                  change('PATCH', '/sections/' + section.id, { name });
                });
              } }, '✎')
            : null,
          allowed('delete') ? deleteButton(`Eliminar la categoría y sus ${section.tasks.length} tareas`, () => change('DELETE', '/sections/' + section.id)) : null,
        ),
        el(
          'ul',
          {},
          tasks.map(taskItem),
          draft?.sectionId === section.id ? draftItem(draft) : tasks.length ? null : el('li', { class: 'empty' }, filter === null ? 'Sin tareas abiertas ni ideas.' : 'Sin tareas todavía.'),
        ),
        draft?.sectionId === section.id ? null : addTaskRow(section, allowed('edit') ? filter ?? 'todo' : 'idea'),
      );
    }),
  );
  if (draftFocused) focusDraft();
}

/** Pasa a Archivado todo lo que está en Listo (del proyecto o de una categoría). */
function archiveDone(sectionId?: number) {
  if (!projectId) return;
  change('POST', `/projects/${projectId}/archive-done`, sectionId ? { sectionId } : {});
}

// ── Filtrar: orden, prioridad, complejidad y autor ──
function renderTools() {
  const n = activeFilters();
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const option = (label: string, on: boolean, run: () => void, title?: string) =>
    el('button', { class: 'chip' + (on ? ' on' : ''), title, onclick: run }, label);
  const levels = (key: 'p' | 'c', letter: string, names: string[]) => [
    ...names.map((name, i) => option(letter + i, view[key].includes(i), () => setView({ [key]: toggle(view[key], i) }), name)),
    option('Sin valor', view[key].includes('none'), () => setView({ [key]: toggle(view[key], 'none' as Level) })),
  ];
  const row = (label: string, ...options: Child[]) => el('div', { class: 'tools-row' }, el('span', { class: 'tools-label' }, label), el('div', { class: 'tools-options' }, ...options));
  $('tools').replaceChildren(
    el(
      'div',
      { class: 'tools-bar' },
      el('button', { class: 'chip' + (toolsOpen || n ? ' on' : ''), 'aria-expanded': String(toolsOpen), onclick: () => ((toolsOpen = !toolsOpen), render()) }, 'Filtrar', n ? el('b', {}, String(n)) : null),
      view.sort !== 'id' ? el('span', { class: 'tools-note' }, 'Orden: ' + SORTS[view.sort][0]) : null,
      n || view.sort !== 'id' ? el('button', { class: 'icon', onclick: () => setView(defaultView()) }, 'Quitar filtros') : null,
    ),
    toolsOpen
      ? el(
          'div',
          { class: 'tools-panel' },
          row('Ordenar por', ...(Object.keys(SORTS) as SortKey[]).map((k) => option(SORTS[k][0], view.sort === k, () => setView({ sort: k })))),
          row('Prioridad', ...levels('p', 'P', PRIORITY)),
          row('Complejidad', ...levels('c', 'C', COMPLEXITY)),
          row('Creada por', option('Tú', view.by.includes('user'), () => setView({ by: toggle(view.by, 'user') })), option('IA', view.by.includes('agent'), () => setView({ by: toggle(view.by, 'agent') }))),
        )
      : '',
  );
}

// Sin prompt(): algunos navegadores (y apps instaladas) bloquean sus ventanas.
$('new-section').addEventListener('click', () => {
  const button = $('new-section');
  const input = el('input', { class: 'new-section', placeholder: 'Nombre de la categoría' });
  let done = false;
  const finish = (ok: boolean) => {
    if (done) return;
    done = true;
    const name = input.value.trim();
    input.replaceWith(button);
    if (ok && name && projectId) change('POST', `/projects/${projectId}/sections`, { name, status: filter });
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) finish(true);
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  button.replaceWith(input);
  input.focus();
});

// ── Diálogos ──
function dialog(...content: Child[]) {
  const box = el('div', { class: 'dialog', role: 'dialog' }, ...content);
  const overlay = el('div', { class: 'overlay' }, box);
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
  overlay.addEventListener('click', (e) => e.target === overlay && close());
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
  return close;
}

function projectDialog(p: { id: string; name: string; kind: ProjectKind; repo: string | null; description: string | null }) {
  const name = el('input', { value: p.name, maxlength: 80 });
  const kind = el('select', {}, el('option', { value: 'code' }, 'Código'), el('option', { value: 'life' }, 'Personal'));
  kind.value = p.kind;
  const repo = el('input', { value: p.repo ?? '', placeholder: 'usuario/repositorio', autocapitalize: 'off', spellcheck: 'false' });
  const description = el('textarea', { placeholder: 'Contexto para el agente: objetivo, cómo trabajar, enlaces…' });
  description.value = p.description ?? '';
  const repoRow = [el('label', {}, 'Repo de GitHub'), repo];
  const syncKind = () => repoRow.forEach((n) => (n.hidden = kind.value !== 'code'));
  kind.addEventListener('change', syncKind);
  syncKind();
  const save = () => {
    const body = {
      name: name.value.trim(),
      kind: kind.value,
      repo: kind.value === 'code' && repo.value.trim() ? repo.value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$|\/$/g, '') : null,
      description: description.value.trim() || null,
    };
    if (!body.name) return name.focus();
    close();
    change('PATCH', '/projects/' + p.id, body);
  };
  const close = dialog(
    el('h2', {}, 'Proyecto'),
    el('label', {}, 'Nombre'),
    name,
    el('label', {}, 'Tipo'),
    kind,
    ...repoRow,
    el('label', {}, 'Contexto'),
    description,
    el('div', { class: 'buttons' }, el('button', { class: 'chip', onclick: () => close() }, 'Cancelar'), el('button', { class: 'chip primary', onclick: save }, 'Guardar')),
  );
  name.focus();
}

/** Compartir un proyecto: el dueño añade amigos por su usuario de GitHub y los puede quitar. */
/**
 * Compartir un proyecto: añadir amigos por su usuario de GitHub con un rol, cambiarlo o quitarlos.
 * Admin o propietario (el admin, solo con roles hasta admin). Los demás solo ven quién está.
 */
async function shareDialog(id: string, name: string) {
  let members: Member[] = [];
  const mine = myRole();
  const manage = can(mine, 'share');
  const assignable = ROLES.filter((r) => canAssign(mine, r));
  const list = el('div', { class: 'members' });
  const error = el('p', { class: 'error' });
  const input = el('input', { placeholder: 'usuario de GitHub', autocapitalize: 'off', spellcheck: 'false', autocomplete: 'off' });
  const roleSelect = (value: Role, onChange: (r: Role) => void, disabled = false) => {
    const select = el(
      'select',
      { class: 'role-select', disabled, title: ROLE_HELP[value] },
      (disabled ? [value] : assignable).map((r) => el('option', { value: r, selected: r === value }, ROLE_LABEL[r])),
    );
    select.addEventListener('change', () => onChange(select.value as Role));
    return select;
  };
  let newRole: Role = 'editor';
  const run = async (fn: () => Promise<unknown>) => {
    error.textContent = '';
    try {
      await fn();
      await load();
    } catch (e) {
      error.textContent = e instanceof Error ? e.message : 'No se pudo guardar';
    }
  };
  const paint = () =>
    list.replaceChildren(
      el('div', { class: 'member' }, avatar(me!.ownerLogin, 24), el('span', {}, me!.ownerLogin), el('small', {}, 'dueño')),
      ...members.map((m) => {
        const editable = manage && canAssign(mine, m.role);
        return el(
          'div',
          { class: 'member' },
          avatar(m.login, 24),
          el('a', { href: 'https://github.com/' + m.login, target: '_blank', rel: 'noreferrer' }, m.login + (same(m.login, me?.login) ? ' (tú)' : '')),
          roleSelect(m.role, (role) => run(() => api('PATCH', `/projects/${id}/members/${m.login}`, { role })), !editable),
          editable ? deleteButton('Dejar de compartir con ' + m.login, () => run(() => api('DELETE', `/projects/${id}/members/${m.login}`))) : null,
        );
      }),
    );
  const load = async () => {
    members = await api<Member[]>('GET', `/projects/${id}/members`);
    paint();
    refresh().catch(() => {});
  };
  const add = () => {
    const login = input.value.trim();
    if (!login) return input.focus();
    run(async () => {
      await api('POST', `/projects/${id}/members`, { login, role: newRole });
      input.value = '';
    });
  };
  input.addEventListener('keydown', (e) => e.key === 'Enter' && !e.isComposing && add());
  const close = dialog(
    el('h2', {}, (manage ? 'Compartir «' : 'Personas en «') + name + '»'),
    manage
      ? el('p', {}, 'Tus amigos entran aquí con su GitHub y solo ven este proyecto, también con su propio Claude conectado a la misma URL. Lo que pueden hacer depende de su rol:')
      : null,
    manage ? el('ul', { class: 'role-help' }, ROLES.map((r) => el('li', {}, el('b', {}, ROLE_LABEL[r] + ': '), ROLE_HELP[r]))) : null,
    list,
    manage ? el('div', { class: 'member-add' }, input, roleSelect(newRole, (r) => (newRole = r)), el('button', { class: 'chip primary', onclick: add }, 'Añadir')) : null,
    error,
    manage ? el('h3', {}, 'Pásales') : null,
    manage ? copyRow(location.origin) : null,
    el('div', { class: 'buttons' }, el('button', { class: 'chip', onclick: () => close() }, 'Cerrar')),
  );
  if (manage) input.focus();
  await load().catch((e) => (error.textContent = e.message));
}

/**
 * Ajustes del dueño: qué modelo de Claude (y con qué esfuerzo) resuelve cada complejidad.
 * Una tarjeta por complejidad con lo elegido; al abrirla, primero el modelo y, ya elegido, su esfuerzo a la derecha.
 * Cada elección se guarda al momento.
 */
function settingsDialog() {
  if (!me) return;
  const choices = structuredClone(me.models);
  let open: ComplexityKey | null = null;
  let picked: string | null = null; // modelo elegido en la tarjeta abierta, a falta del esfuerzo
  let older = false; // mostrar también los modelos anteriores
  const error = el('p', { class: 'error' });
  const list = el('div', { class: 'models' });
  const name = (id: string) => CLAUDE_MODELS.find((m) => m.id === id)?.name ?? id;
  const effortName = (e: Effort | null, id: string) => {
    if (e) return EFFORT_LABEL[e];
    const def = CLAUDE_MODELS.find((m) => m.id === id)?.defaultEffort;
    return def ? `por defecto (${EFFORT_LABEL[def]})` : 'por defecto';
  };
  const save = async (k: ComplexityKey, choice: ModelChoice) => {
    const before = choices[k];
    choices[k] = choice;
    open = picked = null;
    paint();
    error.textContent = '';
    try {
      me!.models = await api<ModelMap>('PUT', '/settings/models', choices);
      refresh().catch(handleError);
    } catch (e) {
      choices[k] = before;
      paint();
      error.textContent = e instanceof Error ? e.message : 'No se pudo guardar';
    }
  };
  const option = (label: string, on: boolean, run: () => void, cls = '') => el('button', { class: 'pick' + (on ? ' on' : '') + cls, type: 'button', onclick: run }, label);
  const paint = () =>
    list.replaceChildren(
      ...COMPLEXITY_KEYS.map((k) => {
        const c = k === 'none' ? null : Number(k);
        const current = choices[k];
        const isOpen = open === k;
        const head = el(
          'button',
          {
            class: 'model-card-head',
            type: 'button',
            'aria-expanded': String(isOpen),
            onclick: () => {
              open = isOpen ? null : k;
              picked = null;
              older = !!open && !CLAUDE_MODELS.find((m) => m.id === current.model)?.current;
              paint();
            },
          },
          el('span', { class: 'model-level' }, c === null ? 'Sin C' : 'C' + c),
          el('span', { class: 'model-name' }, name(current.model), el('small', {}, ' · ' + effortName(current.effort, current.model))),
          el('span', { class: 'chev' }, '▾'),
        );
        if (!isOpen) return el('div', { class: 'model-card' }, head);
        const model = picked ?? current.model;
        const models = CLAUDE_MODELS.filter((m) => m.current || older);
        return el(
          'div',
          { class: 'model-card open' },
          head,
          el(
            'div',
            { class: 'model-body' },
            el(
              'div',
              { class: 'pick-col' },
              models.map((m) => option(m.name, m.id === model, () => ((picked = m.id), paint()))),
              older ? null : option('Más modelos…', false, () => ((older = true), paint()), ' more'),
            ),
            // El esfuerzo aparece a la derecha al elegir el modelo (también si es el mismo que ya tenía).
            picked
              ? el(
                  'div',
                  { class: 'pick-col efforts' },
                  el('span', { class: 'pick-title' }, 'Esfuerzo'),
                  [null, ...EFFORTS].map((e) =>
                    option(
                      e ? EFFORT_LABEL[e] : effortName(null, model),
                      picked === current.model && e === current.effort,
                      () => save(k, { model, effort: e }),
                    ),
                  ),
                )
              : null,
          ),
        );
      }),
    );
  paint();
  const close = dialog(
    el('h2', {}, 'Modelos por complejidad'),
    el('p', {}, 'Con qué modelo y esfuerzo hace el agente cada tarea, según su complejidad.'),
    list,
    error,
    el('div', { class: 'buttons' }, el('button', { class: 'chip', onclick: () => close() }, 'Cerrar')),
  );
}
$('settings-btn').addEventListener('click', settingsDialog);

function copyRow(text: string) {
  const btn = el('button', { class: 'icon', onclick: async () => {
    await navigator.clipboard.writeText(text).catch(() => {});
    btn.textContent = 'Copiado';
  } }, 'Copiar');
  return el('div', { class: 'copy' }, el('code', {}, text), btn);
}

$('connect-btn').addEventListener('click', () => {
  const url = location.origin + '/mcp';
  const close = dialog(
    el('h2', {}, 'Conectar Claude'),
    el('p', {}, 'Con el conector, Claude lee tus proyectos, crea tareas, comenta y cambia estados desde cualquier chat.'),
    copyRow(url),
    el('h3', {}, 'Claude (web, escritorio y móvil)'),
    el('ol', {}, el('li', {}, 'Ajustes › Conectores › Añadir conector personalizado.'), el('li', {}, 'Pega la URL y pulsa Conectar.'), el('li', {}, 'Acepta en TODO-AI. En el móvil aparece solo.')),
    el('h3', {}, 'Claude Code'),
    copyRow(`claude mcp add --transport http todo-ai ${url}`),
    el('p', {}, 'Después, pídele por ejemplo: «Haz las tareas pendientes de Colony Tracker».'),
    el('div', { class: 'buttons' }, el('button', { class: 'chip', onclick: () => close() }, 'Cerrar')),
  );
});

$('logout-btn').addEventListener('click', async () => {
  await fetch('/auth/logout', { method: 'POST' });
  showLogin();
});

// ── Arrastrar tareas ──
// Ratón: pulsar y mover. Táctil: mantener pulsado un momento y mover (así el desplazamiento normal sigue funcionando).
// Al soltar entre dos tareas, los # se reparten para que el orden visible quede ascendente (o descendente).
interface Drag {
  taskId: number;
  li: HTMLElement;
  ghost: HTMLElement;
  marker: HTMLElement;
  offsetY: number;
  target: { sectionId: number; anchor?: { id: number; place: 'before' | 'after' } } | null;
}
let drag: Drag | null = null;
let pending: { e: PointerEvent; li: HTMLElement; timer?: ReturnType<typeof setTimeout> } | null = null;
let suppressClick = false;
const numberOrder = () => view.sort === 'id' || view.sort === 'id-desc';

$('sections').addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || drag) return;
  const t = e.target as HTMLElement;
  if (t.closest('button, a, input, textarea, select, .details')) return;
  const li = t.closest<HTMLElement>('li.task');
  if (!li || li.classList.contains('draft') || li.querySelector('.edit') || !allowed('edit')) return;
  pending = { e, li };
  if (e.pointerType !== 'mouse') pending.timer = setTimeout(() => pending && startDrag(pending.e, pending.li), 350);
});

window.addEventListener('pointermove', (e) => {
  if (pending && !drag) {
    const moved = Math.hypot(e.clientX - pending.e.clientX, e.clientY - pending.e.clientY);
    if (pending.e.pointerType === 'mouse' && moved > 6) startDrag(e, pending.li);
    else if (pending.e.pointerType !== 'mouse' && moved > 10) cancelPending(); // estaba desplazando la página
  }
  if (drag) moveDrag(e);
});
window.addEventListener('pointerup', () => (drag ? endDrag(true) : cancelPending()));
window.addEventListener('pointercancel', () => (drag ? endDrag(false) : cancelPending()));
window.addEventListener('keydown', (e) => e.key === 'Escape' && drag && endDrag(false));
// Mientras se arrastra con el dedo, la página no se desplaza.
window.addEventListener('touchmove', (e) => drag && e.preventDefault(), { passive: false });
// El clic que llega al soltar no debe abrir la edición del texto.
document.addEventListener('click', (e) => {
  if (!suppressClick) return;
  suppressClick = false;
  e.stopPropagation();
  e.preventDefault();
}, true);

function cancelPending() {
  if (pending?.timer) clearTimeout(pending.timer);
  pending = null;
}

function startDrag(e: PointerEvent, li: HTMLElement) {
  cancelPending();
  closeMenu();
  getSelection()?.removeAllRanges();
  const rect = li.getBoundingClientRect();
  const ghost = li.cloneNode(true) as HTMLElement;
  ghost.classList.add('drag-ghost');
  ghost.style.width = rect.width + 'px';
  ghost.style.left = rect.left + 'px';
  document.body.append(ghost);
  li.classList.add('dragging');
  drag = { taskId: Number(li.dataset.taskId), li, ghost, marker: el('li', { class: 'drop-marker' }), offsetY: e.clientY - rect.top, target: null };
  navigator.vibrate?.(15);
  moveDrag(e);
}

function moveDrag(e: PointerEvent) {
  if (!drag) return;
  drag.ghost.style.top = e.clientY - drag.offsetY + 'px';
  // Desplaza la página si te acercas al borde.
  const edge = 60;
  if (e.clientY < edge) window.scrollBy(0, -12);
  else if (e.clientY > window.innerHeight - edge) window.scrollBy(0, 12);

  const under = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
  const card = under?.closest<HTMLElement>('section.card[data-section-id]');
  if (!card) return;
  const sectionId = Number(card.dataset.sectionId);
  const over = under?.closest<HTMLElement>('li.task[data-task-id]');
  const { li, marker } = drag;
  const home = Number(li.closest<HTMLElement>('section.card')?.dataset.sectionId);
  const asc = view.sort === 'id';
  const list = card.classList.contains('folded') ? null : card.querySelector('ul');
  document.querySelector('.drop-target')?.classList.remove('drop-target');
  card.classList.add('drop-target');
  if (over === li) {
    // Sobre sí misma: se queda donde estaba.
    marker.remove();
    drag.target = null;
  } else if (over && numberOrder()) {
    const r = over.getBoundingClientRect();
    const above = e.clientY < r.top + r.height / 2;
    if (above) over.before(marker);
    else over.after(marker);
    // En orden descendente, «encima» en la lista es un # mayor.
    drag.target = { sectionId, anchor: { id: Number(over.dataset.taskId), place: above === asc ? 'before' : 'after' } };
  } else if (numberOrder()) {
    // Dentro de la categoría pero fuera de sus tareas: al final de lo que se ve.
    const last = [...card.querySelectorAll<HTMLElement>('li.task[data-task-id]')].filter((x) => x !== li).at(-1);
    if (list) list.append(marker);
    else marker.remove();
    drag.target = last ? { sectionId, anchor: { id: Number(last.dataset.taskId), place: asc ? 'after' : 'before' } } : { sectionId };
  } else {
    // Ordenadas por otra cosa: solo cambia de categoría y conserva su #.
    marker.remove();
    drag.target = sectionId === home ? null : { sectionId };
  }
}

function endDrag(drop: boolean) {
  if (!drag) return;
  const { taskId, li, ghost, marker, target } = drag;
  drag = null;
  ghost.remove();
  marker.remove();
  li.classList.remove('dragging');
  document.querySelector('.drop-target')?.classList.remove('drop-target');
  suppressClick = true;
  setTimeout(() => (suppressClick = false), 0);
  if (drop && target) change('POST', `/tasks/${taskId}/move`, target);
}

route();
