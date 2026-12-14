export interface Env {
  DB: D1Database;
  OAUTH_KV: KVNamespace;
  ASSETS: Fetcher;
  /** El dueño: ve y gestiona todo. Los demás solo entran a los proyectos que les comparte. */
  ALLOWED_LOGIN: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  /** Solo en local (.dev.vars): entra sin GitHub cuando la web se abre en localhost. */
  DEV_LOGIN?: string;
}

/** Lo que guarda el login del conector y recibe cada llamada a /mcp. */
export interface AuthProps {
  login: string;
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escape = (value: string) => value.replace(/[&<>"']/g, (c) => ESCAPES[c]);

/**
 * Página mínima para el login y el permiso del conector.
 * `formAction`: adónde puede ir el formulario; Chrome lo aplica también a la redirección que sigue al envío.
 */
export function page(title: string, body: string, status = 200, headers: HeadersInit = {}, formAction = "'self'") {
  const h = new Headers(headers);
  h.set('Content-Type', 'text/html; charset=utf-8');
  h.set('Cache-Control', 'no-store');
  h.set('X-Frame-Options', 'DENY');
  h.set('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action ${formAction}`);
  return new Response(
    `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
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
