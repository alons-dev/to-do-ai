// Web API (cookie session). JSON only and same-origin: so no other site can write.

import { z } from 'zod';
import { archiveDoneInput, commentInput, memberInput, modelsInput, presenceInput, roleInput, projectInput, projectPatch, newSectionInput, sectionInput, taskInput, taskMove, taskPatch } from '../shared/schemas';
import { currentLogin, viewerFor } from './auth';
import { ownerLogin, type Env } from './env';
import { Forbidden, NotFound, Store } from './store';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const error = (message: string, status: number) => json({ error: message }, status);

async function body<T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T>> {
  return schema.parse(await request.json());
}

type Handler = (args: { store: Store; request: Request; params: string[]; login: string; env: Env; url: URL }) => Promise<Response>;

const routes: [string, RegExp, Handler][] = [
  // Who I am and the models by complexity (everyone sees them; only the owner changes them).
  ['GET', /^\/api\/me$/, async ({ login, store, env }) => json({ login, owner: store.viewer!.owner, ownerLogin: ownerLogin(env), models: await store.models() })],
  ['PUT', /^\/api\/settings\/models$/, async ({ store, request }) => {
    await store.setModels(await body(request, modelsInput));
    return json(await store.models());
  }],
  // With ?project=<id>, also who is in that project right now (the web polls it every few seconds).
  ['GET', /^\/api\/version$/, async ({ store, url }) => {
    const project = url.searchParams.get('project');
    const version = await store.version();
    if (!project) return json({ version });
    return json({ version, online: await store.online(project) });
  }],

  ['GET', /^\/api\/projects$/, async ({ store }) => json(await store.listProjects())],
  ['POST', /^\/api\/projects$/, async ({ store, request }) => json({ id: await store.createProject(await body(request, projectInput)) }, 201)],
  ['GET', /^\/api\/projects\/([\w-]+)$/, async ({ store, params }) => json(await store.getProject(params[0]))],
  ['PATCH', /^\/api\/projects\/([\w-]+)$/, async ({ store, request, params }) => {
    await store.updateProject(params[0], await body(request, projectPatch));
    return json({ ok: true });
  }],
  ['DELETE', /^\/api\/projects\/([\w-]+)$/, async ({ store, params }) => {
    await store.deleteProject(params[0]);
    return json({ ok: true });
  }],

  ['POST', /^\/api\/projects\/([\w-]+)\/sections$/, async ({ store, request, params }) => {
    await store.getProject(params[0]);
    const { name, status } = await body(request, newSectionInput);
    return json({ id: await store.addSection(params[0], name, status ?? null) }, 201);
  }],
  ['PATCH', /^\/api\/sections\/(\d+)$/, async ({ store, request, params }) => {
    await store.renameSection(Number(params[0]), (await body(request, sectionInput)).name);
    return json({ ok: true });
  }],
  ['DELETE', /^\/api\/sections\/(\d+)$/, async ({ store, params }) => {
    await store.deleteSection(Number(params[0]));
    return json({ ok: true });
  }],

  // Tasks the owner creates: p and c are theirs; rp / rc are only set by the agent.
  ['POST', /^\/api\/sections\/(\d+)\/tasks$/, async ({ store, request, params }) => {
    const t = await body(request, taskInput);
    return json(await store.addTask(Number(params[0]), { ...t, createdBy: 'user' }), 201);
  }],
  ['PATCH', /^\/api\/tasks\/(\d+)$/, async ({ store, request, params }) => {
    await store.updateTask(Number(params[0]), await body(request, taskPatch));
    return json({ ok: true });
  }],
  ['POST', /^\/api\/tasks\/(\d+)\/move$/, async ({ store, request, params }) => {
    const { sectionId, anchor } = await body(request, taskMove);
    await store.moveTask(Number(params[0]), sectionId, anchor);
    return json({ ok: true });
  }],
  ['DELETE', /^\/api\/tasks\/(\d+)$/, async ({ store, params }) => {
    await store.deleteTask(Number(params[0]));
    return json({ ok: true });
  }],
  // Archive everything in Done at once: the whole project or one category.
  ['POST', /^\/api\/projects\/([\w-]+)\/archive-done$/, async ({ store, request, params }) => {
    return json({ archived: await store.archiveDone(params[0], (await body(request, archiveDoneInput)).sectionId) });
  }],

  ['POST', /^\/api\/tasks\/(\d+)\/comments$/, async ({ store, request, params }) => {
    const { text } = await body(request, commentInput);
    return json({ id: await store.addComment(Number(params[0]), 'user', text) }, 201);
  }],
  ['DELETE', /^\/api\/comments\/(\d+)$/, async ({ store, params }) => {
    await store.deleteComment(Number(params[0]));
    return json({ ok: true });
  }],

  // Sharing: owners and admins add, change and remove collaborators (Store checks the role).
  ['GET', /^\/api\/projects\/([\w-]+)\/members$/, async ({ store, params }) => json(await store.members(params[0]))],
  ['POST', /^\/api\/projects\/([\w-]+)\/members$/, async ({ store, request, params, env }) => {
    const { login, role } = await body(request, memberInput);
    await store.addMember(params[0], login, role, ownerLogin(env));
    return json({ ok: true }, 201);
  }],
  ['PATCH', /^\/api\/projects\/([\w-]+)\/members\/([\w-]+)$/, async ({ store, request, params, env }) => {
    await store.setRole(params[0], params[1], (await body(request, roleInput)).role, ownerLogin(env));
    return json({ ok: true });
  }],
  ['DELETE', /^\/api\/projects\/([\w-]+)\/members\/([\w-]+)$/, async ({ store, params }) => {
    await store.removeMember(params[0], params[1]);
    return json({ ok: true });
  }],

  // Presence: I am still here (and editing this task), or I am leaving.
  ['POST', /^\/api\/projects\/([\w-]+)\/presence$/, async ({ store, request, params }) => {
    await store.heartbeat(params[0], 'web', (await body(request, presenceInput)).editing ?? null);
    return json({ online: await store.online(params[0]) });
  }],
  ['DELETE', /^\/api\/projects\/([\w-]+)\/presence$/, async ({ store, params }) => {
    await store.leave(params[0]);
    return json({ ok: true });
  }],
];

export async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== 'GET') {
    // Against CSRF: the browser sends Origin on these requests and does not let another site send JSON without permission (CORS).
    if (request.headers.get('Origin') !== url.origin) return error('Origin not allowed', 403);
    if (!request.headers.get('Content-Type')?.startsWith('application/json')) return error('JSON only', 415);
  }
  const login = await currentLogin(request, env);
  if (!login) return error('Sign in first', 401);

  for (const [method, pattern, handler] of routes) {
    const m = url.pathname.match(pattern);
    if (!m || method !== request.method) continue;
    try {
      return await handler({ store: new Store(env.DB, viewerFor(login, env, 'web')), request, params: m.slice(1), login, env, url });
    } catch (e) {
      if (e instanceof NotFound) return error(e.message, 404);
      if (e instanceof Forbidden) return error(e.message, 403);
      if (e instanceof z.ZodError) return error(e.issues.map((i) => i.message).join('; '), 400);
      if (e instanceof SyntaxError) return error('Invalid JSON', 400);
      throw e;
    }
  }
  return error('Not found', 404);
}
