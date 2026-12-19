-- Rollback for 010_tenant_control_plane.sql.
-- Restores the original tenant-only visibility policy.
BEGIN;

DROP POLICY IF EXISTS tenant_isolation ON tenants;
CREATE POLICY tenant_isolation ON tenants
  USING (id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

COMMIT;
