-- 001_multi_tenant_rls.sql
-- Run after 001_initial_schema on PostgreSQL 15+. Take a backup first.
-- Existing records are assigned to the explicit legacy/default tenant.
BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE IF NOT EXISTS tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','closed')),
  daily_spend_cap_micros bigint NOT NULL DEFAULT 0 CHECK (daily_spend_cap_micros >= 0),
  daily_token_cap bigint NOT NULL DEFAULT 0 CHECK (daily_token_cap >= 0),
  max_concurrency integer NOT NULL DEFAULT 2 CHECK (max_concurrency BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

INSERT INTO tenants(slug,name)
VALUES ('legacy-default','Legacy / default tenant')
ON CONFLICT(slug) DO NOTHING;

-- Control-plane ownership mapping; only the authenticated server may query this table.
ALTER TABLE hr_daily_discovery ADD COLUMN IF NOT EXISTS senior_candidates integer NOT NULL DEFAULT 0 CHECK(senior_candidates BETWEEN 0 AND 60);
ALTER TABLE hr_daily_discovery ADD COLUMN IF NOT EXISTS tool_candidates integer NOT NULL DEFAULT 0 CHECK(tool_candidates BETWEEN 0 AND 40);

CREATE TABLE IF NOT EXISTS tenant_memberships (
  user_id text PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  role text NOT NULL DEFAULT 'owner' CHECK(role IN ('owner','admin','member','viewer')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tenant_memberships_tenant_idx ON tenant_memberships(tenant_id,user_id);

-- Existing tenant-owned records are preserved and assigned to legacy-default.
ALTER TABLE agents ADD COLUMN IF NOT EXISTS tenant_id uuid;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS speed_score numeric(5,4);
ALTER TABLE agents ADD COLUMN IF NOT EXISTS quality_score numeric(5,4);
ALTER TABLE agents ADD COLUMN IF NOT EXISTS reliability_score numeric(5,4);
ALTER TABLE agents ADD COLUMN IF NOT EXISTS senior_tier boolean NOT NULL DEFAULT false;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS benchmark_version text;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS verified_sample_count integer NOT NULL DEFAULT 0;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS median_latency_ms integer;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS p95_latency_ms integer;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS fail_rate numeric(5,4);
ALTER TABLE agents ADD COLUMN IF NOT EXISTS cost_per_success_micros bigint;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS tenant_id uuid;
ALTER TABLE tool_registry ADD COLUMN IF NOT EXISTS tenant_id uuid;
ALTER TABLE daily_reports ADD COLUMN IF NOT EXISTS tenant_id uuid;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS tenant_id uuid;
ALTER TABLE provider_usage ADD COLUMN IF NOT EXISTS tenant_id uuid;
ALTER TABLE worker_leases ADD COLUMN IF NOT EXISTS tenant_id uuid;

UPDATE agents SET tenant_id=(SELECT id FROM tenants WHERE slug='legacy-default') WHERE tenant_id IS NULL;
UPDATE tasks SET tenant_id=(SELECT id FROM tenants WHERE slug='legacy-default') WHERE tenant_id IS NULL;
UPDATE tool_registry SET tenant_id=(SELECT id FROM tenants WHERE slug='legacy-default') WHERE tenant_id IS NULL;
UPDATE daily_reports SET tenant_id=(SELECT id FROM tenants WHERE slug='legacy-default') WHERE tenant_id IS NULL;
UPDATE audit_logs SET tenant_id=(SELECT id FROM tenants WHERE slug='legacy-default') WHERE tenant_id IS NULL;
UPDATE provider_usage SET tenant_id=(SELECT id FROM tenants WHERE slug='legacy-default') WHERE tenant_id IS NULL;
UPDATE worker_leases SET tenant_id=(SELECT id FROM tenants WHERE slug='legacy-default') WHERE tenant_id IS NULL;

ALTER TABLE agents ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE tasks ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE tool_registry ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE daily_reports ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE audit_logs ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE provider_usage ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE worker_leases ALTER COLUMN tenant_id SET NOT NULL;

ALTER TABLE agents ADD CONSTRAINT agents_tenant_fk FOREIGN KEY(tenant_id) REFERENCES tenants(id);
ALTER TABLE tasks ADD CONSTRAINT tasks_tenant_fk FOREIGN KEY(tenant_id) REFERENCES tenants(id);
ALTER TABLE tool_registry ADD CONSTRAINT tool_registry_tenant_fk FOREIGN KEY(tenant_id) REFERENCES tenants(id);
ALTER TABLE daily_reports ADD CONSTRAINT daily_reports_tenant_fk FOREIGN KEY(tenant_id) REFERENCES tenants(id);
ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_tenant_fk FOREIGN KEY(tenant_id) REFERENCES tenants(id);
ALTER TABLE provider_usage ADD CONSTRAINT provider_usage_tenant_fk FOREIGN KEY(tenant_id) REFERENCES tenants(id);
ALTER TABLE worker_leases ADD CONSTRAINT worker_leases_tenant_fk FOREIGN KEY(tenant_id) REFERENCES tenants(id);

ALTER TABLE daily_reports DROP CONSTRAINT IF EXISTS daily_reports_report_day_scope_department_key;
ALTER TABLE daily_reports ADD CONSTRAINT daily_reports_tenant_report_uq
  UNIQUE NULLS NOT DISTINCT(tenant_id,report_day,scope,department);

ALTER TABLE tasks ADD CONSTRAINT tasks_tenant_id_uq UNIQUE(tenant_id,id);
ALTER TABLE agents ADD CONSTRAINT agents_tenant_id_uq UNIQUE(tenant_id,id);
ALTER TABLE tool_registry ADD CONSTRAINT tool_registry_tenant_id_uq UNIQUE(tenant_id,id);

ALTER TABLE dead_letter_queue ADD COLUMN IF NOT EXISTS tenant_id uuid;
UPDATE dead_letter_queue d
SET tenant_id=t.tenant_id
FROM tasks t
WHERE d.task_id=t.id AND d.tenant_id IS NULL;
ALTER TABLE dead_letter_queue ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE dead_letter_queue ADD CONSTRAINT dead_letter_tenant_fk FOREIGN KEY(tenant_id) REFERENCES tenants(id);
ALTER TABLE dead_letter_queue DROP CONSTRAINT IF EXISTS dead_letter_queue_task_id_key;
ALTER TABLE dead_letter_queue DROP CONSTRAINT IF EXISTS dead_letter_queue_task_id_fkey;
ALTER TABLE dead_letter_queue ADD CONSTRAINT dead_letter_tenant_task_uq UNIQUE(tenant_id,task_id);
ALTER TABLE dead_letter_queue ADD CONSTRAINT dead_letter_tenant_task_fk
  FOREIGN KEY(tenant_id,task_id) REFERENCES tasks(tenant_id,id);

-- Tenant-scoped unique keys. Keep globally unique UUID primary keys as stable identifiers.
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_idempotency_key_key;
ALTER TABLE tasks ADD CONSTRAINT tasks_tenant_idempotency_uq UNIQUE(tenant_id,idempotency_key);
ALTER TABLE agents DROP CONSTRAINT IF EXISTS agents_provider_name_uidx;
DROP INDEX IF EXISTS agents_provider_name_uidx;
ALTER TABLE agents ADD CONSTRAINT agents_tenant_provider_name_uq UNIQUE(tenant_id,provider,name);
ALTER TABLE tool_registry DROP CONSTRAINT IF EXISTS tool_registry_name_key;
ALTER TABLE tool_registry ADD CONSTRAINT tool_registry_tenant_name_uq UNIQUE(tenant_id,name);

-- Replace the old agent-only FK with a tenant-aware reference.
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_assigned_agent_id_fkey;
ALTER TABLE tasks ADD CONSTRAINT tasks_tenant_agent_fk
  FOREIGN KEY(tenant_id,assigned_agent_id) REFERENCES agents(tenant_id,id);

-- Tenant-owned worker leases: worker ids are unique only inside a tenant.
ALTER TABLE worker_leases DROP CONSTRAINT IF EXISTS worker_leases_pkey;
ALTER TABLE worker_leases ADD CONSTRAINT worker_leases_pkey PRIMARY KEY(tenant_id,worker_id);

-- New tenant-owned application data.
CREATE TABLE IF NOT EXISTS publications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  title text NOT NULL,
  slug text NOT NULL,
  language text NOT NULL DEFAULT 'ur',
  format text NOT NULL DEFAULT 'digital-book',
  content jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','review','published','archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,slug),
  UNIQUE(tenant_id,id)
);

CREATE TABLE IF NOT EXISTS builder_projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  slug text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('website','app')),
  files jsonb NOT NULL DEFAULT '{}'::jsonb,
  deployment_manifest jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','tested','ready','deployed','failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,slug),
  UNIQUE(tenant_id,id)
);

