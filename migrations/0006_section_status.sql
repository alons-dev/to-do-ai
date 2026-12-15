-- Status each category was created in from the web (idea, todo, doing, done or archived).
-- While empty, the category shows in «Todas» and in that status; NULL: only in «Todas».
ALTER TABLE sections ADD COLUMN status TEXT CHECK (status IN ('idea', 'todo', 'doing', 'done', 'archived'));
