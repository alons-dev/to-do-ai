-- Roles en los proyectos compartidos: owner, admin, editor y feedback.
-- Quien ya tenía un proyecto compartido sigue como editor (crea y cambia tareas, no borra ni invita).
ALTER TABLE project_members ADD COLUMN role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('owner', 'admin', 'editor', 'feedback'));

-- Ajustes del dueño (clave → JSON). De momento: el modelo y esfuerzo de cada complejidad.
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
