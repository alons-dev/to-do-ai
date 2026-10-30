-- Número visible de cada tarea (#1, #2…): por proyecto, y el de una tarea borrada vuelve a usarse.
-- `id` sigue siendo la clave interna (comentarios, API de la web).

ALTER TABLE tasks ADD COLUMN number INTEGER;

UPDATE tasks SET number = (
  SELECT COUNT(*) FROM tasks t2 WHERE t2.project_id = tasks.project_id AND t2.id <= tasks.id
);

CREATE UNIQUE INDEX tasks_project_number ON tasks(project_id, number);
