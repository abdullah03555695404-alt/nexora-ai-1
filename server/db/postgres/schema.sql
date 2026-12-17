-- NEXORA shared PostgreSQL schema. Apply only after an approved DB is provisioned.
BEGIN;
CREATE TABLE IF NOT EXISTS agents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, department text NOT NULL, provider text NOT NULL, model text NOT NULL DEFAULT '', state text NOT NULL CHECK(state IN ('candidate','testing','active','canary','paused','retired','quarantined')), capabilities jsonb NOT NULL DEFAULT '[]', cost_micros bigint NOT NULL DEFAULT 0 CHECK(cost_micros>=0), daily_cost_cap_micros bigint NOT NULL DEFAULT 0 CHECK(daily_cost_cap_micros>=0), performance_score numeric(5,4), traffic_percent integer NOT NULL DEFAULT 0 CHECK(traffic_percent BETWEEN 0 AND 100), last_evaluated_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE agents ADD COLUMN IF NOT EXISTS speed_score numeric(5,4);
ALTER TABLE agents ADD COLUMN IF NOT EXISTS quality_score numeric(5,4);
ALTER TABLE agents ADD COLUMN IF NOT EXISTS reliability_score numeric(5,4);
ALTER TABLE agents ADD COLUMN IF NOT EXISTS senior_tier boolean NOT NULL DEFAULT false;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS benchmark_version text;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS verified_sample_count integer NOT NULL DEFAULT 0;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS median_latency_ms integer;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS p95_latency_ms integer;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS fail_rate numeric(6,5);
ALTER TABLE agents ADD COLUMN IF NOT EXISTS cost_per_success_micros bigint;
CREATE UNIQUE INDEX IF NOT EXISTS agents_provider_name_uidx ON agents(provider,name);
CREATE INDEX IF NOT EXISTS agents_department_state_idx ON agents(department,state);
CREATE TABLE IF NOT EXISTS tasks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id text NOT NULL, department text NOT NULL, kind text NOT NULL, title text NOT NULL, prompt text NOT NULL, priority integer NOT NULL DEFAULT 0 CHECK(priority BETWEEN 0 AND 100), assigned_agent_id uuid REFERENCES agents(id), state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','leased','running','retry_wait','succeeded','failed','dead_letter','cancelled')), attempt integer NOT NULL DEFAULT 0, max_attempts integer NOT NULL DEFAULT 3 CHECK(max_attempts BETWEEN 1 AND 8), checkpoint jsonb NOT NULL DEFAULT '{}', result jsonb, idempotency_key text NOT NULL UNIQUE, available_at timestamptz NOT NULL DEFAULT now(), lease_owner text, lease_until timestamptz, last_error text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tasks_claim_idx ON tasks(state,available_at,priority DESC,created_at);
CREATE INDEX IF NOT EXISTS tasks_agent_idx ON tasks(assigned_agent_id,state);
CREATE TABLE IF NOT EXISTS hr_daily_discovery (day date PRIMARY KEY, candidates_discovered integer NOT NULL DEFAULT 0 CHECK(candidates_discovered BETWEEN 0 AND 100), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS tool_registry (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE, provider text NOT NULL, api_base_url text NOT NULL, docs_url text NOT NULL, capabilities jsonb NOT NULL DEFAULT '[]', verify_status text NOT NULL DEFAULT 'pending', test_status text NOT NULL DEFAULT 'pending', evaluate_status text NOT NULL DEFAULT 'pending', approval_status text NOT NULL DEFAULT 'pending', active boolean NOT NULL DEFAULT false, quota_limit bigint NOT NULL DEFAULT 0, quota_remaining bigint NOT NULL DEFAULT 0, estimated_cost_micros bigint NOT NULL DEFAULT 0, daily_cost_cap_micros bigint NOT NULL DEFAULT 0, free_tier boolean NOT NULL DEFAULT false, metadata jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), CHECK(NOT active OR (verify_status='passed' AND test_status='passed' AND evaluate_status='passed' AND approval_status='approved' AND quota_remaining>0 AND estimated_cost_micros<=daily_cost_cap_micros))
);
CREATE TABLE IF NOT EXISTS dead_letter_queue (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), task_id uuid NOT NULL UNIQUE REFERENCES tasks(id), attempts integer NOT NULL, error text NOT NULL, failed_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz, resolution text
);
CREATE TABLE IF NOT EXISTS daily_reports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), report_day date NOT NULL, scope text NOT NULL CHECK(scope IN ('company','department')), department text, metrics jsonb NOT NULL, evidence jsonb NOT NULL DEFAULT '[]', created_at timestamptz NOT NULL DEFAULT now(), UNIQUE NULLS NOT DISTINCT (report_day,scope,department)
);
CREATE TABLE IF NOT EXISTS audit_logs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor text NOT NULL, event text NOT NULL, entity_type text NOT NULL, entity_id text NOT NULL, details jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_entity_idx ON audit_logs(entity_type,entity_id,created_at DESC);
CREATE TABLE IF NOT EXISTS worker_leases (
 worker_id text PRIMARY KEY, hostname text, state text NOT NULL, heartbeat_at timestamptz NOT NULL DEFAULT now(), lease_until timestamptz, metadata jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS provider_usage (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), provider text NOT NULL, model text NOT NULL, capability text NOT NULL, department text NOT NULL DEFAULT 'unknown', requests bigint NOT NULL DEFAULT 0, tokens_in bigint NOT NULL DEFAULT 0, tokens_out bigint NOT NULL DEFAULT 0, cost_micros bigint NOT NULL DEFAULT 0, quota_used bigint, quota_limit bigint, quota_remaining bigint, measured_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS provider_usage_time_idx ON provider_usage(measured_at DESC,provider);
CREATE INDEX IF NOT EXISTS provider_usage_department_idx ON provider_usage(department,measured_at DESC);
COMMIT;
