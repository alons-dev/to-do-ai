-- Visible number of each task (#1, #2…): per project, and a deleted task's number is reused.
-- `id` is still the internal key (comments, web API).

ALTER TABLE tasks ADD COLUMN number INTEGER;

UPDATE tasks SET number = (
  SELECT COUNT(*) FROM tasks t2 WHERE t2.project_id = tasks.project_id AND t2.id <= tasks.id
);

CREATE UNIQUE INDEX tasks_project_number ON tasks(project_id, number);
