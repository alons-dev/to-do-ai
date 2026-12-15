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
step('no session: 401');
assert.equal((await api('GET', '/projects')).status, 401);

step('local sign-in');
const login = await http('/auth/login?next=/');
assert.equal(login.status, 302);
assert.ok(jar.has('__Host-todo_session'));
assert.equal((await api('GET', '/me')).data.login, 'alons-dev');

step('CSRF: requests without Origin or JSON are rejected');
assert.equal((await http('/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"name":"x"}' })).status, 403);
assert.equal((await http('/api/projects', { method: 'POST', headers: { 'Content-Type': 'text/plain', Origin: BASE }, body: '{"name":"x"}' })).status, 415);
assert.equal((await api('POST', '/projects', { name: 'x' }, { Origin: 'https://evil.example' })).status, 403);

step('validation');
assert.equal((await api('POST', '/projects', { name: '' })).status, 400);
assert.equal((await api('POST', '/projects', { name: 'x', repo: 'no valido' })).status, 400);

step('project, category, task and comment');
// Leftovers from a run that failed halfway.
for (const p of (await api('GET', '/projects')).data.filter((p) => p.name === 'E2E Test')) await api('DELETE', '/projects/' + p.id);
const v0 = (await api('GET', '/version')).data.version;
const { data: created } = await api('POST', '/projects', { name: 'E2E Test', kind: 'code', repo: 'alons-dev/demo' });
const pid = created.id;
let { data: detail } = await api('GET', '/projects/' + pid);
assert.equal(detail.sections.length, 1);
const sectionId = detail.sections[0].id;
const { data: task } = await api('POST', `/sections/${sectionId}/tasks`, { text: 'Owner task', p: 1, c: 2 });
assert.equal((await api('PATCH', '/tasks/' + task.id, { status: 'doing' })).status, 200);
assert.equal((await api('PATCH', '/tasks/' + task.id, { p: 9 })).status, 400);
await api('POST', `/tasks/${task.id}/comments`, { text: 'Owner comment' });
assert.ok((await api('GET', '/version')).data.version > v0, 'the version goes up with every change');
({ data: detail } = await api('GET', '/projects/' + pid));
const t = detail.sections[0].tasks[0];
assert.deepEqual([t.status, t.p, t.c, t.createdBy, t.comments[0].author], ['doing', 1, 2, 'user', 'user']);

// ── MCP connector: OAuth login (dynamic registration + PKCE) ──
step('MCP without a token: 401 with the OAuth challenge');
const noToken = await http('/mcp', { method: 'POST' });
assert.equal(noToken.status, 401);
assert.match(noToken.headers.get('WWW-Authenticate'), /resource_metadata=/);

step('client registration');
const redirectUri = 'http://localhost:9999/callback';
const reg = await (
  await http('/oauth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'E2E', redirect_uris: [redirectUri], token_endpoint_auth_method: 'none' }),
  })
).json();
assert.ok(reg.client_id);

step('authorize: consent screen and approve');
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
// If the CSP does not allow returning to the app, Chrome silently blocks the redirect after «Connect».
assert.match(consent.headers.get('Content-Security-Policy'), /form-action 'self' http:\/\/localhost:9999(;|$)/);
assert.match(html, /Connect E2E/);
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

step('exchange the code for a token');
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

step('MCP: initialize and tools');
const init = await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } });
protocolVersion = init.protocolVersion;
assert.match(init.instructions, /Never archive/);
assert.match(init.instructions, /set its priority p/, 'current instructions');
const tools = (await mcp('tools/list', {})).tools.map((x) => x.name).sort();
assert.deepEqual(tools, ['add_comment', 'add_task', 'create_project', 'get_project', 'get_task', 'list_projects', 'update_task']);