CREATE TABLE IF NOT EXISTS media_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  publication_id uuid,
  idempotency_key text NOT NULL,
  stage text NOT NULL CHECK(stage IN ('research','script','image','video','qa','complete','failed')),
  status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','retry_wait','succeeded','failed','dead_letter')),
  input jsonb NOT NULL DEFAULT '{}'::jsonb,
  output jsonb,
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  lease_owner text,
  lease_until timestamptz,
  available_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,idempotency_key),
  UNIQUE(tenant_id,id),
  FOREIGN KEY(tenant_id,publication_id) REFERENCES publications(tenant_id,id)
);

CREATE TABLE IF NOT EXISTS social_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  publication_id uuid,
  platform text NOT NULL CHECK(platform IN ('youtube','tiktok','instagram','facebook','x')),
  idempotency_key text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','queued','publishing','published','failed','blocked')),
  content jsonb NOT NULL DEFAULT '{}'::jsonb,
  external_post_id text,
  published_url text,
  confirmation_token_hash text,
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,idempotency_key),
  UNIQUE(tenant_id,id),
  FOREIGN KEY(tenant_id,publication_id) REFERENCES publications(tenant_id,id)
);

CREATE TABLE IF NOT EXISTS spend_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  provider text NOT NULL,
  model text NOT NULL DEFAULT '',
  task_id uuid,
  idempotency_key text NOT NULL,
  tokens_in bigint NOT NULL DEFAULT 0 CHECK(tokens_in >= 0),
  tokens_out bigint NOT NULL DEFAULT 0 CHECK(tokens_out >= 0),
  cost_micros bigint NOT NULL DEFAULT 0 CHECK(cost_micros >= 0),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,idempotency_key),
  FOREIGN KEY(tenant_id,task_id) REFERENCES tasks(tenant_id,id)
);

