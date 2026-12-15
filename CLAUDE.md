# TODO-AI — guide for agents

Everything is in English: UI, code, identifiers, comments, routes and docs.

## Layout

- `src/worker/`: a single Cloudflare Worker.
  - `index.ts`: routing and the OAuth provider.
  - `api.ts`: the web API, cookie session, JSON only and same-origin.
  - `auth.ts`: GitHub login.
  - `authorize.ts`: consent screen for connecting the MCP connector.
  - `mcp.ts`: the connector's tools and instructions.
  - `store.ts`: D1 access.
- `src/shared/`: shared with the web.
  - `model.ts`: types, constants, Markdown.
  - `schemas.ts`: Zod, server only.
- `web/`: the web app. TypeScript without a framework, built with Vite into `dist/`.
- `migrations/`: the D1 schema. Change it only with new migrations.

## Rules

- **Zero cost:** free plans only (Cloudflare Workers, D1 and KV; GitHub).
- **One owner and their collaborators:** `ALLOWED_LOGIN` is the owner and sees everything. They can share a project with other GitHub accounts (`project_members`). Those accounts only reach, on the web and through the connector, what is shared with them, with a role per project (`can()` in `model.ts`): owner (everything, including deleting the project), admin (everything but deleting it; shares up to admin), editor (creates and changes, doesn't delete or share) and feedback (only views and proposes ideas). Only the owner creates projects and changes settings. All access goes through `Store` with its `Viewer` (`check`/`need`). What they can't see answers "not found" (404); what their role doesn't allow, 403.
- **URLs:** the web lives at `/` and `/<project-id>` (no `#`). A project can't be named like an app route (`RESERVED_IDS`).
- **Models:** the model and effort for each complexity live in `settings` (`Store.models()`); the connector puts them in its instructions and in `get_project`.
- **Presence:** the `presence` table doesn't bump `meta.version`. The web only shows it in shared projects.
- **Priority and complexity:** the agent sets `p` and `c` when creating a task (`add_task`); after that only the owner changes them from the web. The connector never archives.
- **Change counter:** every write bumps `meta.version` in the same batch (`Store`), so the web reloads.
- **No `innerHTML` in the web:** the DOM is built with `el()`. The CSP (`web/public/_headers`) allows no inline scripts or styles.
- **Secrets:** never committed. Locally they go in `.dev.vars`; on Cloudflare, with `wrangler secret put`.

## Before calling a task done

```bash
npm run typecheck && npm test && npm run build:web
npm run test:e2e   # with `npm run dev` running
```
