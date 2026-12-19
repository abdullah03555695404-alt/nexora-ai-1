BEGIN;

CREATE TABLE IF NOT EXISTS company_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  owner_id text NOT NULL,
  goal text NOT NULL,
  status text NOT NULL DEFAULT 'planning'
    CHECK(status IN ('planning','queued','running','completed','failed','cancelled')),
  plan jsonb NOT NULL DEFAULT '[]'::jsonb,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,idempotency_key),
  UNIQUE(tenant_id,id)
);

CREATE TABLE IF NOT EXISTS company_agent_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  company_run_id uuid NOT NULL,
  task_id uuid,
  agent_key text NOT NULL CHECK(agent_key IN
    ('orchestrator','text','image','audio','video','publishing','qa')),
  status text NOT NULL DEFAULT 'queued'
    CHECK(status IN ('queued','running','retry','failed','done','blocked')),
  input jsonb NOT NULL DEFAULT '{}'::jsonb,
  output jsonb,
  provider text,
  model text,
  attempt integer NOT NULL DEFAULT 0,
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(tenant_id,company_run_id) REFERENCES company_runs(tenant_id,id),
  FOREIGN KEY(tenant_id,task_id) REFERENCES tasks(tenant_id,id)
);

CREATE TABLE IF NOT EXISTS company_artifacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  company_run_id uuid,
  task_id uuid,
  agent_key text NOT NULL,
  artifact_type text NOT NULL
    CHECK(artifact_type IN ('text','image','audio','video','code','document','social_post','log','other')),
  storage_provider text NOT NULL DEFAULT 'database',
  storage_key text,
  public_url text,
  mime_type text,
  size_bytes bigint CHECK(size_bytes IS NULL OR size_bytes>=0),
  checksum_sha256 text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(tenant_id,company_run_id) REFERENCES company_runs(tenant_id,id),
  FOREIGN KEY(tenant_id,task_id) REFERENCES tasks(tenant_id,id)
);

CREATE TABLE IF NOT EXISTS company_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  owner_id text NOT NULL,
  name text NOT NULL,
  cron_expression text NOT NULL,
  timezone text NOT NULL DEFAULT 'UTC',
  goal text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  next_run_at timestamptz,
  last_run_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS connector_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  provider text NOT NULL,
  account_label text NOT NULL DEFAULT '',
  auth_type text NOT NULL CHECK(auth_type IN ('oauth','api_key','signed_webhook','none')),
  secret_reference text NOT NULL,
  scopes jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'unconfigured'
    CHECK(status IN ('unconfigured','pending','connected','expired','revoked','error')),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,provider,account_label)
);

CREATE TABLE IF NOT EXISTS connector_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  provider text NOT NULL,
  event_type text NOT NULL,
  status text NOT NULL CHECK(status IN ('received','processed','rejected','failed')),
  external_event_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS company_runs_owner_idx
  ON company_runs(tenant_id,owner_id,created_at DESC);
CREATE INDEX IF NOT EXISTS company_agent_runs_run_idx
  ON company_agent_runs(tenant_id,company_run_id,created_at);
CREATE INDEX IF NOT EXISTS company_artifacts_run_idx
  ON company_artifacts(tenant_id,company_run_id,created_at DESC);
CREATE INDEX IF NOT EXISTS company_artifacts_task_idx
  ON company_artifacts(tenant_id,task_id,created_at DESC);
CREATE INDEX IF NOT EXISTS company_schedules_due_idx
  ON company_schedules(enabled,next_run_at) WHERE enabled=true;
CREATE INDEX IF NOT EXISTS connector_events_provider_idx
  ON connector_events(tenant_id,provider,created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'company_runs','company_agent_runs','company_artifacts',
    'company_schedules','connector_accounts','connector_events'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',
      t
    );
  END LOOP;
END $$;

COMMIT;
