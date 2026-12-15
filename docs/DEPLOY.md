# Publicar TODO-AI (Cloudflare, gratis)

Solo hace falta una vez. Después, cada push a `main` publica la versión nueva (ver «Despliegue automático»); `npm run deploy` sigue sirviendo a mano.

## 1. Entrar en Cloudflare desde la terminal

```bash
npx wrangler login
```

Se abre el navegador para que autorices a Wrangler en tu cuenta de Cloudflare.

## 2. Primera publicación

```bash
npm run deploy
```

La primera vez, Wrangler crea la base de datos D1 `todo-ai` y el KV del conector, y te pregunta el subdominio `workers.dev` si aún no tienes uno. Al terminar enseña la URL, del estilo `https://todo-ai.<tu-subdominio>.workers.dev`. Después aplica las migraciones.

## 3. Login con GitHub

1. En GitHub: **Settings › Developer settings › OAuth Apps › New OAuth App**.
   - Application name: `TODO-AI`
   - Homepage URL: `https://todo-ai.<tu-subdominio>.workers.dev`
   - Authorization callback URL: `https://todo-ai.<tu-subdominio>.workers.dev/auth/callback`
2. Copia el *Client ID* y genera un *Client secret*.
3. Guárdalos como secretos del Worker (no van al repo):

```bash
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
```

El dueño es la cuenta de `ALLOWED_LOGIN` en `wrangler.jsonc`. Las cuentas con las que compartas un proyecto entran con la misma OAuth App: no hay que configurar nada más.

## 4. Pasar tus listas

```bash
node scripts/import-md.mjs ../colony-tracker/TODO.md --name "Colony Tracker" --repo alons-dev/colony-tracker --remote
```

## 5. Instalar en el móvil

Abre la URL en el móvil, entra con GitHub y elige **Añadir a pantalla de inicio** (Android: menú ⋮ › Instalar app).

## 6. Conectar Claude

En la web, pulsa **ⓘ Conectar Claude** (arriba a la derecha) y sigue los pasos:

- **Claude (web, escritorio y móvil):** Ajustes › Conectores › Añadir conector personalizado, con la URL `https://todo-ai.<tu-subdominio>.workers.dev/mcp`. Al conectar te pedirá entrar en TODO-AI y confirmar. Si lo añades en la web, también aparece en la app del móvil.
- **Claude Code:** `claude mcp add --transport http todo-ai https://todo-ai.<tu-subdominio>.workers.dev/mcp`, y después `/mcp` para iniciar sesión.

## Despliegue automático (GitHub Actions)

`.github/workflows/ci.yml` pasa typecheck, tests y build en cada PR y push. En un push a `main`, si todo pasa, aplica las migraciones de D1 y publica el Worker. Necesita dos secretos en GitHub (**Settings › Secrets and variables › Actions**):

- `CLOUDFLARE_API_TOKEN`: en Cloudflare, **My Profile › API Tokens › Create Token**, plantilla **Edit Cloudflare Workers**, añadiendo el permiso **Account › D1 › Edit**.
- `CLOUDFLARE_ACCOUNT_ID`: el *Account ID* que sale en la portada de Workers & Pages.

Los secretos del Worker (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`) siguen en Cloudflare: el despliegue no los toca.

## Límites del plan gratuito

Sobran para una persona y unos pocos amigos: 100 000 peticiones al día en Workers, 5 GB, 5 millones de lecturas y 100 000 filas escritas al día en D1, y 1000 escrituras diarias en KV (solo las usa el login del conector). La presencia en proyectos compartidos escribe una fila cada 15 s por pestaña abierta (unas 240 por hora).
