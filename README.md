# TODO-AI

Listas de tareas por proyecto que gestionáis tú y tus agentes de IA.

- **Web instalable** (portátil y móvil): proyectos, categorías, tareas con estado, prioridad, complejidad y comentarios.
- **Conector MCP para Claude** (web, escritorio, móvil y Claude Code): el agente lee los proyectos, crea tareas, responde en los comentarios y cambia estados.
- **Proyectos de código** enlazados a su repo de GitHub, y **proyectos personales** sin repo.
- Todo en el plan gratuito de Cloudflare: un Worker con la web, la API y el conector; D1 para los datos y KV para los tokens del conector.

## Cómo funciona

```
Tú (web / móvil) ──cookie──▶ /api/*  ┐
                                     ├─▶ Worker ──▶ D1 (proyectos, tareas, comentarios)
Claude ──OAuth (token)──▶ /mcp       ┘
```

- El dueño es la cuenta de GitHub de `ALLOWED_LOGIN` (`wrangler.jsonc`). Además entran las cuentas con las que comparta algún proyecto.
- **Compartir:** en un proyecto, «👥 Compartir», el usuario de GitHub de tu amigo y su rol. Entra en la misma web con su GitHub y solo ve ese proyecto, también con su propio Claude conectado a la misma URL `/mcp`. Roles: **Propietario** (todo, también borrar el proyecto), **Admin** (todo menos borrarlo; invita y quita hasta admin), **Editor** (crea y cambia tareas, categorías y estados; no borra ni invita) y **Feedback** (lo ve todo; solo propone ideas). Ves quién está ahora (y si su Claude está trabajando), quién edita cada tarea y, resaltado unos segundos, lo que acaba de cambiar cada uno.
- El conector usa OAuth 2.1: al conectarlo, Claude te manda a TODO-AI, entras con GitHub y confirmas.
- La web consulta un contador de cambios cada 4 s, así que ves al momento lo que hace el agente.
- Las tareas se numeran por proyecto (#1, #2…). Si borras una, su número queda libre y lo recibe la siguiente tarea que crees.
- Puedes arrastrar una tarea a otro sitio o a otra categoría (con el dedo, mantén pulsado antes de moverla). Los # se reparten para seguir el orden de la lista; si ordenas por otra cosa, solo cambia de categoría.

### Reglas para el agente

Las recibe el conector al conectarse (`INSTRUCTIONS` en `src/worker/mcp.ts`):

- **Estados:** Idea → Pendiente → En progreso → Listo → Archivado. Una idea aún no está lista: el agente no la trabaja y tú la pasas a Pendiente (botón «→ Pendiente») cuando lo esté. Si le cuentas una idea, el agente la apunta como idea. Al empezar una tarea, el agente la pone en progreso. Al terminarla, la pasa a Listo y comenta qué hizo. Nunca archiva: eso lo haces tú tras revisarla (en el filtro Listo, «Archivar las N» lo archiva todo de una vez).
- **Modelos:** en ⚙ (arriba a la derecha) eliges, para cada complejidad, el modelo de Claude y su esfuerzo. El agente lo ve en cada tarea.
- **Direcciones:** cada proyecto tiene la suya, `https://…/<id>`.
- **Prioridad (P) y complejidad (C), de 0 a 3:** el agente las pone al crear la tarea. Después solo las cambias tú, cuando quieras.
- **Modelo según tu complejidad:** sin valor → Opus 5.5 medio · C0 Haiku 5.5 · C1 Sonnet 5.5 · C2 Opus 5.5 alto · C3 Opus 5.5 máximo.

## Desarrollo

```bash
npm install
cp .dev.vars.example .dev.vars   # entra sin GitHub en localhost
npm run dev                      # http://localhost:8787
```

```bash
npm run typecheck && npm test    # tipos y tests
npm run test:e2e                 # con `npm run dev` en marcha: API, protecciones y conector con su login
```

Importar una lista antigua (formato `TODO.md` del antiguo `todo.mjs`):

```bash
node scripts/import-md.mjs ../colony-tracker/TODO.md --name "Colony Tracker" --repo alons-dev/colony-tracker [--remote]
```

## Publicar

Ver [docs/DEPLOY.md](docs/DEPLOY.md).
