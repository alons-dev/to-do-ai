// TODO-AI · the web. No framework: the DOM is built with `el()` (never innerHTML: text is not parsed as HTML).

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
/** In «Todas»: open tasks and ideas. */
const inAll = (t: Task) => isOpen(t) || t.status === 'idea';

let projectId: string | null = null; // null = home page with the projects
let projects: ProjectSummary[] = [];
let detail: ProjectDetail | null = null;
let version: number | null = null;
let filter: Status | null = null;
const expanded = new Set<number>(); // tasks with details open

// ── Who I am and who else is here (shared projects) ──
interface Me {
  login: string;
  owner: boolean;
  ownerLogin: string;
  models: ModelMap;
}
let me: Me | null = null;
let online: Presence[] = [];
const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
/** Older items have no author: they are the owner's. */
const whoOf = (login: string | null | undefined) => login ?? me?.ownerLogin ?? null;
const isMe = (login: string | null | undefined) => same(whoOf(login), me?.login);
const isShared = () => !!detail?.members?.length;
/** My role in the open project and what it lets me do. */
const myRole = (): Role => detail?.role ?? 'owner';
const allowed = (cap: Capability) => can(myRole(), cap);
const model = (c: number | null) => modelFor(c, me?.models);
/** Tasks just changed by someone else (or an agent): highlighted for a few seconds. */
const live = new Map<number, { by: string; until: number }>();
const LIVE_MS = 6000;
let folded = new Set<number>(); // folded categories (per project, in this browser)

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

// Sort and filters of the «Filtrar» button (per project, in this browser). 'none' = no value.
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
/** No value goes last; ties by number. */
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
    else if (k === 'style') node.style.cssText = String(v); // CSSOM: allowed by the CSP (a style attribute is not)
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

/** Text with `code` and links. */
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

// ── Server ──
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

/** Saves a change and fetches the list again (the server is the source of truth). */
let saving = Promise.resolve();
function change(method: string, path: string, body?: unknown, after?: (result: any) => void) {
  render();
  setSaved('Guardando…');
  saving = saving.then(async () => {
    try {
      const result = await api(method, path, body);
      after?.(result);
      await refresh();
      setSaved(''); // no «Guardado»: only shown while saving or on failure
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
  me = who; // also brings the models, which the owner can change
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
    // On entering a shared project (or sharing it), others see you right away.
    if (isShared() && Date.now() - lastBeat > 14000) heartbeat();
  } else {
    projects = await api<ProjectSummary[]>('GET', '/projects');
  }
  render();
}

/** Compares with what was there and highlights what someone else or an agent changed. */
function markLive(before: ProjectDetail | null, after: ProjectDetail) {
  if (!before || before.project.id !== after.project.id) return;
  const old = new Map(before.sections.flatMap((s) => s.tasks).map((t) => [t.id, t.updatedAt]));
  const now = Date.now();
  for (const t of after.sections.flatMap((s) => s.tasks)) {
    if (old.get(t.id) === t.updatedAt) continue;
    const { login, agent } = parseActor(t.updatedBy ?? (old.has(t.id) ? null : t.createdLogin));
    if (!agent && isMe(login)) continue; // I did it
    live.set(t.id, { by: agent ? (isMe(login) ? 'Tu Claude' : 'Claude de ' + whoOf(login)) : whoOf(login) ?? '', until: now + LIVE_MS });
  }
  if (live.size) setTimeout(() => !typing() && render(), LIVE_MS + 50);
}

function showLogin() {
  for (const id of ['home', 'project', 'back', 'search-btn', 'settings-btn', 'connect-btn', 'logout-btn']) $(id).hidden = true;
  me = null;
  $('login').hidden = false;
  // After signing in, return to the same list.
  $<HTMLAnchorElement>('login-link').href = '/auth/login?next=' + encodeURIComponent(location.pathname);
  document.body.classList.add('logged-out'); // the sign-in card already shows the name
  $('title').textContent = 'TODO-AI';
  $('subtitle').replaceChildren();
  setSaved('');
}

// ── URLs: / = home page; /<id> = a project's list ──
/** The project id in the current URL, or null on the home page. */
const pathId = () => location.pathname.match(/^\/([\w-]+)\/?$/)?.[1] ?? null;
/** Navigates without reloading (`replace`: without keeping the previous page in history). */
function go(path: string, replace = false) {
  if (location.pathname !== path) history[replace ? 'replaceState' : 'pushState'](null, '', path);
  route();
}
// Old links (#/p/<id>) still work.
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

// Changes made elsewhere (the agent, another device): reload unless you are typing or have a menu open.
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

/** Stores who is here; true if something visible changed. */
function setOnline(list: Presence[]) {
  const key = (l: Presence[]) => JSON.stringify(l.map((p) => [p.login, p.client, p.editing]));
  const changed = key(list) !== key(online);
  online = list;
  return changed;
}

// In a shared project, the web signals you are still there every 15 s (and when starting or stopping editing a task).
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
  // keepalive: the request goes out even if the page closes.
  if (projectId && isShared()) fetch(`/api/projects/${projectId}/presence`, { method: 'DELETE', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
});

/** Something is half-typed: do not re-render so it is not lost. */
function typing() {
  return [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')].some(
    (i) => i.value.trim() && (i.classList.contains('edit') || i === document.activeElement),
  );
}

// ── Inline editing ──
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
 * Task text edited just as it looks: the # in front, lines wrapped at the same place
 * and its line breaks. Grows with the text (in case the browser lacks `field-sizing`).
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
  requestAnimationFrame(grow); // once it is in the page and has a width
  return { box: el('div', { class: 'text task-edit' }, id, input), input, grow };
}

/** Touch screen without a physical keyboard: Enter inserts a line break and it saves on leaving. */
const coarse = () => matchMedia('(hover: none) and (pointer: coarse)').matches;
/** Enter saves; Shift+Enter (or Enter on mobile) breaks the line. */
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
  // Cursor at the end, without selecting all (so one tap on mobile does not erase the text).
  input.setSelectionRange(input.value.length, input.value.length);
}

