-- Fix FTS5 virtual table - remove triggers and use contentless mode
-- Apply with: wrangler d1 execute secure-note-db --file=./src/db/migrations/0008_fix_fts5.sql

-- Drop existing triggers if they exist
DROP TRIGGER IF EXISTS notes_fts_insert;
DROP TRIGGER IF EXISTS notes_fts_delete;
DROP TRIGGER IF EXISTS notes_fts_update;

-- Drop existing FTS table
DROP TABLE IF EXISTS notes_fts;

-- Create FTS5 virtual table for notes content search (contentless - we manage sync manually)
CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
  title,
  content,
  category,
  tags,
  userId,
  noteId UNINDEXED
);