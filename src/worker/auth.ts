// Web login with GitHub. The owner (ALLOWED_LOGIN) and anyone with a shared project can sign in;
// the session is an HttpOnly cookie with a random token whose hash lives in D1.

import { GITHUB_LOGIN } from '../shared/model';
import { escape, ownerLogin, page, type Env } from './env';
import { githubKeys } from './setup';
import { Store, type Viewer } from './store';

const SESSION_COOKIE = '__Host-todo_session';
const LOGIN_COOKIE = '__Host-todo_login';
const SESSION_TTL = 90 * 24 * 3600 * 1000;

const randomToken = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

async function sha256(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function cookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

const setCookie = (name: string, value: string, maxAgeSeconds: number) =>
  `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;

const isLoopback = (url: URL) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
const sameLogin = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Only paths on this same site (prevents redirects to other sites). */
export function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/';
}

/** The signed-in account with access, or null. If a collaborator loses all their projects, they can no longer sign in. */
export async function currentLogin(request: Request, env: Env): Promise<string | null> {
  const token = cookie(request, SESSION_COOKIE);
  if (!token) return null;
  const store = new Store(env.DB);
  const login = await store.sessionLogin(await sha256(token));
  return login && (await store.canEnter(login, ownerLogin(env))) ? login : null;
}

export const viewerFor = (login: string, env: Env, via: Viewer['via']): Viewer => ({ login, owner: sameLogin(login, ownerLogin(env)), via });

async function startSession(env: Env, login: string, next: string, extra: string[] = []) {
  const token = randomToken();
  await new Store(env.DB).createSession(await sha256(token), login, SESSION_TTL);
  const headers = new Headers({ Location: next });
  headers.append('Set-Cookie', setCookie(SESSION_COOKIE, token, SESSION_TTL / 1000));
  for (const c of extra) headers.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers });
}

const denied = (message: string, status = 403) =>
  page('No access', `<h1>No access</h1><p>${escape(message)}</p><div class="row"><a class="btn" href="/">Back</a></div>`, status);

export async function handleAuth(request: Request, env: Env, url: URL): Promise<Response> {
  if (url.pathname === '/auth/login' && request.method === 'GET') {
    const next = safeNext(url.searchParams.get('next'));
    if (env.DEV_LOGIN && isLoopback(url)) {
      // Local only: `?as=username` signs in as a collaborator, to test shared projects.
      const as = url.searchParams.get('as');
      const login = as && GITHUB_LOGIN.test(as) ? as : env.DEV_LOGIN;
      if (!(await new Store(env.DB).canEnter(login, ownerLogin(env)))) return denied('This GitHub account has no access to TODO-AI.');
      return startSession(env, login, next);
    }
    // A fresh copy has no GitHub sign-in yet: the setup page creates it.
    const keys = await githubKeys(env);
    if (!keys) return Response.redirect(`${url.origin}/setup`, 302);
    const state = randomToken();
    const github = new URL('https://github.com/login/oauth/authorize');
    github.searchParams.set('client_id', keys.clientId);
    github.searchParams.set('redirect_uri', `${url.origin}/auth/callback`);
    github.searchParams.set('state', state);
    github.searchParams.set('allow_signup', 'false');
    const headers = new Headers({ Location: github.toString() });
    headers.append('Set-Cookie', setCookie(LOGIN_COOKIE, `${state}.${encodeURIComponent(next)}`, 600));
    return new Response(null, { status: 302, headers });
  }

  if (url.pathname === '/auth/callback' && request.method === 'GET') {
    // `next` can contain dots (redirect_uri=https://claude.ai/…): split only on the first one.
    const saved = cookie(request, LOGIN_COOKIE) ?? '';
    const dot = saved.indexOf('.');
    const [state, next] = dot < 0 ? [saved, ''] : [saved.slice(0, dot), saved.slice(dot + 1)];
    const code = url.searchParams.get('code');
    if (!state || state !== url.searchParams.get('state') || !code) return denied('The sign-in link expired. Please try again.', 400);
    const keys = await githubKeys(env);
    if (!keys) return Response.redirect(`${url.origin}/setup`, 302);
    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: keys.clientId,
        client_secret: keys.clientSecret,
        code,
        redirect_uri: `${url.origin}/auth/callback`,
      }),
    });
    const { access_token } = (await tokenRes.json()) as { access_token?: string };
    if (!access_token) return denied('GitHub did not confirm the sign-in. Please try again.', 400);
    const userRes = await fetch('https://api.github.com/user', {
      headers: { Authorization: `Bearer ${access_token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'todo-ai' },
    });
    const user = (await userRes.json()) as { login?: string };
    if (!user.login || !(await new Store(env.DB).canEnter(user.login, ownerLogin(env)))) {
      return denied('This GitHub account has no access to TODO-AI. Ask the owner to share a project with you.');
    }
    return startSession(env, user.login, safeNext(decodeURIComponent(next ?? '')), [setCookie(LOGIN_COOKIE, '', 0)]);
  }

  if (url.pathname === '/auth/logout' && request.method === 'POST') {
    const token = cookie(request, SESSION_COOKIE);
    if (token) await new Store(env.DB).deleteSession(await sha256(token));
    return new Response(null, { status: 204, headers: { 'Set-Cookie': setCookie(SESSION_COOKIE, '', 0) } });
  }

  return new Response('Not found', { status: 404 });
}
