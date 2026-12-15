# Contributing to TODO-AI

Thanks for your interest! Bug reports, ideas and pull requests are all welcome.

## Getting started

```bash
npm install
cp .dev.vars.example .dev.vars   # set OWNER_LOGIN and uncomment DEV_LOGIN
npm run dev                      # http://localhost:8787
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#run-locally) for more, and [CLAUDE.md](CLAUDE.md) for the project's conventions (it is written for coding agents, but it is the shortest tour of the rules for humans too).

## Before opening a pull request

```bash
npm run typecheck && npm test && npm run build:web
npm run test:e2e   # with `npm run dev` running
```

CI runs the first three on every pull request.

## Conventions

- **Language:** everything is in English: UI, code, comments, commit messages and docs.
- **No framework in the web app:** build the DOM with the `el()` helper. The Content Security Policy forbids inline scripts and styles, and `innerHTML` is not used.
- **Database changes** go in a new file under `migrations/`, also listed in `MIGRATIONS` in `src/worker/migrate.ts`. Never edit a migration that has already shipped.
- **Every write bumps `meta.version`** in the same batch, so open tabs reload. Use the existing `Store` methods as a model.
- **Access control lives in `Store`.** New endpoints and MCP tools must go through it with the caller's `Viewer`, never query D1 directly.
- **Free tier only:** no paid Cloudflare products or external services.
- Keep pull requests focused, and describe what changed and how you tested it.

## Reporting a security issue

Please don't open a public issue. See [SECURITY.md](SECURITY.md).
