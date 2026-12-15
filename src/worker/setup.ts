// First-run setup: creates the GitHub sign-in for this copy of TODO-AI with one click.
// It uses GitHub's app manifest flow: GitHub creates a GitHub App on the owner's account and hands its keys
// back to us, so nobody has to copy keys by hand. Only the owner (OWNER_LOGIN) can complete it.

import { escape, ownerLogin, page, type Env } from './env';

/** Keys for "Sign in with GitHub". */
export interface GitHubKeys {
  clientId: string;
  clientSecret: string;
}

const SETTING = 'github_app';
const STATE_COOKIE = '__Host-todo_setup';

/** Secrets win (older setups); otherwise, the keys saved by the setup page. */
export async function githubKeys(env: Env): Promise<GitHubKeys | null> {
  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) return { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET };
  const raw = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(SETTING).first<string>('value');
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw) as Partial<GitHubKeys>;
    return saved.clientId && saved.clientSecret ? { clientId: saved.clientId, clientSecret: saved.clientSecret } : null;
  } catch {
    return null;
  }
}

const cookie = (request: Request, name: string) =>
  (request.headers.get('Cookie') ?? '')
    .split(';')
    .map((p) => p.trim().split('='))
    .find(([k]) => k === name)?.[1] ?? null;

const randomState = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

const problem = (title: string, html: string, status = 400) =>
  page(title, `<h1>${escape(title)}</h1>${html}<div class="row"><a class="btn" href="/setup">Try again</a></div>`, status);

/** Shown while OWNER_LOGIN is missing: the one thing the app cannot guess. */
const needOwner = () =>
  page(
    'Almost there',
    `<h1>Almost there</h1>
<p>Tell TODO-AI who owns it: add a secret called <strong>OWNER_LOGIN</strong> with your GitHub username.</p>
<p>In the Cloudflare dashboard, open <strong>Workers &amp; Pages</strong>, pick this app, then <strong>Settings › Variables and Secrets › Add</strong>. Save, wait a few seconds and reload this page.</p>`,
    503,
  );

export async function handleSetup(request: Request, env: Env, url: URL): Promise<Response> {
  const owner = ownerLogin(env);
  if (!owner) return needOwner();
  if (await githubKeys(env)) return Response.redirect(`${url.origin}/`, 302);

  if (url.pathname === '/setup' && request.method === 'GET') {
    const state = randomState();
    // The GitHub App only signs people in: no permissions, no webhooks. Public, so collaborators can sign in too.
    const manifest = {
      name: `TODO-AI ${owner}`.slice(0, 34),
      description: 'Sign-in for my TODO-AI board.',
      url: url.origin,
      redirect_url: `${url.origin}/setup/callback`,
      callback_urls: [`${url.origin}/auth/callback`],
      public: true,
      default_permissions: {},
      hook_attributes: { url: url.origin, active: false },
      request_oauth_on_install: false,
    };
    const headers = new Headers({ 'Set-Cookie': `${STATE_COOKIE}=${state}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=3600` });
    return page(
      'Finish setup',
      `<h1>Finish setting up TODO-AI</h1>
<p>One last step: connect “Sign in with GitHub”. GitHub will ask you to create a small app for your TODO-AI. It only signs people in: it cannot read your code or anything else.</p>
<p>Sign in to GitHub as <strong>${escape(owner)}</strong>, then click <strong>Create GitHub App</strong> on the next page.</p>
<form method="post" action="https://github.com/settings/apps/new?state=${state}">
<input type="hidden" name="manifest" value="${escape(JSON.stringify(manifest))}">
<div class="row"><button class="primary">Create GitHub sign-in</button></div></form>`,
      200,
      headers,
      "'self' https://github.com",
    );
  }

  if (url.pathname === '/setup/callback' && request.method === 'GET') {
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    if (!code || !state || state !== cookie(request, STATE_COOKIE)) return problem('The setup link expired', '<p>Start again from this page.</p>');
    const res = await fetch(`https://api.github.com/app-manifests/${encodeURIComponent(code)}/conversions`, {
      method: 'POST',
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'todo-ai' },
    });
    if (!res.ok) return problem('GitHub did not finish the setup', `<p>GitHub answered ${res.status}. Please try again.</p>`, 502);
    const app = (await res.json()) as { client_id?: string; client_secret?: string; html_url?: string; owner?: { login?: string } };
    if (!app.client_id || !app.client_secret) return problem('GitHub did not finish the setup', '<p>The answer had no keys. Please try again.</p>', 502);
    // Only the owner can set up their own copy: someone else's app would let them take it over.
    if (app.owner?.login?.toLowerCase() !== owner.toLowerCase()) {
      return problem(
        'Wrong GitHub account',
        `<p>This TODO-AI belongs to <strong>${escape(owner)}</strong>, but the app was created by <strong>${escape(app.owner?.login ?? 'someone else')}</strong>. Sign in to GitHub as ${escape(owner)} and try again.</p>${
          app.html_url ? `<p>You can delete the app that was just created in <a href="${escape(app.html_url)}/advanced">its GitHub settings</a>.</p>` : ''
        }`,
        403,
      );
    }
    // The first setup wins; a second one at the same time changes nothing.
    await env.DB.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO NOTHING')
      .bind(SETTING, JSON.stringify({ clientId: app.client_id, clientSecret: app.client_secret, htmlUrl: app.html_url ?? null }), Date.now())
      .run();
    const headers = new Headers({ Location: '/auth/login' });
    headers.append('Set-Cookie', `${STATE_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
    return new Response(null, { status: 302, headers });
  }

  return new Response('Not found', { status: 404 });
}
