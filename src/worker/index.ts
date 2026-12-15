// A single Worker: the web (static files), its API, the GitHub login and the MCP connector with OAuth.

import { getOAuthApi, OAuthProvider, type OAuthProviderOptions } from '@cloudflare/workers-oauth-provider';
import { handleApi } from './api';
import { handleAuth } from './auth';
import { handleAuthorize, SCOPE } from './authorize';
import type { Env } from './env';
import { mcpHandler } from './mcp';
import { ensureSchema } from './migrate';
import { handleSetup } from './setup';

const DAY = 24 * 3600;

// The OAuth resource is an absolute URL, so the config depends on the origin (local or deployed).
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
      // The connector stays connected while in use; after 60 days unused it asks to sign in again.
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
    if (url.pathname === '/setup' || url.pathname.startsWith('/setup/')) return handleSetup(request, env, url);
    // env.OAUTH_PROVIDER is not used: the library sets it once per instance and here each origin has its own resource.
    if (url.pathname === '/authorize') return handleAuthorize(request, env, url, getOAuthApi(optionsFor(url.origin), env));
    return env.ASSETS.fetch(request);
  },
};

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    await ensureSchema(env.DB);
    const origin = new URL(request.url).origin;
    let provider = providers.get(origin);
    if (!provider) providers.set(origin, (provider = new OAuthProvider<Env>(optionsFor(origin))));
    return provider.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