// ── Menus ──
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
  // Keep it from overflowing on the right on narrow screens.
  menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8)) + window.scrollX + 'px';
}

/**
 * ✕ that asks for confirmation on the button itself: the first tap turns it into «¿Eliminar?» and the second deletes.
 * No confirm(): some browsers (and installed apps) block their dialogs.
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

/** Priority or complexity: only the owner sets them. The agent's suggestion is accepted with a click. */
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
  // Without permission to change it (feedback), it is read-only.
  const b = set
    ? el('button', { class: cls, title, onclick: (e: Event) => (e.stopPropagation(), levelMenu(e.currentTarget as HTMLElement, task, field, set)) }, text)
    : el('span', { class: cls + ' static', title }, text);
  if (isP && has(v)) b.style.setProperty('--lc', 'var(--p' + v + ')');
  return b;
}

// ── Rendering ──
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
  // Shared project: who is editing it now and who just changed it.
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

/** «Tú», «Claude», or who (and whose agent) in a shared project. */
function commentAuthor(c: Comment) {
  const mine = isMe(c.login);
  if (c.author === 'agent') return mine || !isShared() ? 'Claude' : 'Claude de ' + whoOf(c.login);
  return mine ? 'Tú' : whoOf(c.login) ?? 'Tú';
}

/** GitHub photo; if it fails to load, the initial. */
function avatar(login: string, size = 22) {
  // One color per person, to tell two identical initials apart.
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

// ── New task ──
// «+ Añadir tarea» opens a blank task at the end of the category, with P and C like the others.
// Enter or «+» creates it; ✕, Esc or leaving without typing discards it. It survives re-renders.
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
  // The new task starts in the active filter's status, so it shows where you add it.
  // With the feedback role only ideas are proposed.
  change('POST', `/sections/${sectionId}/tasks`, { text: text.trim(), status: allowed('edit') ? filter ?? 'todo' : 'idea', p, c });
}

function discardDraft() {
  draft = null;
  render();
}

