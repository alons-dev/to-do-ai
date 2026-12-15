// End-to-end test against `npm run dev` (needs DEV_LOGIN in .dev.vars).
// Walks through the web API, its protections and the MCP connector with its full OAuth login.
//   node scripts/e2e.mjs [http://localhost:8787]

import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';

const BASE = process.argv[2] ?? 'http://localhost:8787';
const jar = new Map();

async function http(path, init = {}) {
  const headers = new Headers(init.headers);
  if (jar.size) headers.set('Cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
  const res = await fetch(BASE + path, { ...init, headers, redirect: 'manual' });
  for (const c of res.headers.getSetCookie()) {
    const [pair, ...attrs] = c.split(';');
    const [k, ...v] = pair.split('=');
    if (attrs.some((a) => /max-age=0/i.test(a.trim()))) jar.delete(k.trim());
    else jar.set(k.trim(), v.join('='));
  }
  return res;
}

const api = async (method, path, body, extra = {}) => {
  const res = await http('/api' + path, {
    method,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', Origin: BASE, ...extra },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
};

const step = (name) => console.log('·', name);

/** Connects an MCP client with the session in `jar` (registration, consent and token) and returns `call`. */
async function connectMcp() {
  const redirectUri = 'http://localhost:9998/callback';
  const reg = await (await http('/oauth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'E2E bis', redirect_uris: [redirectUri], token_endpoint_auth_method: 'none' }) })).json();
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: 'S256', state: 's', scope: 'tasks', resource: BASE + '/mcp' });
  const page = await (await http('/authorize?' + q)).text();
  const handle = page.match(/name="handle" value="([^"]+)"/)[1];
  const ok = await http('/authorize', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: BASE }, body: new URLSearchParams({ handle, decision: 'approve' }) });
  const code = new URL(ok.headers.get('Location')).searchParams.get('code');
  const { access_token } = await (await http('/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: reg.client_id, code_verifier: verifier, resource: BASE + '/mcp' }) })).json();
  assert.ok(access_token);
  let id = 0;
  const rpc = async (method, params) => {
    const res = await fetch(BASE + '/mcp', { method: 'POST', headers: { Authorization: 'Bearer ' + access_token, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    assert.equal(res.status, 200, await res.clone().text());
    return (await res.json()).result;
  };
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e-bis', version: '1' } });
  const call = async (name, args) => {
    const r = await rpc('tools/call', { name, arguments: args });
    return { text: r.content.map((c) => c.text).join('\n'), isError: !!r.isError };
  };
  call.token = access_token;
  return call;
}

// ── Web ──
step('sin sesión: 401');
assert.equal((await api('GET', '/projects')).status, 401);

step('login local');
const login = await http('/auth/login?next=/');
assert.equal(login.status, 302);
assert.ok(jar.has('__Host-todo_session'));
assert.equal((await api('GET', '/me')).data.login, 'alons-dev');

step('CSRF: sin Origin o sin JSON se rechaza');
assert.equal((await http('/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"name":"x"}' })).status, 403);
assert.equal((await http('/api/projects', { method: 'POST', headers: { 'Content-Type': 'text/plain', Origin: BASE }, body: '{"name":"x"}' })).status, 415);
assert.equal((await api('POST', '/projects', { name: 'x' }, { Origin: 'https://evil.example' })).status, 403);

step('validación');
assert.equal((await api('POST', '/projects', { name: '' })).status, 400);
assert.equal((await api('POST', '/projects', { name: 'x', repo: 'no valido' })).status, 400);

step('proyecto, categoría, tarea y comentario');
// Leftovers from a run that failed halfway.
for (const p of (await api('GET', '/projects')).data.filter((p) => p.name === 'Prueba E2E')) await api('DELETE', '/projects/' + p.id);
const v0 = (await api('GET', '/version')).data.version;
const { data: created } = await api('POST', '/projects', { name: 'Prueba E2E', kind: 'code', repo: 'alons-dev/demo' });
const pid = created.id;
let { data: detail } = await api('GET', '/projects/' + pid);
assert.equal(detail.sections.length, 1);
const sectionId = detail.sections[0].id;
const { data: task } = await api('POST', `/sections/${sectionId}/tasks`, { text: 'Tarea del dueño', p: 1, c: 2 });
assert.equal((await api('PATCH', '/tasks/' + task.id, { status: 'doing' })).status, 200);
assert.equal((await api('PATCH', '/tasks/' + task.id, { p: 9 })).status, 400);
await api('POST', `/tasks/${task.id}/comments`, { text: 'Comentario del dueño' });
assert.ok((await api('GET', '/version')).data.version > v0, 'la versión sube con cada cambio');
({ data: detail } = await api('GET', '/projects/' + pid));
const t = detail.sections[0].tasks[0];
assert.deepEqual([t.status, t.p, t.c, t.createdBy, t.comments[0].author], ['doing', 1, 2, 'user', 'user']);

// ── MCP connector: OAuth login (dynamic registration + PKCE) ──
step('MCP sin token: 401 con el desafío OAuth');
const noToken = await http('/mcp', { method: 'POST' });
assert.equal(noToken.status, 401);
assert.match(noToken.headers.get('WWW-Authenticate'), /resource_metadata=/);

step('registro del cliente');
const redirectUri = 'http://localhost:9999/callback';
const reg = await (
  await http('/oauth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'E2E', redirect_uris: [redirectUri], token_endpoint_auth_method: 'none' }),
  })
).json();
assert.ok(reg.client_id);

step('autorizar: pantalla de permiso y aprobar');
const verifier = randomBytes(32).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');
const q = new URLSearchParams({
  response_type: 'code',
  client_id: reg.client_id,
  redirect_uri: redirectUri,
  code_challenge: challenge,
  code_challenge_method: 'S256',
  state: 'xyz',
  scope: 'tasks',
  resource: BASE + '/mcp',
});
const consent = await http('/authorize?' + q);
assert.equal(consent.status, 200);
const html = await consent.text();
// If the CSP does not allow returning to the app, Chrome silently blocks the redirect after «Conectar».
assert.match(consent.headers.get('Content-Security-Policy'), /form-action 'self' http:\/\/localhost:9999(;|$)/);
assert.match(html, /Conectar E2E|¿Conectar E2E/);
const handle = html.match(/name="handle" value="([^"]+)"/)[1];
const approve = await http('/authorize', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: BASE },
  body: new URLSearchParams({ handle, decision: 'approve' }),
});
assert.equal(approve.status, 302);
const back = new URL(approve.headers.get('Location'));
assert.equal(back.searchParams.get('state'), 'xyz');
const code = back.searchParams.get('code');
assert.ok(code);

