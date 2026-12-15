# Deploying TODO-AI (Cloudflare, free plan)

You only do this once. After that, every push to `main` deploys the new version (see [Automatic deploys](#automatic-deploys-github-actions)), and `npm run deploy` still works by hand.

## 1. Make it yours

If you forked the repo, edit [`wrangler.jsonc`](../wrangler.jsonc):

- `vars.ALLOWED_LOGIN`: your GitHub username. This account is the owner: it sees and manages everything.
- Remove `d1_databases[0].database_id` and `kv_namespaces[0].id`. They point to the original author's resources; without them, Wrangler creates yours on the first deploy.

## 2. Sign in to Cloudflare from the terminal

```bash
npx wrangler login
```

A browser window opens so you can authorize Wrangler on your Cloudflare account.

## 3. First deploy

```bash
npm run deploy
```

The first time, Wrangler creates the `todo-ai` D1 database and the connector's KV namespace, and asks for a `workers.dev` subdomain if you don't have one yet. It ends by printing the URL, something like `https://todo-ai.<your-subdomain>.workers.dev`. Then it applies the migrations.

## 4. GitHub login

1. On GitHub: **Settings › Developer settings › OAuth Apps › New OAuth App**.
   - Application name: `TODO-AI`
   - Homepage URL: `https://todo-ai.<your-subdomain>.workers.dev`
   - Authorization callback URL: `https://todo-ai.<your-subdomain>.workers.dev/auth/callback`
2. Copy the *Client ID* and generate a *Client secret*.
3. Store them as Worker secrets (they never go in the repo):

```bash
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
```

The accounts you share projects with sign in through the same OAuth App: there is nothing else to configure.

## 5. Install it on your phone

Open the URL on your phone, sign in with GitHub and choose **Add to Home Screen** (Android: menu ⋮ › Install app).

## 6. Connect Claude

In the web app, click **Connect Claude** (top right) and follow the steps:

- **Claude (web, desktop and mobile):** *Settings › Connectors › Add custom connector*, with the URL `https://todo-ai.<your-subdomain>.workers.dev/mcp`. When connecting, it asks you to sign in to TODO-AI and approve. A connector added on the web also appears in the mobile app.
- **Claude Code:** `claude mcp add --transport http todo-ai https://todo-ai.<your-subdomain>.workers.dev/mcp`, then `/mcp` to sign in.

## 7. Bring your old lists (optional)

If you keep to-dos in a Markdown checklist (`## Section` headings and `- [ ] task` items), import them:

```bash
npm run import-md -- path/to/TODO.md --name "My project" --repo your-user/your-repo --remote
```

Without `--remote` it imports into the local `npm run dev` database. See the format in [`src/shared/model.ts`](../src/shared/model.ts) (`parseMarkdown`).

## Automatic deploys (GitHub Actions)

[`.github/workflows/ci.yml`](../.github/workflows/ci.yml) runs typecheck, tests and build on every pull request and push. On a push to `main`, if everything passes, it applies the D1 migrations and deploys the Worker. It needs two repository secrets (**Settings › Secrets and variables › Actions**):

- `CLOUDFLARE_API_TOKEN`: in Cloudflare, **My Profile › API Tokens › Create Token**, template **Edit Cloudflare Workers**, adding the **Account › D1 › Edit** permission.
- `CLOUDFLARE_ACCOUNT_ID`: the *Account ID* shown on the Workers & Pages overview.

The Worker secrets (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`) stay in Cloudflare: the deploy doesn't touch them.

## Free plan limits

Plenty for one person and a few friends: 100,000 Worker requests a day; 5 GB, 5 million rows read and 100,000 rows written a day in D1; and 1,000 KV writes a day (only the connector login uses KV). Presence in shared projects writes one row every 15 seconds per open tab (about 240 an hour).
