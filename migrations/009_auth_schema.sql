-- 009_auth_schema.sql
-- Durable PostgreSQL identity/session storage. Applied by server/db/postgres/migrate.ts.
-- User IDs remain text to preserve compatibility with existing SQLite-generated IDs.
BEGIN;

CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('member','admin')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  daily_limit_override integer CHECK (daily_limit_override IS NULL OR daily_limit_override >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sessions_user_expiry_idx
  ON sessions(user_id, expires_at DESC);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx
  ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS admin_config (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMIT;
