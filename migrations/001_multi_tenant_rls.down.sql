-- 001_multi_tenant_rls.down.sql
-- Rollback removes tenant-specific new tables/data. Back up before running.
BEGIN;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'tenants','agents','tasks','tool_registry','daily_reports',
    'audit_logs','provider_usage','worker_leases','publications',
    'media_jobs','social_posts','spend_ledger'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I',t);
    EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY',t);
  END LOOP;
END $$;

DROP TABLE IF EXISTS media_jobs;
DROP TABLE IF EXISTS social_posts;
DROP TABLE IF EXISTS spend_ledger;
DROP TABLE IF EXISTS publications;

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
ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS audit_logs_tenant_fk;
ALTER TABLE provider_usage DROP CONSTRAINT IF EXISTS provider_usage_tenant_fk;
ALTER TABLE worker_leases DROP CONSTRAINT IF EXISTS worker_leases_tenant_fk;
ALTER TABLE worker_leases DROP CONSTRAINT IF EXISTS worker_leases_pkey;
ALTER TABLE worker_leases ADD CONSTRAINT worker_leases_pkey PRIMARY KEY(worker_id);

ALTER TABLE tasks DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE agents DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE tool_registry DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE daily_reports DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE audit_logs DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE provider_usage DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE worker_leases DROP COLUMN IF EXISTS tenant_id;

-- Restore original global uniqueness only if tenant-specific values are unique globally.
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
CREATE UNIQUE INDEX agents_provider_name_uidx ON agents(provider,name);
ALTER TABLE tool_registry ADD CONSTRAINT tool_registry_name_key UNIQUE(name);
DROP TABLE IF EXISTS tenants;
COMMIT;
