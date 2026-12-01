-- Note Tags Junction Table Migration
-- Normalize tags from JSON string in notes.tags to note_tags table
-- Apply with: wrangler d1 execute secure-note-db --file=./src/db/migrations/0003_note_tags.sql

CREATE TABLE IF NOT EXISTS note_tags (
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (note_id, tag)
);

CREATE INDEX IF NOT EXISTS note_tags_tag_idx ON note_tags(tag);

-- Backfill existing tags from notes.tags JSON column
-- This will be run as a separate step after migration
-- INSERT INTO note_tags (note_id, tag)
-- SELECT
--   n.id,
--   json_each.value
-- FROM notes n, json_each(n.tags)
-- WHERE n.tags IS NOT NULL AND n.tags != '' AND n.tags != '[]';