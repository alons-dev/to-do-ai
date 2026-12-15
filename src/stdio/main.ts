// Runs the TODO-AI MCP tools over stdio, on a local SQLite file, without Cloudflare or a GitHub login.
// Useful to try the tools with MCP Inspector or to let automated checks list them (for example, Glama's).
// The real app serves the same tools at /mcp on Cloudflare Workers, behind OAuth.
//
//   npm run build:stdio
//   TODO_AI_DB=todo.db node dist-stdio/todo-ai-mcp.mjs     (no TODO_AI_DB: in memory)

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { buildServer } from '../worker/mcp';
import { ensureSchema } from '../worker/migrate';
import { Store } from '../worker/store';
import { LocalD1 } from './d1';

const owner = process.env.OWNER_LOGIN?.trim() || 'local';
const db = new LocalD1(process.env.TODO_AI_DB || ':memory:') as unknown as D1Database;

await ensureSchema(db);
const store = new Store(db, { login: owner, owner: true, via: 'agent' });
const server = buildServer(store, owner, await store.models());
await server.connect(new StdioServerTransport());
