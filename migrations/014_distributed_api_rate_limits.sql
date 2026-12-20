-- 014_distributed_api_rate_limits.sql
-- Shared fixed-window request counters for social and autonomous API routes.
BEGIN;

CREATE TABLE IF NOT EXISTS api_rate_limits (
  key_hash char(64) PRIMARY KEY,
  window_started_at timestamptz NOT NULL,
  requests integer NOT NULL CHECK (requests > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS api_rate_limits_updated_at_idx
  ON api_rate_limits(updated_at);

COMMIT;
