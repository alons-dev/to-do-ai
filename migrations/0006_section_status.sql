-- Estado en el que se creó cada categoría desde la web (idea, todo, doing, done o archived).
-- Mientras está vacía, la categoría se ve en «Todas» y en ese estado; NULL: solo en «Todas».
ALTER TABLE sections ADD COLUMN status TEXT CHECK (status IN ('idea', 'todo', 'doing', 'done', 'archived'));
