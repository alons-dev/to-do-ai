# Setting up TODO-AI by hand

The easiest way is the **Deploy my own TODOAI** button in the [README](../README.md#get-your-own-todo-ai). This guide does the same thing from a terminal, for people who prefer that. Everything stays on Cloudflare's free plan.

You need Node.js 22.18 or newer, a [Cloudflare](https://dash.cloudflare.com/sign-up) account and a [GitHub](https://github.com) account.

## 1. Get the code

Fork this repository on GitHub, clone your fork and install its dependencies:

```bash
git clone https://github.com/<you>/to-do-ai.git
cd to-do-ai
npm install
```

## 2. Publish it

```bash
npx wrangler login
npm run deploy
```

`wrangler login` opens your browser to authorize Wrangler on your Cloudflare account. The first deploy creates the D1 database and the KV namespace, asks for a `workers.dev` subdomain if you don't have one yet, and prints your address, something like `https://todo-ai.<your-subdomain>.workers.dev`. The database schema is created the first time the app starts.

## 3. Say who owns it

```bash
npx wrangler secret put OWNER_LOGIN
```

Type your GitHub username. This account owns your TODO-AI: it sees and manages everything, and only the people you share projects with can sign in too.

## 4. Turn on "Sign in with GitHub"

Open your address. TODO-AI shows a **Finish setup** page: click **Create GitHub sign-in**, then **Create GitHub App** on GitHub (signed in as the owner). GitHub creates a small app on your account that only signs people in, and hands its keys back to TODO-AI.

Prefer a classic OAuth App? Create one in **GitHub › Settings › Developer settings › OAuth Apps**, with your address as the homepage and `<your address>/auth/callback` as the callback URL, and store its keys as secrets. They take priority over the setup page:

```bash
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
```

## 5. Install it on your devices

Open your address and sign in with GitHub.

- **Computer (Chrome or Edge):** the install icon at the right end of the address bar, or menu › *Install TODO-AI*. **Mac (Safari):** *File › Add to Dock*.
- **Android:** Chrome menu ⋮ › *Install app*. **iPhone / iPad:** Safari *Share* › *Add to Home Screen*.

## 6. Connect Claude

In the web app, click **Connect Claude** (top right) and follow the steps:

- **Claude (web, desktop and mobile):** *Settings › Connectors › Add custom connector*, with the URL `https://<your address>/mcp`. When connecting, it asks you to sign in to TODO-AI and approve. A connector added on the web also appears in the mobile app.
- **Claude Code:** `claude mcp add --transport http todo-ai https://<your address>/mcp`, then `/mcp` to sign in.

## Bring your old lists (optional)

If you keep to-dos in a Markdown checklist (`## Section` headings and `- [ ] task` items), import them:

```bash
npm run import-md -- path/to/TODO.md --name "My project" --repo your-user/your-repo --remote
```

Without `--remote` it imports into the local `npm run dev` database. See the format in [`src/shared/model.ts`](../src/shared/model.ts) (`parseMarkdown`).

## Deploy on every push (optional)

The simplest way is Cloudflare's own builds: in the Cloudflare dashboard, open your Worker, then **Settings › Build › Connect** and pick your fork. Copies made with the deploy button already have this.

You can use GitHub Actions instead. [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) runs typecheck, tests and build on every pull request and push, and deploys on a push to `main`. In **Settings › Secrets and variables › Actions** of your repository, add:

- Secrets `CLOUDFLARE_API_TOKEN` (Cloudflare **My Profile › API Tokens › Create Token**, template **Edit Cloudflare Workers**, plus **Account › D1 › Edit**) and `CLOUDFLARE_ACCOUNT_ID` (shown on the Workers & Pages overview).
- Variables `D1_DATABASE_ID` and `KV_NAMESPACE_ID`: the ids of your database and KV namespace (`npx wrangler d1 list` and `npx wrangler kv namespace list`). The deploy job only runs when they are set, so every deploy uses your existing data.

The Worker's secrets (`OWNER_LOGIN`, and the GitHub keys if you set them) stay in Cloudflare: deploys don't touch them.

## Free plan limits

Plenty for one person and a few friends: 100,000 Worker requests a day; 5 GB, 5 million rows read and 100,000 rows written a day in D1; and 1,000 KV writes a day (only the connector login uses KV). Presence in shared projects writes one row every 15 seconds per open tab (about 240 an hour).
