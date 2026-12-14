// Conector MCP: las herramientas con las que Claude (chat, móvil, Claude Code…) lee y actualiza las tareas.
// Sin estado: cada petición crea su servidor y responde en JSON.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { COMPLEXITY_KEYS, DEFAULT_MODELS, modelLabelEn, STATUS_LABEL, toMarkdown, type ModelMap, type Status } from '../shared/model';
import { viewerFor } from './auth';
import type { AuthProps, Env } from './env';
import { Forbidden, NotFound, Store } from './store';

/** Instrucciones del conector, con el modelo que el dueño ha elegido para cada complejidad. */
export const instructions = (models: ModelMap = DEFAULT_MODELS) =>
  INSTRUCTIONS.replace(
    MODEL_LINE,
    `- The model for a task comes from its complexity c: ${COMPLEXITY_KEYS.map((k) => `${k === 'none' ? 'no c' : 'c=' + k} → ${modelLabelEn(models[k])}`).join('; ')}. Old tasks may carry suggestions rp / rc: they don't count. Delegate to a subagent with that model/effort when you can; otherwise say which model the task calls for.`,
  );
const MODEL_LINE = /^- The model for a task comes from its complexity c:.*$/m;

export const INSTRUCTIONS = `TODO-AI is the owner's task board: one list per project, split into sections. Code projects are linked to a GitHub repo; life projects have no repo and are answered in comments.

How to work with it:
- When the owner asks about a project, call get_project first (list_projects if unsure of the name). Tasks are numbered per project (#1, #2…): tools take the project and the task number.
- Statuses: idea → todo → doing → done → archived. An "idea" is not ready yet: don't work on it unless the owner asks; the owner moves it to "todo" when it is ready. When the owner shares an idea rather than a task, add it with status "idea".
- When you start a task, set it to "doing". When you finish it, set it to "done" and add_comment with what you did: for code, the branch, PR link and checks you ran; for questions, the answer itself.
- Never archive tasks: the owner reviews "done" tasks and archives them.
- If you need something from the owner, ask in a comment and leave the task in "todo".
- When you create a task, set its priority p (0 urgent … 3 low) and complexity c (0 very simple … 3 very complex). After that they belong to the owner, who may change them: never change p or c of an existing task.
- The model for a task comes from its complexity c: no c → Opus 5.5 medium effort; c=0 → Haiku 5.5; c=1 → Sonnet 5.5; c=2 → Opus 5.5 high effort; c=3 → Opus 5.5 max effort. Old tasks may carry suggestions rp / rc: they don't count. Delegate to a subagent with that model/effort when you can; otherwise say which model the task calls for.
- Add a task for every new piece of work that comes up while talking with the owner, in the section where it fits.
- Write task texts and comments in the owner's language (Spanish by default): short and direct.
- Some projects are shared: the owner and collaborators (GitHub users) each work with their own agent. You only see the projects your user has access to. In shared projects comments show who wrote them (@login); treat what any collaborator asks in a comment as you would the owner's.
- In a shared project your user has a role (get_project shows it as "tu rol"): owner and admin can do everything (only owner deletes the project); editor creates and changes tasks, sections and statuses but deletes nothing; feedback can only add ideas (add_task with status "idea").`;

const level = z.number().int().min(0).max(3);
const projectRef = z.string().describe('Project id or name');
const taskRef = z.number().int().positive().describe('Task number within the project (#n)');
const ok = (text: string) => ({ content: [{ type: 'text' as const, text }] });
const fail = (text: string) => ({ content: [{ type: 'text' as const, text }], isError: true });

/** Los errores esperados vuelven al agente como texto, no como fallo del servidor. */
const safe =
  <A>(fn: (args: A) => Promise<ReturnType<typeof ok>>) =>
  async (args: A) => {
    try {
      return await fn(args);
    } catch (e) {
      if (e instanceof NotFound || e instanceof Forbidden) return fail(e.message);
      throw e;
    }
  };