function draftItem(d: Draft) {
  // Same text as the created task: the # it will get (the lowest free one) in front and lines wrapped the same.
  const taken = new Set(detail?.sections.flatMap((s) => s.tasks.map((t) => t.number)));
  let next = 1;
  while (taken.has(next)) next++;
  const { box, input } = taskTextarea(next, d.text, 'draft-input', 'Escribe la tarea…');
  box.classList.add('draft-text');
  const plus = el('button', { class: 'add-btn' + (d.text.trim() ? ' ready' : ''), type: 'button', title: 'Crear tarea', onclick: createDraft }, '+');
  // Pressing «+» must not take focus from the text (otherwise it would count as leaving).
  plus.addEventListener('pointerdown', (e) => e.preventDefault());
  const cancel = el('button', { class: 'icon del', type: 'button', title: 'Descartar', onclick: discardDraft }, '✕');
  cancel.addEventListener('pointerdown', (e) => e.preventDefault());
  input.addEventListener('input', () => {
    d.text = input.value;
    plus.classList.toggle('ready', !!d.text.trim());
  });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    // On mobile, Enter also creates (quick add); Shift+Enter breaks the line.
    if (e.key === 'Enter' && !e.shiftKey) e.preventDefault(), createDraft();
    else if (e.key === 'Escape') discardDraft();
  });
  // On leaving: if there is text it is created; otherwise discarded. Picking P or C does not count as leaving.
  input.addEventListener('blur', () =>
    setTimeout(() => {
      // Switching window or app does not count: on return it is still half-typed.
      if (draft !== d || menu || document.activeElement === input || !document.hasFocus() || document.hidden) return;
      if (document.querySelector('.draft-input') !== input) return; // already re-rendered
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
        // Space for 💬, so lines wrap where they will once created.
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

/** The «+» of an add row: creates on press, and lights up only when something is typed. */
function addButton(input: HTMLInputElement, create: () => void, title: string) {
  const button = el('button', { class: 'add-btn' + (input.value.trim() ? ' ready' : ''), type: 'button', title, onclick: create }, '+');
  input.addEventListener('input', () => button.classList.toggle('ready', !!input.value.trim()));
  return button;
}


const progressBar = (counts: Counts) => {
  // Ideas are not work yet: they do not count toward progress.
  const total = counts.todo + counts.doing + counts.done + counts.archived || 1;
  return (['archived', 'done', 'doing'] as Status[]).map((s) =>
    el('span', { style: `width:${(100 * counts[s]) / total}%;background:var(--${s === 'archived' ? 'done' : s})`, title: STATUS_LABEL[s] + ': ' + counts[s] }),
  );
};

const KIND_LABEL: Record<ProjectKind, string> = { code: 'Código', life: 'Personal' };

// ── Home page: search projects ──
// The magnifier opens a field that filters as you type (name, id, repo and context), ignoring accents and case.
let query = '';
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const searchMatches = (p: ProjectSummary) => {
  const q = fold(query.trim());
  return !q || [p.name, p.id, p.repo ?? '', p.description ?? ''].some((f) => fold(f).includes(q));
};
/** The name with the search highlighted (letters are counted on the accent-free text, which has the same length). */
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
  // Enter opens the first matching project.
  if (e.key === 'Enter' && !e.isComposing) {
    const first = projects.find(searchMatches);
    if (first && query.trim()) go('/' + first.id);
  }
});
// «/» opens search from the home page.
document.addEventListener('keydown', (e) => {
  if (e.key !== '/' || projectId || !$('login').hidden || e.metaKey || e.ctrlKey || e.altKey) return;
  if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
  e.preventDefault();
  openSearch();
});

// ── Home page: projects ──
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
          // Edit: admin or owner. Delete: owner.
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

/** Everyone in the project: the owner and members with their role. */
const everyone = (members: Member[]): Member[] => [{ login: me?.ownerLogin ?? '', role: 'owner' as Role }, ...members].filter((m) => m.login);
const describe = (m: Member) => m.login + (same(m.login, me?.ownerLogin) ? ' (dueño)' : ' (' + ROLE_LABEL[m.role] + ')');

/** «Compartido» on the project card: photos of who shares it. */
function sharedBadge(members: Member[]) {
  const all = everyone(members).filter((m) => !same(m.login, me?.login));
  return el('span', { class: 'shared', title: 'Compartido: ' + everyone(members).map(describe).join(', ') }, all.slice(0, 4).map((m) => avatar(m.login, 18)), all.length > 4 ? '+' + (all.length - 4) : null);
}

/** Who is in the project and who is here now (on the web or through their agent). */
function people(members: Member[]) {
  // The others (you already know you are here).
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
    // Sharing: admin or owner. Others see who is in the project.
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

  // Summary and filter
  $('stats').replaceChildren(
    el('button', { class: 'chip' + (filter === null ? ' on' : ''), onclick: () => ((filter = null), render()) }, 'Todas ', el('b', {}, String(counts.todo + counts.doing))),
    ...STATUSES.map((s) =>
      el('button', { class: 'chip' + (filter === s ? ' on' : ''), onclick: () => ((filter = filter === s ? null : s), render()) }, dot(s), STATUS_LABEL[s] + ' ', el('b', {}, String(counts[s]))),
    ),
  );
  $('bar').replaceChildren(...progressBar(counts));
  renderTools();

  // Categories: in «Todas», all of them with their open tasks and ideas; in each status, those with a task
  // in that status. An empty one (no tasks, or only archived) also shows in the status it was created in,
  // so it can be filled from there. Everything is editable in any filter.
  const shown = (section: Section) =>
    section.tasks.filter((t) => (filter === null ? inAll(t) : t.status === filter) && matches(t)).sort(SORTS[view.sort][1]);
  const isEmpty = (section: Section) => section.tasks.every((t) => t.status === 'archived');
  const narrowed = filter !== null || activeFilters() > 0;
  const visible = d.sections.filter((s) => !narrowed || shown(s).length || (filter !== null && s.status === filter && isEmpty(s)));
  const sectionsBox = $('sections');
  const edit = allowed('edit');
  $('new-section').hidden = !edit;
  // In Listo: archive all at once (what the active filters show does not matter: it is everything in Listo).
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
        // When folding (and unfolding again) the category's comments stay closed.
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

/** Moves everything in Listo to Archivado (for the project or one category). */
function archiveDone(sectionId?: number) {
  if (!projectId) return;
  change('POST', `/projects/${projectId}/archive-done`, sectionId ? { sectionId } : {});
}

// ── Filter: sort, priority, complexity and author ──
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

// No prompt(): some browsers (and installed apps) block their dialogs.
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

// ── Dialogs ──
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

/** Share a project: the owner adds friends by GitHub username and can remove them. */
/**
 * Share a project: add friends by GitHub username with a role, change it or remove them.
 * Admin or owner (admin only with roles up to admin). Others only see who is in it.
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
 * Owner settings: which Claude model (and with what effort) handles each complexity.
 * One card per complexity with the current choice; opening it shows the model first and, once picked, its effort to the right.
 * Each choice is saved immediately.
 */
function settingsDialog() {
  if (!me) return;
  const choices = structuredClone(me.models);
  let open: ComplexityKey | null = null;
  let picked: string | null = null; // model picked in the open card, effort still pending
  let older = false; // also show older models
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
            // The effort appears to the right on picking the model (also if it is the same as before).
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

// ── Dragging tasks ──
// Mouse: press and move. Touch: long-press briefly and move (so normal scrolling still works).
// On dropping between two tasks, the #s are redistributed so the visible order stays ascending (or descending).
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
    else if (pending.e.pointerType !== 'mouse' && moved > 10) cancelPending(); // was scrolling the page
  }
  if (drag) moveDrag(e);
});
window.addEventListener('pointerup', () => (drag ? endDrag(true) : cancelPending()));
window.addEventListener('pointercancel', () => (drag ? endDrag(false) : cancelPending()));
window.addEventListener('keydown', (e) => e.key === 'Escape' && drag && endDrag(false));
// While dragging with a finger, the page does not scroll.
window.addEventListener('touchmove', (e) => drag && e.preventDefault(), { passive: false });
// The click that arrives on drop must not open text editing.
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
  // Scrolls the page when you get near the edge.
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
    // Over itself: stays where it was.
    marker.remove();
    drag.target = null;
  } else if (over && numberOrder()) {
    const r = over.getBoundingClientRect();
    const above = e.clientY < r.top + r.height / 2;
    if (above) over.before(marker);
    else over.after(marker);
    // In descending order, «above» in the list is a higher #.
    drag.target = { sectionId, anchor: { id: Number(over.dataset.taskId), place: above === asc ? 'before' : 'after' } };
  } else if (numberOrder()) {
    // Inside the category but outside its tasks: at the end of what is shown.
    const last = [...card.querySelectorAll<HTMLElement>('li.task[data-task-id]')].filter((x) => x !== li).at(-1);
    if (list) list.append(marker);
    else marker.remove();
    drag.target = last ? { sectionId, anchor: { id: Number(last.dataset.taskId), place: asc ? 'after' : 'before' } } : { sectionId };
  } else {
    // Sorted by something else: only changes category and keeps its #.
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
