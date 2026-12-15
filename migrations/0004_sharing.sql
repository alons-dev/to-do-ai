-- Sharing projects: the owner (ALLOWED_LOGIN) shares them with friends by GitHub username.
-- Each collaborator signs in with GitHub and connects their own Claude; they only see projects shared with them.

CREATE TABLE project_members (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  login TEXT NOT NULL,                       -- GitHub username, lowercase
  added_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, login)
);
CREATE INDEX project_members_login ON project_members(login);

-- Who is in a project right now: the web pings every few seconds and the connector on each call.
-- Does not bump `meta.version`: it is not a data change.
CREATE TABLE presence (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  login TEXT NOT NULL,
  client TEXT NOT NULL CHECK (client IN ('web', 'agent')),
  editing INTEGER,                           -- id of the task being edited (web only)
  seen_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, login, client)
);

-- Authorship: who created or last changed a task, and who wrote each comment.
-- `updated_by`: the login, or «login/agent» if their agent did it. NULL on older rows = the owner.
ALTER TABLE tasks ADD COLUMN created_login TEXT;
ALTER TABLE tasks ADD COLUMN updated_by TEXT;
ALTER TABLE comments ADD COLUMN login TEXT;
