-- 012_distributed_ai_quota.sql
-- Atomic shared minute and daily AI request counters.
BEGIN;

CREATE TABLE IF NOT EXISTS ai_quota_counters (
  counter_key char(64) PRIMARY KEY,
  window_started_at timestamptz NOT NULL,
  requests integer NOT NULL CHECK (requests > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_quota_counters_updated_at_idx
  ON ai_quota_counters(updated_at);

COMMIT;
