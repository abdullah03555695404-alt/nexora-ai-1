-- 010_tenant_control_plane.sql
-- Permit explicit server control-plane operations to resolve tenant metadata.
-- The flag is transaction-local and must only be set by trusted server code.
BEGIN;

DROP POLICY IF EXISTS tenant_isolation ON tenants;
CREATE POLICY tenant_isolation ON tenants
  USING (
    id = NULLIF(current_setting('app.tenant_id',true),'')::uuid
    OR current_setting('app.worker_control',true)='true'
  )
  WITH CHECK (
    id = NULLIF(current_setting('app.tenant_id',true),'')::uuid
    OR current_setting('app.worker_control',true)='true'
  );

COMMIT;