CREATE INDEX IF NOT EXISTS tasks_tenant_claim_idx
  ON tasks(tenant_id,state,available_at,priority DESC,created_at);
CREATE INDEX IF NOT EXISTS agents_tenant_state_idx ON agents(tenant_id,state);
ALTER TABLE provider_usage ADD COLUMN IF NOT EXISTS latency_ms integer CHECK(latency_ms IS NULL OR latency_ms>=0);
ALTER TABLE provider_usage ADD COLUMN IF NOT EXISTS trace_id text;
ALTER TABLE provider_usage ADD COLUMN IF NOT EXISTS outcome text NOT NULL DEFAULT 'success' CHECK(outcome IN ('success','error','timeout','rate_limited'));
CREATE INDEX IF NOT EXISTS provider_usage_tenant_time_idx ON provider_usage(tenant_id,measured_at DESC);
CREATE INDEX IF NOT EXISTS media_jobs_tenant_queue_idx ON media_jobs(tenant_id,status,available_at);
CREATE INDEX IF NOT EXISTS social_posts_tenant_queue_idx ON social_posts(tenant_id,status,available_at);
CREATE INDEX IF NOT EXISTS spend_ledger_tenant_time_idx ON spend_ledger(tenant_id,recorded_at DESC);

CREATE TABLE IF NOT EXISTS a2a_inbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  message_id text NOT NULL,
  sender text NOT NULL,
  recipient text NOT NULL,
  task_id uuid,
  message_type text NOT NULL,
  payload jsonb NOT NULL,
  signature text NOT NULL,
  status text NOT NULL DEFAULT 'received' CHECK(status IN ('received','processed','rejected')),
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,message_id),
  FOREIGN KEY(tenant_id,task_id) REFERENCES tasks(tenant_id,id)
);

CREATE TABLE IF NOT EXISTS provider_circuit_breakers (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  provider text NOT NULL,
  state text NOT NULL DEFAULT 'closed' CHECK(state IN ('closed','open','half_open')),
  failure_count integer NOT NULL DEFAULT 0,
  probe_inflight boolean NOT NULL DEFAULT false,
  opened_until timestamptz,
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(tenant_id,provider)
);
CREATE TABLE IF NOT EXISTS budget_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  task_id uuid,
  idempotency_key text NOT NULL,
  reserved_cost_micros bigint NOT NULL DEFAULT 0 CHECK(reserved_cost_micros>=0),
  reserved_tokens bigint NOT NULL DEFAULT 0 CHECK(reserved_tokens>=0),
  state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','settled','released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,idempotency_key),
  FOREIGN KEY(tenant_id,task_id) REFERENCES tasks(tenant_id,id)
);
ALTER TABLE spend_ledger ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'settled'
  CHECK(status IN ('reserved','settled','released'));

-- RLS. Application role must not be a superuser or BYPASSRLS role.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'agents','tasks','tool_registry','daily_reports','audit_logs',
    'provider_usage','worker_leases','dead_letter_queue','publications','builder_projects','media_jobs','a2a_inbox',
    'social_posts','spend_ledger','provider_circuit_breakers','budget_reservations'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',t);
  END LOOP;
  ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
  ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
  CREATE POLICY tenant_isolation ON tenants
    USING (id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
    WITH CHECK (id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
  ALTER TABLE tenant_memberships ENABLE ROW LEVEL SECURITY;
  ALTER TABLE tenant_memberships FORCE ROW LEVEL SECURITY;
  CREATE POLICY tenant_membership_isolation ON tenant_memberships
    USING (
      user_id = NULLIF(current_setting('app.user_id',true),'')
      OR current_setting('app.worker_control',true)='true'
    )
    WITH CHECK (
      user_id = NULLIF(current_setting('app.user_id',true),'')
      OR current_setting('app.worker_control',true)='true'
    );
END $$;

COMMIT;
