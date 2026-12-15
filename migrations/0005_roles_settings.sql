-- Roles in shared projects: owner, admin, editor and feedback.
-- Anyone who already had a shared project stays as editor (creates and changes tasks, does not delete or invite).
ALTER TABLE project_members ADD COLUMN role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('owner', 'admin', 'editor', 'feedback'));

-- Owner settings (key → JSON). For now: the model and effort for each complexity.
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
