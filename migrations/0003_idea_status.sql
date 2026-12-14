-- Nuevo estado «idea», antes de Pendiente: las ideas pasan a pendientes cuando están listas.
-- SQLite no deja cambiar un CHECK, así que se rehace la tabla de tareas con los mismos datos e ids.
-- Los comentarios también se rehacen ANTES de borrar la tabla vieja: si no, el DROP de `tasks`
-- los borraría en cascada (ON DELETE CASCADE).

PRAGMA defer_foreign_keys = true;

CREATE TABLE tasks_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('idea', 'todo', 'doing', 'done', 'archived')),
  p INTEGER CHECK (p BETWEEN 0 AND 3),
  c INTEGER CHECK (c BETWEEN 0 AND 3),
  rp INTEGER CHECK (rp BETWEEN 0 AND 3),
  rc INTEGER CHECK (rc BETWEEN 0 AND 3),
  created_by TEXT NOT NULL DEFAULT 'user' CHECK (created_by IN ('user', 'agent')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  number INTEGER
);
INSERT INTO tasks_new (id, project_id, section_id, text, status, p, c, rp, rc, created_by, created_at, updated_at, number)
  SELECT id, project_id, section_id, text, status, p, c, rp, rc, created_by, created_at, updated_at, number FROM tasks;

CREATE TABLE comments_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES tasks_new(id) ON DELETE CASCADE,
  author TEXT NOT NULL CHECK (author IN ('user', 'agent')),
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
INSERT INTO comments_new (id, task_id, author, text, created_at) SELECT id, task_id, author, text, created_at FROM comments;

DROP TABLE comments;
DROP TABLE tasks;
-- Al renombrar, SQLite actualiza la referencia de comments_new a «tasks».
ALTER TABLE tasks_new RENAME TO tasks;
ALTER TABLE comments_new RENAME TO comments;

CREATE INDEX tasks_project ON tasks(project_id);
CREATE INDEX tasks_section ON tasks(section_id);
CREATE UNIQUE INDEX tasks_project_number ON tasks(project_id, number);
CREATE INDEX comments_task ON comments(task_id);