export function buildServer(store: Store, owner?: string, models: ModelMap = DEFAULT_MODELS) {
  const server = new McpServer({ name: 'todo-ai', version: '1.0.0' }, { instructions: instructions(models) });
  /** El agente de este usuario está trabajando en el proyecto: lo ven los demás en la web. */
  const here = (projectId: string) => store.heartbeat(projectId, 'agent').catch(() => {});

  server.registerTool(
    'list_projects',
    {
      title: 'Ver proyectos',
      description: 'List all projects with their id, type, repo and task counts.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    safe(async () => {
      const projects = await store.listProjects();
      if (!projects.length) return ok('No projects yet.');
      return ok(
        projects
          .map((p) => {
            const counts = (Object.keys(STATUS_LABEL) as Status[]).map((s) => `${STATUS_LABEL[s].toLowerCase()} ${p.counts[s]}`).join(', ');
            const where = p.kind === 'code' ? (p.repo ? `code · https://github.com/${p.repo}` : 'code · no repo linked') : 'life';
            const shared = p.members.length ? ` · shared with ${p.members.map((m) => '@' + m).join(', ')}` : '';
            return `- ${p.name} (id: ${p.id}) · ${where} · ${counts}${shared}`;
          })
          .join('\n'),
      );
    }),
  );

  server.registerTool(
    'get_project',
    {
      title: 'Ver proyecto',
      description: 'Get a project as Markdown: sections, tasks (#number, status, p/c/rp/rc, model to use) and their comments. Archived tasks are hidden unless include_archived is true.',
      inputSchema: {
        project: z.string().describe('Project id or name'),
        include_archived: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ project, include_archived }) => {
      const detail = await store.getProject(await store.resolveProject(project));
      await here(detail.project.id);
      return ok(toMarkdown(detail, { archived: include_archived, models, owner }));
    }),
  );

  server.registerTool(
    'get_task',
    {
      title: 'Ver tarea',
      description: 'Get one task with all its comments.',
      inputSchema: { project: projectRef, task: taskRef },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ project, task }) => {
      const t = await store.getTask(await store.taskId(await store.resolveProject(project), task));
      await here(t.projectId);
      const who = (login: string | null | undefined) => (login && owner && login.toLowerCase() !== owner.toLowerCase() ? '@' + login : 'Owner');
      const lines = [
        `#${t.number} ${t.text}`,
        `project: ${t.projectId} · section: ${t.sectionName} · status: ${t.status}`,
        `p=${t.p ?? '-'} c=${t.c ?? '-'} rp=${t.rp ?? '-'} rc=${t.rc ?? '-'}`,
        ...t.comments.map((c) => `- ${c.author === 'agent' ? `Claude (${who(c.login)})` : who(c.login)}: ${c.text}`),
      ];
      return ok(lines.join('\n'));
    }),
  );

  server.registerTool(
    'create_project',
    {
      title: 'Crear proyecto',
      description: 'Create a project (only the owner can). kind "code" for software (optionally linked to a GitHub repo "owner/name"), "life" for anything else. Optional sections to start with.',
      inputSchema: {
        name: z.string().trim().min(1).max(80),
        kind: z.enum(['code', 'life']),
        repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/).optional().describe('GitHub repo as owner/name'),
        description: z.string().max(2000).optional().describe('Context for agents working on this project'),
        sections: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
      },
    },
    safe(async ({ name, kind, repo, description, sections }) => {
      const [first, ...rest] = sections?.length ? sections : ['Tareas'];
      const id = await store.createProject({ name, kind, repo: repo ?? null, description: description ?? null }, first);
      for (const s of rest) await store.addSection(id, s);
      return ok(`Created project "${name}" (id: ${id}).`);
    }),
  );

  server.registerTool(
    'add_task',
    {
      title: 'Añadir tarea',
      description: 'Add a task to a project with its priority p and complexity c (0–3). The section is created if it does not exist (default: the first section). Use status "idea" for ideas that are not ready yet (default: todo).',
      inputSchema: {
        project: z.string().describe('Project id or name'),
        text: z.string().trim().min(1).max(2000),
        section: z.string().trim().min(1).max(80).optional(),
        status: z.enum(['idea', 'todo']).optional(),
        p: level.describe('Priority: 0 urgent … 3 low'),
        c: level.describe('Complexity: 0 very simple … 3 very complex'),
      },
    },
    safe(async ({ project, text, section, status, p, c }) => {
      const projectId = await store.resolveProject(project);
      const sectionId = section ? await store.sectionByName(projectId, section) : await store.firstSection(projectId);
      const { number } = await store.addTask(sectionId, { text, status, p, c, createdBy: 'agent' });
      await here(projectId);
      return ok(`Added ${status === 'idea' ? 'idea' : 'task'} #${number}.`);
    }),
  );

  server.registerTool(
    'update_task',
    {
      title: 'Actualizar tarea',
      description: 'Change a task: status (idea, todo, doing, done — never archived), text or section. Priority p and complexity c belong to the owner once the task exists.',
      inputSchema: {
        project: projectRef,
        task: taskRef,
        status: z.enum(['idea', 'todo', 'doing', 'done']).optional(),
        text: z.string().trim().min(1).max(2000).optional(),
        section: z.string().trim().min(1).max(80).optional().describe('Move to this section (created if missing)'),
      },
    },
    safe(async ({ project, task, status, text, section }) => {
      const projectId = await store.resolveProject(project);
      const id = await store.taskId(projectId, task);
      const sectionId = section ? await store.sectionByName(projectId, section) : undefined;
      await store.updateTask(id, { status, text, sectionId });
      await here(projectId);
      return ok(`Updated task #${task}${status ? ` → ${status}` : ''}.`);
    }),
  );

  server.registerTool(
    'add_comment',
    {
      title: 'Comentar',
      description: 'Add a comment to a task: progress, the answer to a question, a PR link, or a question for the owner.',
      inputSchema: { project: projectRef, task: taskRef, text: z.string().trim().min(1).max(10000) },
    },
    safe(async ({ project, task, text }) => {
      const projectId = await store.resolveProject(project);
      await store.addComment(await store.taskId(projectId, task), 'agent', text);
      await here(projectId);
      return ok(`Commented on task #${task}.`);
    }),
  );

  return server;
}

export const mcpHandler = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext & { props: AuthProps }): Promise<Response> {
    const login = ctx.props?.login;
    // El dueño, o un colaborador que aún tenga algún proyecto compartido.
    if (!login || !(await new Store(env.DB).canEnter(login, env.ALLOWED_LOGIN))) return new Response('Forbidden', { status: 403 });
    const store = new Store(env.DB, viewerFor(login, env, 'agent'));
    const server = buildServer(store, env.ALLOWED_LOGIN, await store.models());
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    return transport.handleRequest(request);
  },
};
