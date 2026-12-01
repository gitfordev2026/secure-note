-- Backfill FTS5 table with existing notes
-- Apply with: wrangler d1 execute secure-note-db --file=./src/db/migrations/0009_backfill_fts.sql

INSERT INTO notes_fts (title, content, category, tags, userId, noteId)
SELECT title, content, COALESCE(category, ''), COALESCE(tags, ''), user_id, id
FROM notes;