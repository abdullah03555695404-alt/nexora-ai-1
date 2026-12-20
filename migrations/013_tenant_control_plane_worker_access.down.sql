-- Roll back migration 013 without changing the original tenant isolation contract.
BEGIN;

DROP POLICY IF EXISTS tenant_isolation ON tenants;
CREATE POLICY tenant_isolation ON tenants
  USING (id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

COMMIT;
