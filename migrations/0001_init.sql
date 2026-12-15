-- Projects (code, with an optional GitHub repo, or life), their categories, tasks and comments.

CREATE TABLE projects (
  id TEXT PRIMARY KEY,                       -- slug: colony-tracker
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'code' CHECK (kind IN ('code', 'life')),
  repo TEXT,                                 -- owner/name on GitHub
  description TEXT,                          -- context for the agent
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX sections_project ON sections(project_id, position);

-- p / c: priority and complexity (0–3) set by the owner; rp / rc: the agent's suggestions.
CREATE TABLE tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done', 'archived')),
  p INTEGER CHECK (p BETWEEN 0 AND 3),
  c INTEGER CHECK (c BETWEEN 0 AND 3),
  rp INTEGER CHECK (rp BETWEEN 0 AND 3),
  rc INTEGER CHECK (rc BETWEEN 0 AND 3),
  created_by TEXT NOT NULL DEFAULT 'user' CHECK (created_by IN ('user', 'agent')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX tasks_project ON tasks(project_id);
CREATE INDEX tasks_section ON tasks(section_id);

CREATE TABLE comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author TEXT NOT NULL CHECK (author IN ('user', 'agent')),
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX comments_task ON comments(task_id);

-- Web sessions (only the token hash).
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  login TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

-- Global change counter: the web polls it to reload when something changes (e.g. the agent).
CREATE TABLE meta (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
INSERT INTO meta (key, value) VALUES ('version', 0);
