// API de la web (sesión con cookie). Solo JSON y del mismo origen: así ninguna otra web puede escribir.

import { z } from 'zod';
import { archiveDoneInput, commentInput, memberInput, modelsInput, presenceInput, roleInput, projectInput, projectPatch, newSectionInput, sectionInput, taskInput, taskMove, taskPatch } from '../shared/schemas';
import { currentLogin, viewerFor } from './auth';
import type { Env } from './env';
import { Forbidden, NotFound, Store } from './store';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const error = (message: string, status: number) => json({ error: message }, status);

async function body<T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T>> {
  return schema.parse(await request.json());
}

type Handler = (args: { store: Store; request: Request; params: string[]; login: string; env: Env; url: URL }) => Promise<Response>;

const routes: [string, RegExp, Handler][] = [
  // Quién soy y los modelos por complejidad (los ve todo el mundo; solo el dueño los cambia).
  ['GET', /^\/api\/me$/, async ({ login, store, env }) => json({ login, owner: store.viewer!.owner, ownerLogin: env.ALLOWED_LOGIN, models: await store.models() })],
  ['PUT', /^\/api\/settings\/models$/, async ({ store, request }) => {
    await store.setModels(await body(request, modelsInput));
    return json(await store.models());
  }],
  // Con ?project=<id>, también quién está ahora en ese proyecto (la web lo consulta cada pocos segundos).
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

  // Las tareas que crea el dueño: p y c son suyos; rp / rc solo los pone el agente.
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

  ['POST', /^\/api\/tasks\/(\d+)\/comments$/, async ({ store, request, params }) => {
    const { text } = await body(request, commentInput);
    return json({ id: await store.addComment(Number(params[0]), 'user', text) }, 201);
  }],
  ['DELETE', /^\/api\/comments\/(\d+)$/, async ({ store, params }) => {
    await store.deleteComment(Number(params[0]));
    return json({ ok: true });
  }],

  // Compartir: solo el dueño añade o quita colaboradores.
  ['GET', /^\/api\/projects\/([\w-]+)\/members$/, async ({ store, params }) => json(await store.members(params[0]))],
  ['POST', /^\/api\/projects\/([\w-]+)\/members$/, async ({ store, request, params, env }) => {
    const { login, role } = await body(request, memberInput);
    await store.addMember(params[0], login, role, env.ALLOWED_LOGIN);
    return json({ ok: true }, 201);
  }],
  ['PATCH', /^\/api\/projects\/([\w-]+)\/members\/([\w-]+)$/, async ({ store, request, params, env }) => {
    await store.setRole(params[0], params[1], (await body(request, roleInput)).role, env.ALLOWED_LOGIN);
    return json({ ok: true });
  }],
  // Archivar de una vez lo que está en Listo.
  ['POST', /^\/api\/projects\/([\w-]+)\/archive-done$/, async ({ store, request, params }) => {
    return json({ archived: await store.archiveDone(params[0], (await body(request, archiveDoneInput)).sectionId) });
  }],
  ['DELETE', /^\/api\/projects\/([\w-]+)\/members\/([\w-]+)$/, async ({ store, params }) => {
    await store.removeMember(params[0], params[1]);
    return json({ ok: true });
  }],

  // Presencia: sigo aquí (y edito tal tarea), o me voy.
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
    // Contra CSRF: el navegador manda Origin en estas peticiones y no deja a otra web poner JSON sin permiso (CORS).
    if (request.headers.get('Origin') !== url.origin) return error('Origen no permitido', 403);
    if (!request.headers.get('Content-Type')?.startsWith('application/json')) return error('Solo JSON', 415);
  }
  const login = await currentLogin(request, env);
  if (!login) return error('Inicia sesión', 401);

  for (const [method, pattern, handler] of routes) {
    const m = url.pathname.match(pattern);
    if (!m || method !== request.method) continue;
    try {
      return await handler({ store: new Store(env.DB, viewerFor(login, env, 'web')), request, params: m.slice(1), login, env, url });
    } catch (e) {
      if (e instanceof NotFound) return error(e.message, 404);
      if (e instanceof Forbidden) return error(e.message, 403);
      if (e instanceof z.ZodError) return error(e.issues.map((i) => i.message).join('; '), 400);
      if (e instanceof SyntaxError) return error('JSON no válido', 400);
      throw e;
    }
  }
  return error('No encontrado', 404);
}
