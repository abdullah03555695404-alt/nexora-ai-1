BEGIN;

CREATE TABLE IF NOT EXISTS ops_alert_throttle (
  alert_key text PRIMARY KEY,
  last_sent_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ops_alert_throttle_updated_at_idx
  ON ops_alert_throttle(updated_at);

COMMIT;
