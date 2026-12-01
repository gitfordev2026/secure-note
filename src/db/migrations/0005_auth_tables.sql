-- Auth.js Tables Migration
-- Adds emailVerified, image, password (renamed from passwordHash) to users
-- Adds accounts, auth_sessions, verification_tokens tables
-- Apply with: wrangler d1 execute secure-note-db --file=./src/db/migrations/0005_auth_tables.sql

-- Add new columns to users table
ALTER TABLE users ADD COLUMN email_verified INTEGER;
ALTER TABLE users ADD COLUMN image TEXT;
-- Rename password_hash to password for Auth.js compatibility
-- SQLite doesn't support RENAME COLUMN directly, so we add new column and copy data
ALTER TABLE users ADD COLUMN password TEXT;
UPDATE users SET password = password_hash WHERE password IS NULL;

-- Auth.js accounts table (for OAuth providers)
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_account_id TEXT NOT NULL,
  refresh_token TEXT,
  access_token TEXT,
  expires_at INTEGER,
  token_type TEXT,
  scope TEXT,
  id_token TEXT,
  session_state TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS accounts_provider_idx ON accounts(provider, provider_account_id);
CREATE INDEX IF NOT EXISTS accounts_user_id_idx ON accounts(user_id);

-- Auth.js sessions table (replaces custom sessions)
-- session_token is primary key for Auth.js compatibility
CREATE TABLE IF NOT EXISTS auth_sessions (
  session_token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS auth_sessions_user_id_idx ON auth_sessions(user_id);

-- Auth.js verification tokens table
CREATE TABLE IF NOT EXISTS verification_tokens (
  identifier TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  expires INTEGER NOT NULL,
  PRIMARY KEY (identifier, token)
);