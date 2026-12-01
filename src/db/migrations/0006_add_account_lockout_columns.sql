-- Add account lockout columns to users table
-- Apply with: wrangler d1 execute secure-note-db --file=./src/db/migrations/0006_add_account_lockout_columns.sql

ALTER TABLE users ADD COLUMN failed_login_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN locked_until INTEGER;