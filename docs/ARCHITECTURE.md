# How TODO-AI works

Everything runs in **one Cloudflare Worker** on the free plan: the web app, its JSON API, the GitHub login and the MCP server with its OAuth provider.

```mermaid
flowchart LR
  subgraph Clients
    W["Web app / PWA<br/>(desktop and mobile)"]
    C["Claude<br/>(web, desktop, mobile, Claude Code)"]
  end
  subgraph Worker["Cloudflare Worker"]
    A["/api/*<br/>JSON API, cookie session"]
    M["/mcp<br/>MCP server"]
    O["OAuth 2.1 provider<br/>/authorize · /oauth/*"]
    G["/auth/*<br/>GitHub login"]
    S["Store<br/>access control by role"]
  end
  W -- "session cookie" --> A
  C -- "Bearer token" --> M
  C -. "sign in and consent" .-> O
  O -. "who are you?" .-> G
  A --> S
  M --> S
  S --> D1[("D1<br/>projects, tasks, comments")]
  O --> KV[("KV<br/>OAuth tokens")]
```

- **Every read and write goes through `Store`**, which knows who is asking (`Viewer`) and checks their role on the project. What you can't see answers *404*; what your role doesn't allow answers *403*. The web and the connector share the same rules.
- **Live updates without WebSockets:** every write bumps a version counter in the same D1 batch. The web polls it every few seconds and reloads when it changes, so you see the agent's work almost as it happens.
- **Security:** session tokens are random and stored hashed; the API is JSON-only and checks `Origin` against CSRF; the Content Security Policy forbids inline scripts and styles (the UI is built with DOM calls, no `innerHTML`); the connector uses OAuth 2.1 with PKCE, dynamic client registration and client metadata documents.
- **Self-setup:** the Worker applies pending D1 migrations when it starts ([`migrate.ts`](../src/worker/migrate.ts), same `d1_migrations` table as Wrangler), and the first-run page ([`setup.ts`](../src/worker/setup.ts)) creates the GitHub sign-in through GitHub's app manifest flow. Only the account in `OWNER_LOGIN` can complete it. That is what makes the one-click deploy button work.
- **Zero cost:** Workers, D1 and KV free tiers are plenty for one person and a few friends. See [the limits](DEPLOY.md#free-plan-limits).

## MCP tools

| Tool | What it does |
| --- | --- |
| `list_projects` | Lists your projects with their repo and task counts per status. |
| `get_project` | Reads a project as Markdown: categories, tasks, priorities, the model to use and every comment. |
| `get_task` | Reads one task with its full comment thread. |
| `add_task` | Creates a task (or an idea) with its priority and complexity, in an existing or new category. |
| `update_task` | Changes a task's status, text or category. |
| `add_comment` | Reports progress, answers a question, links a PR or asks you something. |
| `create_project` | Creates a project, optionally linked to a GitHub repo (owner only). |

The connector also ships its own instructions ([`src/worker/mcp.ts`](../src/worker/mcp.ts)), so every Claude client follows the same rules.

### Over stdio

The same tools also run outside Cloudflare, over stdio and on a local SQLite file, with no login. This is handy for [MCP Inspector](https://github.com/modelcontextprotocol/inspector) and for directories that check servers automatically, such as Glama:

```bash
npm run build:stdio
TODO_AI_DB=todo.db node dist-stdio/todo-ai-mcp.mjs   # without TODO_AI_DB, in memory
```

## Tech stack

| | |
| --- | --- |
| Runtime | Cloudflare Workers, D1 (SQLite), KV |
| Language | TypeScript (strict) everywhere |
| Web | No framework: typed DOM helpers, built with Vite |
| MCP | `@modelcontextprotocol/sdk` (streamable HTTP, stateless) |
| Auth | GitHub OAuth for people, `@cloudflare/workers-oauth-provider` for agents |
| Validation | Zod on the server |
| Tests | Vitest (unit) and an end-to-end script that drives the API and a full MCP OAuth login |
| CI/CD | GitHub Actions: typecheck, tests and build on every PR; migrations and deploy on `main` |

## Project layout

```
src/
  worker/
    index.ts      routing and the OAuth provider
    migrate.ts    applies pending migrations at startup
    setup.ts      first-run setup: creates the GitHub sign-in
    api.ts        web API (cookie session, JSON only, same origin)
    auth.ts       GitHub login and sessions
    authorize.ts  consent screen for connecting Claude
    mcp.ts        MCP tools and the agent's instructions
    store.ts      D1 access and permission checks
  shared/
    model.ts      types, roles, statuses, Markdown import/export
    schemas.ts    Zod schemas (server only)
web/              the web app (TypeScript + CSS, built to dist/)
migrations/       D1 schema, one migration per change
scripts/          e2e test and Markdown importer
test/             unit tests
```

## Run locally

Requirements: Node.js 22.18 or newer (CI uses 24).

```bash
npm install
cp .dev.vars.example .dev.vars   # then set OWNER_LOGIN and uncomment DEV_LOGIN
npm run dev                      # http://localhost:8787
```

With `DEV_LOGIN` set, `localhost` signs you in straight away, without GitHub. Open `/auth/login?as=<github-user>` to act as a collaborator and test shared projects.

```bash
npm run typecheck && npm test && npm run build:web
npm run test:e2e   # with `npm run dev` running: API, protections and the MCP connector with its OAuth login
```

To connect a local Claude Code to your dev server: `claude mcp add --transport http todo-ai-dev http://localhost:8787/mcp`.