step('canjear el código por un token');
const token = await (
  await http('/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: reg.client_id, code_verifier: verifier, resource: BASE + '/mcp' }),
  })
).json();
assert.ok(token.access_token, JSON.stringify(token));
assert.ok(token.refresh_token);

let rpcId = 0;
let protocolVersion;
async function mcp(method, params) {
  const res = await fetch(BASE + '/mcp', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token.access_token,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(protocolVersion ? { 'MCP-Protocol-Version': protocolVersion } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  });
  assert.equal(res.status, 200, await res.clone().text());
  const body = await res.json();
  assert.ok(!body.error, JSON.stringify(body.error));
  return body.result;
}
const call = async (name, args) => {
  const r = await mcp('tools/call', { name, arguments: args });
  return { text: r.content.map((c) => c.text).join('\n'), isError: !!r.isError };
};

step('MCP: initialize y herramientas');
const init = await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } });
protocolVersion = init.protocolVersion;
assert.match(init.instructions, /Never archive/);
assert.match(init.instructions, /set its priority p/, 'instrucciones nuevas');
const tools = (await mcp('tools/list', {})).tools.map((x) => x.name).sort();
assert.deepEqual(tools, ['add_comment', 'add_task', 'create_project', 'get_project', 'get_task', 'list_projects', 'update_task']);