step('MCP: the agent reads, creates, comments on and finishes tasks');
assert.match((await call('list_projects', {})).text, /E2E Test \(id: e2e-test/);
const added = (await call('add_task', { project: 'e2e test', text: 'Agent task', section: 'New section', p: 0, c: 1 })).text;
const agentTaskNumber = Number(added.match(/#(\d+)/)[1]);
assert.equal(agentTaskNumber, 2, 'second task in the project');
assert.equal((await call('update_task', { project: pid, task: agentTaskNumber, status: 'archived' })).isError, true, 'the agent does not archive');
await call('update_task', { project: pid, task: agentTaskNumber, status: 'doing', p: 3, c: 3 }); // p and c are no longer the agent's: they are ignored
await call('add_comment', { project: pid, task: agentTaskNumber, text: 'Done in https://github.com/alons-dev/demo/pull/1' });
await call('update_task', { project: pid, task: agentTaskNumber, status: 'done' });
const md = (await call('get_project', { project: pid })).text;
assert.ok(md.includes(`- [x] #${agentTaskNumber} Agent task <!-- p=0 c=1 -->`), 'the agent sets p and c');
assert.match(md, /Claude: Done in https:\/\/github.com/);
assert.match(md, /model: Opus 5.5 · high effort/, 'the owner task with c=2 shows its model');
assert.equal((await call('get_task', { project: pid, task: 999 })).isError, true);

step('the web sees what the agent did');
({ data: detail } = await api('GET', '/projects/' + pid));
const fromAgent = detail.sections.flatMap((s) => s.tasks).find((x) => x.number === agentTaskNumber);
assert.deepEqual([fromAgent.status, fromAgent.p, fromAgent.c, fromAgent.rp, fromAgent.rc, fromAgent.createdBy], ['done', 0, 1, null, null, 'agent']);
assert.equal(fromAgent.comments[0].author, 'agent');

step('numbers per project: a deleted task number is reused');
const added3 = (await api('POST', `/sections/${sectionId}/tasks`, { text: 'Third' })).data;
assert.equal(added3.number, 3);
assert.equal((await api('DELETE', '/tasks/' + task.id)).status, 200); // #1
assert.equal((await api('POST', `/sections/${sectionId}/tasks`, { text: 'Fills the gap' })).data.number, 1);
assert.equal((await api('POST', `/sections/${sectionId}/tasks`, { text: 'Next' })).data.number, 4);

step('drag: numbers are reassigned to follow the new order');
const layout = async () => {
  const d = (await api('GET', '/projects/' + pid)).data;
  return Object.fromEntries(d.sections.flatMap((s) => s.tasks.map((x) => [x.text, { id: x.id, number: x.number, sectionId: s.id }])));
};
let L = await layout();
const otherSection = L['Agent task'].sectionId;
const move = (text, body) => api('POST', `/tasks/${L[text].id}/move`, body);
// #4 before #1, in its category: everything in between moves up one place.
assert.equal((await move('Next', { sectionId, anchor: { id: L['Fills the gap'].id, place: 'before' } })).status, 200);
L = await layout();
assert.deepEqual(['Next', 'Fills the gap', 'Agent task', 'Third'].map((x) => L[x].number), [1, 2, 3, 4]);
// To another category, before a specific task.
await move('Third', { sectionId: otherSection, anchor: { id: L['Agent task'].id, place: 'before' } });
L = await layout();
assert.deepEqual([L['Third'].number, L['Agent task'].number, L['Third'].sectionId], [3, 4, otherSection]);
// With a gap (#2 deleted), the gap stays where it is.
await api('DELETE', '/tasks/' + L['Fills the gap'].id);
await move('Agent task', { sectionId: otherSection, anchor: { id: L['Next'].id, place: 'before' } });
L = await layout();
assert.deepEqual(['Agent task', 'Next', 'Third'].map((x) => L[x].number), [1, 3, 4]);
// Without an anchor it only changes category and keeps its #.
await move('Third', { sectionId });
L = await layout();
assert.deepEqual([L['Third'].number, L['Third'].sectionId], [4, sectionId]);
assert.equal((await move('Third', { sectionId: 999999 })).status, 404);
assert.equal((await move('Third', { sectionId, anchor: { id: 999999, place: 'after' } })).status, 404);
assert.equal((await move('Third', { sectionId, anchor: { id: 1, place: 'encima' } })).status, 400);

step('ideas: the agent files them, does not work on them, and they move to todo');
assert.match(init.instructions, /"idea" is not ready yet/);
const idea = (await call('add_task', { project: pid, text: 'Agent idea', status: 'idea', p: 3, c: 0 })).text;
const ideaNumber = Number(idea.match(/#(\d+)/)[1]);
assert.match(idea, /Added idea/);
assert.ok((await call('get_project', { project: pid })).text.includes(`- [?] #${ideaNumber} Agent idea <!-- p=3 c=0 -->\n`), 'no model: not worked on yet');
L = await layout();
const ideaId = L['Agent idea'].id;
const webIdea = (await api('POST', `/sections/${sectionId}/tasks`, { text: 'My idea', status: 'idea' })).data;
assert.equal((await api('PATCH', '/tasks/' + ideaId, { status: 'todo' })).status, 200);
const ideas = (await api('GET', '/projects')).data.find((p) => p.id === pid).counts;
assert.deepEqual([ideas.idea, ideas.todo], [1, 3]);
assert.equal((await api('DELETE', '/tasks/' + webIdea.id)).status, 200);

step('sharing: the owner adds a friend by GitHub username');
const FRIEND = 'friend-e2e';
for (const p of (await api('GET', '/projects')).data.filter((p) => p.name === 'Private E2E')) await api('DELETE', '/projects/' + p.id);
const privateId = (await api('POST', '/projects', { name: 'Private E2E', kind: 'life' })).data.id;
assert.equal((await api('POST', `/projects/${pid}/members`, { login: 'not valid!' })).status, 400);
assert.equal((await api('POST', `/projects/${pid}/members`, { login: 'alons-dev' })).status, 403, 'the owner already has access');
assert.equal((await api('POST', `/projects/${pid}/members`, { login: '@Friend-E2E' })).status, 201);
assert.deepEqual((await api('GET', `/projects/${pid}/members`)).data, [{ login: FRIEND, role: 'editor' }], 'no role given: editor');
assert.deepEqual((await api('GET', '/projects')).data.find((p) => p.id === pid).members, [{ login: FRIEND, role: 'editor' }]);

step('sharing: no shared projects, no access');
const ownerJar = new Map(jar);
jar.clear();
assert.equal((await http('/auth/login?as=nadie-e2e')).status, 403);

step('sharing: the friend only sees and touches what is shared');
assert.equal((await http('/auth/login?as=' + FRIEND)).status, 302);
const me2 = (await api('GET', '/me')).data;
assert.deepEqual([me2.login, me2.owner, me2.ownerLogin], [FRIEND, false, 'alons-dev']);
assert.deepEqual((await api('GET', '/projects')).data.map((p) => p.id), [pid]);
assert.equal((await api('GET', '/projects/' + privateId)).status, 404, 'what is not shared "does not exist"');
assert.equal((await api('POST', '/projects', { name: 'Mine' })).status, 403);
assert.equal((await api('PATCH', '/projects/' + pid, { name: 'Robado' })).status, 403);
assert.equal((await api('DELETE', '/projects/' + pid)).status, 403);
assert.equal((await api('POST', `/projects/${pid}/members`, { login: 'otro' })).status, 403);
assert.equal((await api('DELETE', '/sections/' + sectionId)).status, 403, 'deleting categories: owner only');
const privSection = (await api('POST', `/projects/${privateId}/sections`, { name: 'x' })).status;
assert.equal(privSection, 404);
const friendTask = (await api('POST', `/sections/${sectionId}/tasks`, { text: 'Friend task', p: 2 })).data;
assert.equal((await api('PATCH', '/tasks/' + friendTask.id, { status: 'doing' })).status, 200);
await api('POST', `/tasks/${friendTask.id}/comments`, { text: 'On it' });
const seen = (await api('POST', `/projects/${pid}/presence`, { editing: friendTask.id })).data.online;
assert.ok(seen.some((o) => o.login === FRIEND && o.client === 'web' && o.editing === friendTask.id));
const friendView = (await api('GET', '/projects/' + pid)).data;
const ft = friendView.sections.flatMap((s) => s.tasks).find((x) => x.id === friendTask.id);
assert.deepEqual([ft.createdLogin, ft.updatedBy, ft.comments[0].login], [FRIEND, FRIEND, FRIEND]);
assert.deepEqual(friendView.members, [{ login: FRIEND, role: 'editor' }]);
assert.equal(friendView.role, 'editor');

step('sharing: the friend agent, with its own OAuth login');
const friendCall = await connectMcp();
const friendList = (await friendCall('list_projects', {})).text;
assert.match(friendList, /E2E Test/);
assert.doesNotMatch(friendList, /Privado E2E/);
assert.equal((await friendCall('get_project', { project: privateId })).isError, true);
assert.equal((await friendCall('create_project', { name: 'Mine', kind: 'life' })).isError, true);
await friendCall('add_comment', { project: pid, task: friendTask.number, text: 'Done by the friend Claude' });
const friendMd = (await friendCall('get_project', { project: pid })).text;
assert.match(friendMd, /shared: @alons-dev \(owner\), @friend-e2e \(editor\)/);
assert.match(friendMd, /your role: editor/);
assert.match(friendMd, /Claude \(@friend-e2e\): Done by the friend Claude/);
assert.match(friendMd, /@friend-e2e: On it/);
const friendJar = new Map(jar);

step('sharing: the owner sees who is here and who changed what');
jar.clear();
for (const [k, v] of ownerJar) jar.set(k, v);
const presence = (await api('GET', '/version?project=' + pid)).data.online;
assert.ok(presence.some((o) => o.login === FRIEND && o.client === 'web' && o.editing === friendTask.id), 'the friend is on the web, editing');
assert.ok(presence.some((o) => o.login === FRIEND && o.client === 'agent'), 'and her agent is working');
const ownerSees = (await api('GET', '/projects/' + pid)).data.sections.flatMap((s) => s.tasks).find((x) => x.id === friendTask.id);
assert.equal(ownerSees.updatedBy, FRIEND + '/agent', 'the last change was made by her agent');

step('sharing: once removed she can no longer get in (web and connector)');
assert.equal((await api('DELETE', `/projects/${pid}/members/${FRIEND}`)).status, 200);
assert.deepEqual((await api('GET', `/projects/${pid}/members`)).data, []);
jar.clear();
for (const [k, v] of friendJar) jar.set(k, v);
assert.equal((await api('GET', '/projects')).status, 401);
const gone = await fetch(BASE + '/mcp', { method: 'POST', headers: { Authorization: 'Bearer ' + friendCall.token, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
assert.equal(gone.status, 403);
jar.clear();
for (const [k, v] of ownerJar) jar.set(k, v);
assert.equal((await api('DELETE', '/projects/' + privateId)).status, 200);

/** Signs in as another account (the owner gets their session back). */
const asUser = async (login) => {
  jar.clear();
  if (login === 'alons-dev') for (const [k, v] of ownerJar) jar.set(k, v);
  else assert.equal((await http('/auth/login?as=' + login)).status, 302, 'entra ' + login);
};

step('roles: feedback sees everything but can only propose ideas');
const rp = (await api('POST', '/projects', { name: 'Roles E2E', kind: 'life' })).data.id;
const rs = (await api('GET', '/projects/' + rp)).data.sections[0].id;
const base = (await api('POST', `/sections/${rs}/tasks`, { text: 'Base' })).data;
for (const [login, role] of [['fb-e2e', 'feedback'], ['admin-e2e', 'admin'], ['owner-e2e', 'owner'], ['ed-e2e', undefined]]) {
  assert.equal((await api('POST', `/projects/${rp}/members`, { login, role })).status, 201, login);
}
await asUser('fb-e2e');
const fbView = (await api('GET', '/projects/' + rp)).data;
assert.equal(fbView.role, 'feedback');
assert.equal(fbView.sections[0].tasks.length, 1, 'sees the tasks');
assert.equal((await api('POST', `/sections/${rs}/tasks`, { text: 'Task: no' })).status, 403);
assert.equal((await api('POST', `/sections/${rs}/tasks`, { text: 'Idea: yes', status: 'idea' })).status, 201);
assert.equal((await api('PATCH', '/tasks/' + base.id, { status: 'doing' })).status, 403);
assert.equal((await api('POST', `/tasks/${base.id}/comments`, { text: 'x' })).status, 403);
assert.equal((await api('POST', `/projects/${rp}/sections`, { name: 'x' })).status, 403);
assert.equal((await api('POST', `/projects/${rp}/members`, { login: 'other-e2e' })).status, 403);
const fbCall = await connectMcp();
assert.equal((await fbCall('add_task', { project: rp, text: 'Agent task', p: 1, c: 1 })).isError, true);
assert.match((await fbCall('add_task', { project: rp, text: 'Agent idea', status: 'idea', p: 1, c: 1 })).text, /Added idea/);
assert.match((await fbCall('get_project', { project: rp })).text, /your role: feedback/);

step('roles: editor creates categories and changes statuses, but does not delete or invite');
await asUser('ed-e2e');
const edSection = (await api('POST', `/projects/${rp}/sections`, { name: 'Editor category' })).data.id;
assert.equal((await api('PATCH', '/sections/' + edSection, { name: 'Editor category, renamed' })).status, 200);
assert.equal((await api('DELETE', '/sections/' + edSection)).status, 403);
assert.equal((await api('PATCH', '/tasks/' + base.id, { status: 'done' })).status, 200);
assert.equal((await api('DELETE', '/tasks/' + base.id)).status, 403);
assert.equal((await api('POST', `/projects/${rp}/members`, { login: 'other-e2e' })).status, 403);
assert.equal((await api('PATCH', '/projects/' + rp, { name: 'No' })).status, 403);

step('done: archive everything at once');
const done2 = (await api('POST', `/sections/${edSection}/tasks`, { text: 'Another done one', status: 'done' })).data;
assert.deepEqual((await api('POST', `/projects/${rp}/archive-done`, { sectionId: edSection })).data, { archived: 1 }, 'only that category');
assert.deepEqual((await api('POST', `/projects/${rp}/archive-done`, {})).data, { archived: 1 }, 'the rest of the project');
const archivedNow = (await api('GET', '/projects/' + rp)).data.sections.flatMap((s) => s.tasks).filter((t) => [base.id, done2.id].includes(t.id));
assert.deepEqual(archivedNow.map((t) => t.status), ['archived', 'archived']);
assert.equal((await api('POST', `/projects/${privateId}/archive-done`, {})).status, 404, 'not shared');

step('roles: admin manages everything but deleting the project');
await asUser('admin-e2e');
assert.equal((await api('PATCH', '/projects/' + rp, { name: 'Roles E2E bis' })).status, 200);
assert.equal((await api('DELETE', '/sections/' + edSection)).status, 200);
assert.equal((await api('POST', `/projects/${rp}/members`, { login: 'new-e2e', role: 'admin' })).status, 201);
assert.equal((await api('POST', `/projects/${rp}/members`, { login: 'new2-e2e', role: 'owner' })).status, 403, 'cannot grant owner');
assert.equal((await api('PATCH', `/projects/${rp}/members/owner-e2e`, { role: 'editor' })).status, 403, 'cannot change an owner');
assert.equal((await api('DELETE', `/projects/${rp}/members/owner-e2e`)).status, 403);
assert.equal((await api('PATCH', `/projects/${rp}/members/fb-e2e`, { role: 'editor' })).status, 200);
assert.equal((await api('DELETE', `/projects/${rp}/members/new-e2e`)).status, 200);
assert.equal((await api('DELETE', '/projects/' + rp)).status, 403);

step('roles: an invited owner can delete the project');
await asUser('owner-e2e');
assert.equal((await api('POST', `/projects/${rp}/members`, { login: 'new2-e2e', role: 'owner' })).status, 201);
assert.equal((await api('POST', '/projects', { name: 'Own' })).status, 403, 'creating projects: owner only');
assert.equal((await api('DELETE', '/projects/' + rp)).status, 200);
await asUser('alons-dev');

step('models by complexity: the owner changes them and the agent uses them');
const me0 = (await api('GET', '/me')).data;
assert.deepEqual(me0.models['2'], { model: 'claude-opus-5-5', effort: 'high' });
const models = { ...me0.models, '2': { model: 'claude-sonnet-5-5', effort: 'max' } };
assert.equal((await api('PUT', '/settings/models', { ...models, '2': { model: 'gpt-4', effort: null } })).status, 400);
assert.equal((await api('PUT', '/settings/models', models)).status, 200);
await call('add_task', { project: pid, text: 'Complex', p: 1, c: 2 });
assert.match((await call('get_project', { project: pid })).text, /model: Sonnet 5.5 · max effort/);
const ownerMcp = await connectMcp();
assert.match((await ownerMcp('get_project', { project: pid })).text, /model: Sonnet 5.5 · max effort/);
assert.equal((await api('PUT', '/settings/models', me0.models)).status, 200);

step('clean URLs: /<id> serves the web');
const page = await fetch(BASE + '/' + pid);
assert.equal(page.status, 200);
assert.match(await page.text(), /id="projects"/);
assert.equal((await fetch(BASE + '/api/nothing')).status, 401, 'the API is still the API');

step('expired or fake token: 401');
assert.equal((await fetch(BASE + '/mcp', { method: 'POST', headers: { Authorization: 'Bearer nope' } })).status, 401);

step('cleanup');
assert.equal((await api('DELETE', '/projects/' + pid)).status, 200);
assert.equal((await api('GET', '/projects/' + pid)).status, 404);
await http('/auth/logout', { method: 'POST' });
assert.equal((await api('GET', '/projects')).status, 401);

console.log('\nAll OK');
