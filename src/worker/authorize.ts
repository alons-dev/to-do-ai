// Consent to connect an MCP client (Claude, Claude Code…): requires the web session and confirmation.

import { AuthorizationError, CimdFetchError, type ConsentDescription, type OAuthHelpers } from '@cloudflare/workers-oauth-provider';
import { currentLogin } from './auth';
import { escape, page, type AuthProps, type Env } from './env';

export const SCOPE = 'tasks';

function consentPage(d: ConsentDescription, handle: string, headers: Headers) {
  const origin = d.clientDomain
    ? `Publicado por <strong>${escape(d.clientDomain)}</strong>.`
    : 'La app se registró sola: su nombre no está verificado.';
  const local = d.redirectIsLoopback
    ? '<p class="warn">El acceso irá a una app de este ordenador. Sigue solo si acabas de conectarla tú.</p>'
    : '';
  return page(
    'Conectar',
    `<h1>¿Conectar ${escape(d.clientName)} con TODO-AI?</h1>
<p>Podrá ver tus proyectos, crear tareas, comentar y cambiar estados.</p>
<p>${origin} El acceso irá a <strong>${escape(d.redirectHost)}</strong>.</p>${local}
<form method="post"><input type="hidden" name="handle" value="${escape(handle)}">
<div class="row"><button name="decision" value="deny">Cancelar</button><button class="primary" name="decision" value="approve">Conectar</button></div></form>`,
    200,
    headers,
    `'self' ${redirectSource(d.redirectUri)}`,
  );
}

/** After «Conectar» the browser returns to the app (claude.ai, or localhost for Claude Code): the CSP must allow it. */
export function redirectSource(redirectUri: string) {
  const u = new URL(redirectUri);
  return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : u.protocol;
}

export async function handleAuthorize(request: Request, env: Env, url: URL, oauth: OAuthHelpers): Promise<Response> {
  try {
    if (request.method === 'GET') {
      const authRequest = await oauth.parseAuthRequest(request);
      const login = await currentLogin(request, env);
      if (!login) return Response.redirect(`${url.origin}/auth/login?next=${encodeURIComponent(url.pathname + url.search)}`, 302);
      const details = await oauth.describeConsent(authRequest);
      const consent = await oauth.beginConsent(authRequest);
      return consentPage(details, consent.handle, consent.headers);
    }

    if (request.method === 'POST') {
      const login = await currentLogin(request, env);
      if (!login) return page('Sin sesión', '<h1>Sin sesión</h1><p>Entra en TODO-AI y vuelve a conectar desde la app.</p>', 401);
      const form = await request.formData();
      const handle = String(form.get('handle') ?? '');
      if (form.get('decision') !== 'approve') {
        const denied = await oauth.denyConsent(request, handle);
        return new Response(null, { status: 302, headers: denied.headers });
      }
      const approved = await oauth.approveConsent(request, handle, { scope: [SCOPE] });
      const props: AuthProps = { login };
      const { redirectTo } = await oauth.completeAuthorization({
        request: approved.request,
        userId: login,
        metadata: {},
        scope: [SCOPE],
        props,
      });
      approved.headers.set('Location', redirectTo);
      return new Response(null, { status: 302, headers: approved.headers });
    }
  } catch (e) {
    if (e instanceof AuthorizationError && e.redirectTo) return Response.redirect(e.redirectTo, 302);
    if (e instanceof AuthorizationError || e instanceof CimdFetchError) {
      const message = e instanceof AuthorizationError ? e.description : 'No se pudo verificar la app.';
      return page('Error', `<h1>No se pudo conectar</h1><p>${escape(message ?? 'Petición no válida.')}</p>`, 400);
    }
    throw e;
  }
  return new Response('Method not allowed', { status: 405 });
}
