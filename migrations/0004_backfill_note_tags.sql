-- Backfill note_tags from notes.tags JSON column
-- Run AFTER 0003_note_tags.sql migration
-- Apply with: wrangler d1 execute secure-note-db --file=./src/db/migrations/0004_backfill_note_tags.sql

-- Insert tags from JSON array in notes.tags into note_tags junction table
INSERT INTO note_tags (note_id, tag)
SELECT
  n.id,
  json_each.value
FROM notes n, json_each(n.tags)
WHERE n.tags IS NOT NULL
  AND n.tags != ''
  AND n.tags != '[]'
  AND json_each.value IS NOT NULL
  AND json_each.value != '';

-- Verify backfill
SELECT
  (SELECT COUNT(*) FROM note_tags) as total_tag_relations,
  (SELECT COUNT(DISTINCT note_id) FROM note_tags) as notes_with_tags,
  (SELECT COUNT(*) FROM notes WHERE tags IS NOT NULL AND tags != '' AND tags != '[]') as notes_with_json_tags;