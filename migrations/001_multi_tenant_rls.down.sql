-- 001_multi_tenant_rls.down.sql
-- Run only after stopping workers and taking a verified database backup.
-- This removes the new tenant-owned tables and their data.
BEGIN;
DROP TABLE IF EXISTS ops_alert_throttle;
DROP TABLE IF EXISTS facebook_oauth_tokens;
DROP TABLE IF EXISTS facebook_oauth_states;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'agents','tasks','tool_registry','daily_reports','audit_logs',
    'provider_usage','worker_leases','dead_letter_queue','publications',
    'media_jobs','social_posts','spend_ledger','provider_circuit_breakers',
    'budget_reservations'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I',t);
    EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY',t);
  END LOOP;
  DROP POLICY IF EXISTS tenant_isolation ON tenants;
  ALTER TABLE tenants NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE tenants DISABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS tenant_membership_isolation ON tenant_memberships;
  ALTER TABLE tenant_memberships NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE tenant_memberships DISABLE ROW LEVEL SECURITY;
END $$;

DROP TABLE IF EXISTS media_jobs;
DROP TABLE IF EXISTS social_posts;
DROP TABLE IF EXISTS spend_ledger;
DROP TABLE IF EXISTS provider_circuit_breakers;
DROP TABLE IF EXISTS budget_reservations;
DROP TABLE IF EXISTS a2a_inbox;
DROP TABLE IF EXISTS builder_projects;
DROP TABLE IF EXISTS publications;

-- Roll back dependent tables introduced by migration 003 before removing
-- the composite tasks(tenant_id,id) key from migration 001.
DROP TABLE IF EXISTS company_agent_runs;
DROP TABLE IF EXISTS company_artifacts;
DROP TABLE IF EXISTS company_runs;
DROP TABLE IF EXISTS company_schedules;
DROP TABLE IF EXISTS connector_accounts;
DROP TABLE IF EXISTS connector_events;

ALTER TABLE dead_letter_queue DROP CONSTRAINT IF EXISTS dead_letter_tenant_task_fk;
ALTER TABLE dead_letter_queue DROP CONSTRAINT IF EXISTS dead_letter_tenant_task_uq;
ALTER TABLE dead_letter_queue DROP CONSTRAINT IF EXISTS dead_letter_tenant_fk;
ALTER TABLE dead_letter_queue DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE dead_letter_queue ADD CONSTRAINT dead_letter_queue_task_id_fkey
  FOREIGN KEY(task_id) REFERENCES tasks(id);

ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_tenant_agent_fk;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_tenant_idempotency_uq;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_tenant_id_uq;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_tenant_fk;
ALTER TABLE agents DROP CONSTRAINT IF EXISTS agents_tenant_provider_name_uq;
ALTER TABLE agents DROP CONSTRAINT IF EXISTS agents_tenant_id_uq;
ALTER TABLE agents DROP CONSTRAINT IF EXISTS agents_tenant_fk;
ALTER TABLE tool_registry DROP CONSTRAINT IF EXISTS tool_registry_tenant_name_uq;
ALTER TABLE tool_registry DROP CONSTRAINT IF EXISTS tool_registry_tenant_id_uq;
ALTER TABLE tool_registry DROP CONSTRAINT IF EXISTS tool_registry_tenant_fk;
ALTER TABLE daily_reports DROP CONSTRAINT IF EXISTS daily_reports_tenant_fk;
ALTER TABLE daily_reports DROP CONSTRAINT IF EXISTS daily_reports_tenant_report_uq;
ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS audit_logs_tenant_fk;
ALTER TABLE provider_usage DROP CONSTRAINT IF EXISTS provider_usage_tenant_fk;
ALTER TABLE provider_usage DROP COLUMN IF EXISTS latency_ms;
ALTER TABLE provider_usage DROP COLUMN IF EXISTS trace_id;
ALTER TABLE provider_usage DROP COLUMN IF EXISTS outcome;
ALTER TABLE hr_daily_discovery DROP COLUMN IF EXISTS senior_candidates;
ALTER TABLE hr_daily_discovery DROP COLUMN IF EXISTS tool_candidates;
ALTER TABLE worker_leases DROP CONSTRAINT IF EXISTS worker_leases_tenant_fk;

ALTER TABLE worker_leases DROP CONSTRAINT IF EXISTS worker_leases_pkey;
ALTER TABLE worker_leases ADD CONSTRAINT worker_leases_pkey PRIMARY KEY(worker_id);

ALTER TABLE tasks DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE agents DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE agents DROP COLUMN IF EXISTS speed_score;
ALTER TABLE agents DROP COLUMN IF EXISTS quality_score;
ALTER TABLE agents DROP COLUMN IF EXISTS reliability_score;
ALTER TABLE agents DROP COLUMN IF EXISTS senior_tier;
ALTER TABLE agents DROP COLUMN IF EXISTS benchmark_version;
ALTER TABLE agents DROP COLUMN IF EXISTS verified_sample_count;
ALTER TABLE agents DROP COLUMN IF EXISTS median_latency_ms;
ALTER TABLE agents DROP COLUMN IF EXISTS p95_latency_ms;
ALTER TABLE agents DROP COLUMN IF EXISTS fail_rate;
ALTER TABLE agents DROP COLUMN IF EXISTS cost_per_success_micros;
ALTER TABLE tool_registry DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE daily_reports DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE audit_logs DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE provider_usage DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE worker_leases DROP COLUMN IF EXISTS tenant_id;

-- Restore original global unique keys only if values are unique across tenants.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM tasks GROUP BY idempotency_key HAVING count(*)>1) THEN
    RAISE EXCEPTION 'Rollback blocked: duplicate idempotency_key values exist across tenants.';
  END IF;
  IF EXISTS (SELECT 1 FROM agents GROUP BY provider,name HAVING count(*)>1) THEN
    RAISE EXCEPTION 'Rollback blocked: duplicate agent provider/name values exist across tenants.';
  END IF;
  IF EXISTS (SELECT 1 FROM tool_registry GROUP BY name HAVING count(*)>1) THEN
    RAISE EXCEPTION 'Rollback blocked: duplicate tool names exist across tenants.';
  END IF;
END $$;
ALTER TABLE tasks ADD CONSTRAINT tasks_idempotency_key_key UNIQUE(idempotency_key);
ALTER TABLE daily_reports ADD CONSTRAINT daily_reports_report_day_scope_department_key
  UNIQUE NULLS NOT DISTINCT(report_day,scope,department);
CREATE UNIQUE INDEX agents_provider_name_uidx ON agents(provider,name);
ALTER TABLE tool_registry ADD CONSTRAINT tool_registry_name_key UNIQUE(name);
ALTER TABLE tasks ADD CONSTRAINT tasks_assigned_agent_id_fkey
  FOREIGN KEY(assigned_agent_id) REFERENCES agents(id);

DROP TABLE IF EXISTS tenant_memberships;
DROP TABLE IF EXISTS tenants;
COMMIT;
