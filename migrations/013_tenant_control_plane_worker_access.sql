-- 013_tenant_control_plane_worker_access.sql
-- Permit trusted backend control-plane transactions to resolve tenant records.
-- The application role must never expose app.worker_control to client input.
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
