export interface Env {
  DB: D1Database;
  OAUTH_KV: KVNamespace;
  ASSETS: Fetcher;
  /** The owner's GitHub username: sees and manages everything. Others only access the projects shared with them. */
  OWNER_LOGIN?: string;
  /** Older name of OWNER_LOGIN, still read. */
  ALLOWED_LOGIN?: string;
  /** GitHub sign-in keys set as secrets. Without them, the keys saved by the setup page (/setup) are used. */
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  /** Local only (.dev.vars): signs in without GitHub when the web is opened on localhost. */
  DEV_LOGIN?: string;
}

/** The owner's GitHub username, or '' when it is not configured yet. */
export const ownerLogin = (env: Env) => (env.OWNER_LOGIN || env.ALLOWED_LOGIN || '').trim();

/** What the connector login stores and each call to /mcp receives. */
export interface AuthProps {
  login: string;
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escape = (value: string) => value.replace(/[&<>"']/g, (c) => ESCAPES[c]);

/**
 * Minimal page for the login and the connector consent.
 * `formAction`: where the form may go; Chrome also applies it to the redirect that follows submission.
 */
export function page(title: string, body: string, status = 200, headers: HeadersInit = {}, formAction = "'self'") {
  const h = new Headers(headers);
  h.set('Content-Type', 'text/html; charset=utf-8');
  h.set('Cache-Control', 'no-store');
  h.set('X-Frame-Options', 'DENY');
  h.set('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action ${formAction}`);
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} · TODO-AI</title>
<style>
  :root { color-scheme: light dark; --bg: #f6f5f2; --card: #fff; --text: #1f2328; --muted: #6b7079; --line: #e6e3dd; --accent: #2f6fd6; }
  @media (prefers-color-scheme: dark) { :root { --bg: #141619; --card: #1c1f23; --text: #e7e9ec; --muted: #8d939c; --line: #2b2f35; --accent: #6aa3ff; } }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--text); font: 15px/1.5 system-ui, sans-serif; padding: 16px; box-sizing: border-box; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 24px; max-width: 400px; width: 100%; }
  h1 { font-size: 18px; margin: 0 0 8px; } p { color: var(--muted); margin: 8px 0; }
  .warn { color: #d9821f; } .row { display: flex; gap: 8px; margin-top: 16px; }
  button, a.btn { flex: 1; font: inherit; padding: 10px; border-radius: 10px; border: 1px solid var(--line); background: var(--card); color: var(--text); cursor: pointer; text-align: center; text-decoration: none; }
  button.primary, a.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
</style></head><body><div class="card">${body}</div></body></html>`,
    { status, headers: h },
  );
}
