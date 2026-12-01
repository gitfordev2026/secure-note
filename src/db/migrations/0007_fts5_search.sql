-- Create FTS5 virtual table for full-text search on notes (contentless mode)
-- Apply with: wrangler d1 execute secure-note-db --file=./src/db/migrations/0007_fts5_search.sql

-- Create FTS5 virtual table for notes content search (contentless - we manage sync manually)
CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
  title,
  content,
  category,
  tags,
  userId,
  noteId UNINDEXED
);