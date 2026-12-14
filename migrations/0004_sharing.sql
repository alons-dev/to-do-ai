-- Compartir proyectos: el dueño (ALLOWED_LOGIN) los comparte con amigos por su usuario de GitHub.
-- Cada colaborador entra con su GitHub y conecta su propio Claude; solo ve los proyectos compartidos con él.

CREATE TABLE project_members (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  login TEXT NOT NULL,                       -- usuario de GitHub, en minúsculas
  added_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, login)
);
CREATE INDEX project_members_login ON project_members(login);

-- Quién está ahora en un proyecto: la web avisa cada pocos segundos y el conector en cada llamada.
-- No sube `meta.version`: no es un cambio de datos.
CREATE TABLE presence (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  login TEXT NOT NULL,
  client TEXT NOT NULL CHECK (client IN ('web', 'agent')),
  editing INTEGER,                           -- id de la tarea que está editando (solo la web)
  seen_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, login, client)
);

-- Autoría: quién creó o cambió por última vez una tarea, y quién escribió cada comentario.
-- `updated_by`: el login, o «login/agent» si lo hizo su agente. NULL en lo anterior = el dueño.
ALTER TABLE tasks ADD COLUMN created_login TEXT;
ALTER TABLE tasks ADD COLUMN updated_by TEXT;
ALTER TABLE comments ADD COLUMN login TEXT;
