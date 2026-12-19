-- 011_distributed_auth_rate_limit.sql
-- Shared authentication attempt counters for all PostgreSQL-backed instances.
BEGIN;

CREATE TABLE IF NOT EXISTS auth_rate_limits (
  actor_key_hash char(64) PRIMARY KEY,
  window_started_at timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS auth_rate_limits_updated_at_idx
  ON auth_rate_limits(updated_at);

COMMIT;
