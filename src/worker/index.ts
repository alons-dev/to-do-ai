// Un solo Worker: la web (archivos estáticos), su API, el login con GitHub y el conector MCP con OAuth.

import { getOAuthApi, OAuthProvider, type OAuthProviderOptions } from '@cloudflare/workers-oauth-provider';
import { handleApi } from './api';
import { handleAuth } from './auth';
import { handleAuthorize, SCOPE } from './authorize';
import type { Env } from './env';
import { mcpHandler } from './mcp';

const DAY = 24 * 3600;

// El recurso OAuth es una URL absoluta, así que la configuración depende del origen (local o publicado).
const options = new Map<string, OAuthProviderOptions<Env>>();
const providers = new Map<string, OAuthProvider<Env>>();

function optionsFor(origin: string): OAuthProviderOptions<Env> {
  let o = options.get(origin);
  if (!o) {
    o = {
      apiRoute: '/mcp',
      apiHandler: mcpHandler as never,
      defaultHandler: app,
      authorizeEndpoint: '/authorize',
      tokenEndpoint: '/oauth/token',
      clientRegistrationEndpoint: '/oauth/register',
      clientIdMetadataDocumentEnabled: true,
      scopesSupported: [SCOPE, 'offline_access'],
      requiredScopes: [SCOPE],
      resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin], resource_name: 'TODO-AI' },
      // El conector sigue conectado mientras se use; tras 60 días sin uso pide entrar otra vez.
      refreshTokenTTL: 60 * DAY,
      refreshTokenIdleTTL: 60 * DAY,
    };
    options.set(origin, o);
  }
  return o;
}

const app: ExportedHandler<Env> = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return handleApi(request, env, url);
    if (url.pathname.startsWith('/auth/')) return handleAuth(request, env, url);
    // No se usa env.OAUTH_PROVIDER: la librería lo fija una vez por instancia y aquí cada origen tiene su recurso.
    if (url.pathname === '/authorize') return handleAuthorize(request, env, url, getOAuthApi(optionsFor(url.origin), env));
    return env.ASSETS.fetch(request);
  },
};

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const origin = new URL(request.url).origin;
    let provider = providers.get(origin);
    if (!provider) providers.set(origin, (provider = new OAuthProvider<Env>(optionsFor(origin))));
    return provider.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
