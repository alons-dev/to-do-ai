# TODO-AI — guía para agentes

La UI está en español; el código, los identificadores y las rutas, en inglés.

## Estructura

- `src/worker/`: un solo Worker de Cloudflare.
  - `index.ts`: enrutado y proveedor OAuth.
  - `api.ts`: API de la web, con cookie, solo JSON y del mismo origen.
  - `auth.ts`: login con GitHub.
  - `authorize.ts`: permiso para conectar el MCP.
  - `mcp.ts`: herramientas e instrucciones del conector.
  - `store.ts`: acceso a D1.
- `src/shared/`: compartido con la web.
  - `model.ts`: tipos, constantes, Markdown.
  - `schemas.ts`: zod, solo para el servidor.
- `web/`: la web. TypeScript sin framework, construida con Vite en `dist/`.
- `migrations/`: esquema de D1. Los cambios solo se hacen con migraciones nuevas.

## Reglas

- **Coste cero:** solo planes gratuitos (Cloudflare Workers, D1 y KV; GitHub).
- **Un dueño y sus colaboradores:** `ALLOWED_LOGIN` es el dueño y lo ve todo. Puede compartir un proyecto con otras cuentas de GitHub (`project_members`). Esas cuentas solo entran, en la web y en el conector, a lo compartido con ellas, y no crean, editan ni borran proyectos o categorías ni los comparten. Todo acceso pasa por `Store` con su `Viewer`. Lo que no pueden ver responde «no existe» (404).
- **Presencia:** la tabla `presence` no sube `meta.version`. La web solo avisa en proyectos compartidos.
- **Prioridad y complejidad:** el agente fija `p` y `c` al crear una tarea (`add_task`); después solo las cambia el dueño desde la web. El conector nunca archiva.
- **Contador de cambios:** toda escritura sube `meta.version` en el mismo lote (`Store`), para que la web recargue.
- **Web sin `innerHTML`:** el DOM se construye con `el()`. La CSP (`web/public/_headers`) no permite scripts ni estilos en línea.
- **Secretos:** nunca se commitean. En local van en `.dev.vars`; en Cloudflare, con `wrangler secret put`.

## Antes de dar una tarea por terminada

```bash
npm run typecheck && npm test && npm run build:web
npm run test:e2e   # con `npm run dev` en marcha
```
