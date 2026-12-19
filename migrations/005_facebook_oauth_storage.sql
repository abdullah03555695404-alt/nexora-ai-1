BEGIN;
CREATE TABLE IF NOT EXISTS facebook_oauth_states (
  nonce text PRIMARY KEY,
  user_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS facebook_oauth_states_expiry_idx ON facebook_oauth_states(expires_at);
CREATE TABLE IF NOT EXISTS facebook_oauth_tokens (
  token_key text PRIMARY KEY,
  user_id text NOT NULL,
  page_id text,
  token_kind text NOT NULL CHECK (token_kind IN ('user','page')),
  ciphertext text NOT NULL,
  iv text NOT NULL,
  auth_tag text NOT NULL,
  expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS facebook_oauth_tokens_expiry_idx ON facebook_oauth_tokens(expires_at);
COMMIT;