step('MCP: el agente lee, crea, comenta y termina tareas');
assert.match((await call('list_projects', {})).text, /Prueba E2E \(id: prueba-e2e/);
const added = (await call('add_task', { project: 'prueba e2e', text: 'Tarea del agente', section: 'Nueva sección', p: 0, c: 1 })).text;
const agentTaskNumber = Number(added.match(/#(\d+)/)[1]);
assert.equal(agentTaskNumber, 2, 'segunda tarea del proyecto');
assert.equal((await call('update_task', { project: pid, task: agentTaskNumber, status: 'archived' })).isError, true, 'el agente no archiva');
await call('update_task', { project: pid, task: agentTaskNumber, status: 'doing', p: 3, c: 3 }); // p and c are no longer the agent's: they are ignored
await call('add_comment', { project: pid, task: agentTaskNumber, text: 'Hecho en https://github.com/alons-dev/demo/pull/1' });
await call('update_task', { project: pid, task: agentTaskNumber, status: 'done' });
const md = (await call('get_project', { project: pid })).text;
assert.ok(md.includes(`- [x] #${agentTaskNumber} Tarea del agente <!-- p=0 c=1 -->`), 'el agente fija p y c');
assert.match(md, /Claude: Hecho en https:\/\/github.com/);
assert.match(md, /modelo: Opus 5.5 · esfuerzo alto/, 'la tarea del dueño con c=2 indica su modelo');
assert.equal((await call('get_task', { project: pid, task: 999 })).isError, true);

step('la web ve lo que hizo el agente');
({ data: detail } = await api('GET', '/projects/' + pid));
const fromAgent = detail.sections.flatMap((s) => s.tasks).find((x) => x.number === agentTaskNumber);
assert.deepEqual([fromAgent.status, fromAgent.p, fromAgent.c, fromAgent.rp, fromAgent.rc, fromAgent.createdBy], ['done', 0, 1, null, null, 'agent']);
assert.equal(fromAgent.comments[0].author, 'agent');

step('números por proyecto: el de una tarea borrada se reutiliza');
const added3 = (await api('POST', `/sections/${sectionId}/tasks`, { text: 'Tercera' })).data;
assert.equal(added3.number, 3);
assert.equal((await api('DELETE', '/tasks/' + task.id)).status, 200); // #1
assert.equal((await api('POST', `/sections/${sectionId}/tasks`, { text: 'Ocupa el hueco' })).data.number, 1);
assert.equal((await api('POST', `/sections/${sectionId}/tasks`, { text: 'Siguiente' })).data.number, 4);

step('arrastrar: los # se reparten para seguir el nuevo orden');
const layout = async () => {
  const d = (await api('GET', '/projects/' + pid)).data;
  return Object.fromEntries(d.sections.flatMap((s) => s.tasks.map((x) => [x.text, { id: x.id, number: x.number, sectionId: s.id }])));
};
let L = await layout();
const otherSection = L['Tarea del agente'].sectionId;
const move = (text, body) => api('POST', `/tasks/${L[text].id}/move`, body);
// #4 before #1, in its category: everything in between moves up one place.
assert.equal((await move('Siguiente', { sectionId, anchor: { id: L['Ocupa el hueco'].id, place: 'before' } })).status, 200);
L = await layout();
assert.deepEqual(['Siguiente', 'Ocupa el hueco', 'Tarea del agente', 'Tercera'].map((x) => L[x].number), [1, 2, 3, 4]);
// To another category, before a specific task.
await move('Tercera', { sectionId: otherSection, anchor: { id: L['Tarea del agente'].id, place: 'before' } });
L = await layout();
assert.deepEqual([L['Tercera'].number, L['Tarea del agente'].number, L['Tercera'].sectionId], [3, 4, otherSection]);
// With a gap (#2 deleted), the gap stays where it is.
await api('DELETE', '/tasks/' + L['Ocupa el hueco'].id);
await move('Tarea del agente', { sectionId: otherSection, anchor: { id: L['Siguiente'].id, place: 'before' } });
L = await layout();
assert.deepEqual(['Tarea del agente', 'Siguiente', 'Tercera'].map((x) => L[x].number), [1, 3, 4]);
// Without an anchor it only changes category and keeps its #.
await move('Tercera', { sectionId });
L = await layout();
assert.deepEqual([L['Tercera'].number, L['Tercera'].sectionId], [4, sectionId]);
assert.equal((await move('Tercera', { sectionId: 999999 })).status, 404);
assert.equal((await move('Tercera', { sectionId, anchor: { id: 999999, place: 'after' } })).status, 404);
assert.equal((await move('Tercera', { sectionId, anchor: { id: 1, place: 'encima' } })).status, 400);

step('ideas: el agente las apunta, no las trabaja y pasan a pendientes');
assert.match(init.instructions, /"idea" is not ready yet/);
const idea = (await call('add_task', { project: pid, text: 'Idea del agente', status: 'idea', p: 3, c: 0 })).text;
const ideaNumber = Number(idea.match(/#(\d+)/)[1]);
assert.match(idea, /Added idea/);
assert.ok((await call('get_project', { project: pid })).text.includes(`- [?] #${ideaNumber} Idea del agente <!-- p=3 c=0 -->\n`), 'sin modelo: aún no se trabaja');
L = await layout();
const ideaId = L['Idea del agente'].id;
const webIdea = (await api('POST', `/sections/${sectionId}/tasks`, { text: 'Idea mía', status: 'idea' })).data;
assert.equal((await api('PATCH', '/tasks/' + ideaId, { status: 'todo' })).status, 200);
const ideas = (await api('GET', '/projects')).data.find((p) => p.id === pid).counts;
assert.deepEqual([ideas.idea, ideas.todo], [1, 3]);
assert.equal((await api('DELETE', '/tasks/' + webIdea.id)).status, 200);

step('compartir: el dueño añade a una amiga por su usuario de GitHub');
const FRIEND = 'amiga-e2e';
for (const p of (await api('GET', '/projects')).data.filter((p) => p.name === 'Privado E2E')) await api('DELETE', '/projects/' + p.id);
const privado = (await api('POST', '/projects', { name: 'Privado E2E', kind: 'life' })).data.id;
assert.equal((await api('POST', `/projects/${pid}/members`, { login: 'no válido!' })).status, 400);
assert.equal((await api('POST', `/projects/${pid}/members`, { login: 'alons-dev' })).status, 403, 'el dueño ya tiene acceso');
assert.equal((await api('POST', `/projects/${pid}/members`, { login: '@Amiga-E2E' })).status, 201);
assert.deepEqual((await api('GET', `/projects/${pid}/members`)).data, [{ login: FRIEND, role: 'editor' }], 'sin rol: editor');
assert.deepEqual((await api('GET', '/projects')).data.find((p) => p.id === pid).members, [{ login: FRIEND, role: 'editor' }]);

step('compartir: sin proyectos compartidos no se entra');
const ownerJar = new Map(jar);
jar.clear();
assert.equal((await http('/auth/login?as=nadie-e2e')).status, 403);

step('compartir: la amiga solo ve y toca lo compartido');
assert.equal((await http('/auth/login?as=' + FRIEND)).status, 302);
const me2 = (await api('GET', '/me')).data;
assert.deepEqual([me2.login, me2.owner, me2.ownerLogin], [FRIEND, false, 'alons-dev']);
assert.deepEqual((await api('GET', '/projects')).data.map((p) => p.id), [pid]);
assert.equal((await api('GET', '/projects/' + privado)).status, 404, 'lo no compartido «no existe»');
assert.equal((await api('POST', '/projects', { name: 'Mío' })).status, 403);
assert.equal((await api('PATCH', '/projects/' + pid, { name: 'Robado' })).status, 403);
assert.equal((await api('DELETE', '/projects/' + pid)).status, 403);
assert.equal((await api('POST', `/projects/${pid}/members`, { login: 'otro' })).status, 403);
assert.equal((await api('DELETE', '/sections/' + sectionId)).status, 403, 'borrar categorías: solo el dueño');
const privSection = (await api('POST', `/projects/${privado}/sections`, { name: 'x' })).status;
assert.equal(privSection, 404);
const friendTask = (await api('POST', `/sections/${sectionId}/tasks`, { text: 'Tarea de la amiga', p: 2 })).data;
assert.equal((await api('PATCH', '/tasks/' + friendTask.id, { status: 'doing' })).status, 200);
await api('POST', `/tasks/${friendTask.id}/comments`, { text: 'Me pongo con ella' });
const seen = (await api('POST', `/projects/${pid}/presence`, { editing: friendTask.id })).data.online;
assert.ok(seen.some((o) => o.login === FRIEND && o.client === 'web' && o.editing === friendTask.id));
const friendView = (await api('GET', '/projects/' + pid)).data;
const ft = friendView.sections.flatMap((s) => s.tasks).find((x) => x.id === friendTask.id);
assert.deepEqual([ft.createdLogin, ft.updatedBy, ft.comments[0].login], [FRIEND, FRIEND, FRIEND]);
assert.deepEqual(friendView.members, [{ login: FRIEND, role: 'editor' }]);
assert.equal(friendView.role, 'editor');

step('compartir: el agente de la amiga, con su propio login OAuth');
const friendCall = await connectMcp();
const friendList = (await friendCall('list_projects', {})).text;
assert.match(friendList, /Prueba E2E/);
assert.doesNotMatch(friendList, /Privado E2E/);
assert.equal((await friendCall('get_project', { project: privado })).isError, true);
assert.equal((await friendCall('create_project', { name: 'Mío', kind: 'life' })).isError, true);
await friendCall('add_comment', { project: pid, task: friendTask.number, text: 'Hecho por el Claude de la amiga' });
const friendMd = (await friendCall('get_project', { project: pid })).text;
assert.match(friendMd, /compartido: @alons-dev \(dueño\), @amiga-e2e \(editor\)/);
assert.match(friendMd, /tu rol: editor/);
assert.match(friendMd, /Claude \(@amiga-e2e\): Hecho por el Claude de la amiga/);
assert.match(friendMd, /@amiga-e2e: Me pongo con ella/);
const friendJar = new Map(jar);

step('compartir: el dueño ve quién está y quién cambió qué');
jar.clear();
for (const [k, v] of ownerJar) jar.set(k, v);
const presence = (await api('GET', '/version?project=' + pid)).data.online;
assert.ok(presence.some((o) => o.login === FRIEND && o.client === 'web' && o.editing === friendTask.id), 'la amiga en la web, editando');
assert.ok(presence.some((o) => o.login === FRIEND && o.client === 'agent'), 'y su agente trabajando');
const ownerSees = (await api('GET', '/projects/' + pid)).data.sections.flatMap((s) => s.tasks).find((x) => x.id === friendTask.id);
assert.equal(ownerSees.updatedBy, FRIEND + '/agent', 'el último cambio fue de su agente');

step('compartir: al quitarla deja de entrar (web y conector)');
assert.equal((await api('DELETE', `/projects/${pid}/members/${FRIEND}`)).status, 200);
assert.deepEqual((await api('GET', `/projects/${pid}/members`)).data, []);
jar.clear();
for (const [k, v] of friendJar) jar.set(k, v);
assert.equal((await api('GET', '/projects')).status, 401);
const gone = await fetch(BASE + '/mcp', { method: 'POST', headers: { Authorization: 'Bearer ' + friendCall.token, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
assert.equal(gone.status, 403);
jar.clear();
for (const [k, v] of ownerJar) jar.set(k, v);
assert.equal((await api('DELETE', '/projects/' + privado)).status, 200);

/** Signs in as another account (the owner gets their session back). */
const asUser = async (login) => {
  jar.clear();
  if (login === 'alons-dev') for (const [k, v] of ownerJar) jar.set(k, v);
  else assert.equal((await http('/auth/login?as=' + login)).status, 302, 'entra ' + login);
};

step('roles: feedback lo ve todo pero solo propone ideas');
const rp = (await api('POST', '/projects', { name: 'Roles E2E', kind: 'life' })).data.id;
const rs = (await api('GET', '/projects/' + rp)).data.sections[0].id;
const base = (await api('POST', `/sections/${rs}/tasks`, { text: 'Base' })).data;
for (const [login, role] of [['fb-e2e', 'feedback'], ['admin-e2e', 'admin'], ['prop-e2e', 'owner'], ['ed-e2e', undefined]]) {
  assert.equal((await api('POST', `/projects/${rp}/members`, { login, role })).status, 201, login);
}
await asUser('fb-e2e');
const fbView = (await api('GET', '/projects/' + rp)).data;
assert.equal(fbView.role, 'feedback');
assert.equal(fbView.sections[0].tasks.length, 1, 've las tareas');
assert.equal((await api('POST', `/sections/${rs}/tasks`, { text: 'Tarea no' })).status, 403);
assert.equal((await api('POST', `/sections/${rs}/tasks`, { text: 'Idea sí', status: 'idea' })).status, 201);
assert.equal((await api('PATCH', '/tasks/' + base.id, { status: 'doing' })).status, 403);
assert.equal((await api('POST', `/tasks/${base.id}/comments`, { text: 'x' })).status, 403);
assert.equal((await api('POST', `/projects/${rp}/sections`, { name: 'x' })).status, 403);
assert.equal((await api('POST', `/projects/${rp}/members`, { login: 'otro-e2e' })).status, 403);
const fbCall = await connectMcp();
assert.equal((await fbCall('add_task', { project: rp, text: 'Tarea del agente', p: 1, c: 1 })).isError, true);
assert.match((await fbCall('add_task', { project: rp, text: 'Idea del agente', status: 'idea', p: 1, c: 1 })).text, /Added idea/);
assert.match((await fbCall('get_project', { project: rp })).text, /tu rol: feedback/);

step('roles: editor crea categorías y cambia estados, pero no borra ni invita');
await asUser('ed-e2e');
const edSection = (await api('POST', `/projects/${rp}/sections`, { name: 'Del editor' })).data.id;
assert.equal((await api('PATCH', '/sections/' + edSection, { name: 'Del editor bis' })).status, 200);
assert.equal((await api('DELETE', '/sections/' + edSection)).status, 403);
assert.equal((await api('PATCH', '/tasks/' + base.id, { status: 'done' })).status, 200);
assert.equal((await api('DELETE', '/tasks/' + base.id)).status, 403);
assert.equal((await api('POST', `/projects/${rp}/members`, { login: 'otro-e2e' })).status, 403);
assert.equal((await api('PATCH', '/projects/' + rp, { name: 'No' })).status, 403);

step('Listo: archivar todo de una vez');
const done2 = (await api('POST', `/sections/${edSection}/tasks`, { text: 'Otra lista', status: 'done' })).data;
assert.deepEqual((await api('POST', `/projects/${rp}/archive-done`, { sectionId: edSection })).data, { archived: 1 }, 'solo esa categoría');
assert.deepEqual((await api('POST', `/projects/${rp}/archive-done`, {})).data, { archived: 1 }, 'el resto del proyecto');
const archivedNow = (await api('GET', '/projects/' + rp)).data.sections.flatMap((s) => s.tasks).filter((t) => [base.id, done2.id].includes(t.id));
assert.deepEqual(archivedNow.map((t) => t.status), ['archived', 'archived']);
assert.equal((await api('POST', `/projects/${privado}/archive-done`, {})).status, 404, 'no compartido');

step('roles: admin gestiona todo menos borrar el proyecto');
await asUser('admin-e2e');
assert.equal((await api('PATCH', '/projects/' + rp, { name: 'Roles E2E bis' })).status, 200);
assert.equal((await api('DELETE', '/sections/' + edSection)).status, 200);
assert.equal((await api('POST', `/projects/${rp}/members`, { login: 'nuevo-e2e', role: 'admin' })).status, 201);
assert.equal((await api('POST', `/projects/${rp}/members`, { login: 'nuevo2-e2e', role: 'owner' })).status, 403, 'no da propietario');
assert.equal((await api('PATCH', `/projects/${rp}/members/prop-e2e`, { role: 'editor' })).status, 403, 'no toca a un propietario');
assert.equal((await api('DELETE', `/projects/${rp}/members/prop-e2e`)).status, 403);
assert.equal((await api('PATCH', `/projects/${rp}/members/fb-e2e`, { role: 'editor' })).status, 200);
assert.equal((await api('DELETE', `/projects/${rp}/members/nuevo-e2e`)).status, 200);
assert.equal((await api('DELETE', '/projects/' + rp)).status, 403);

step('roles: un propietario invitado puede borrar el proyecto');
await asUser('prop-e2e');
assert.equal((await api('POST', `/projects/${rp}/members`, { login: 'nuevo2-e2e', role: 'owner' })).status, 201);
assert.equal((await api('POST', '/projects', { name: 'Propio' })).status, 403, 'crear proyectos: solo el dueño');
assert.equal((await api('DELETE', '/projects/' + rp)).status, 200);
await asUser('alons-dev');

step('modelos por complejidad: el dueño los cambia y el agente los usa');
const me0 = (await api('GET', '/me')).data;
assert.deepEqual(me0.models['2'], { model: 'claude-opus-5-5', effort: 'high' });
const models = { ...me0.models, '2': { model: 'claude-sonnet-5-5', effort: 'max' } };
assert.equal((await api('PUT', '/settings/models', { ...models, '2': { model: 'gpt-4', effort: null } })).status, 400);
assert.equal((await api('PUT', '/settings/models', models)).status, 200);
await call('add_task', { project: pid, text: 'Compleja', p: 1, c: 2 });
assert.match((await call('get_project', { project: pid })).text, /modelo: Sonnet 5.5 · esfuerzo máximo/);
const ownerMcp = await connectMcp();
assert.match((await ownerMcp('get_project', { project: pid })).text, /modelo: Sonnet 5.5 · esfuerzo máximo/);
assert.equal((await api('PUT', '/settings/models', me0.models)).status, 200);

step('direcciones limpias: /<id> sirve la web');
const page = await fetch(BASE + '/' + pid);
assert.equal(page.status, 200);
assert.match(await page.text(), /id="projects"/);
assert.equal((await fetch(BASE + '/api/nada')).status, 401, 'la API sigue siendo la API');

step('token caducado o falso: 401');
assert.equal((await fetch(BASE + '/mcp', { method: 'POST', headers: { Authorization: 'Bearer nope' } })).status, 401);

step('limpieza');
assert.equal((await api('DELETE', '/projects/' + pid)).status, 200);
assert.equal((await api('GET', '/projects/' + pid)).status, 404);
await http('/auth/logout', { method: 'POST' });
assert.equal((await api('GET', '/projects')).status, 401);

console.log('\nTodo OK');
