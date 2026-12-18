# NEXORA AI — Database and Worker Rollback Runbook

## Safety rules
- Never run rollback against Production without explicit owner approval.
- Stop all workers and posting schedulers first.
- Take and verify a PostgreSQL backup before any schema change.
- Record the current branch commit and migration checksums.
- Keep Email and WhatsApp reports disabled during rollback.

## Apply migrations on a disposable database
```bash
export DATABASE_URL="postgresql://USER:PASSWORD@localhost:5432/nexora_test_temp"
export TEST_DATABASE_URL="$DATABASE_URL"
export PG_SSL=false
psql "$DATABASE_URL" -c "SHOW server_version;"
npx tsx server/db/postgres/migrate.ts
npm test
```

## Roll back multi-tenant schema
```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f migrations/001_multi_tenant_rls.down.sql
```
The down migration intentionally aborts if tenant-specific values would collide when restoring global unique constraints. Resolve those collisions by exporting and reconciling the records; never delete data merely to make rollback pass.

## Application rollback
1. Disable persistent worker startup.
2. Restore the previously verified application commit on the repair branch.
3. Keep the database migration rollback separate from application rollback.
4. Run `npm ci && npm run lint && npm run build && npm test`.
5. Verify `/api/health`, tenant A/B read and write denial, queue lease recovery, and audit trail.

## Failure recovery
- A failed migration transaction should roll back automatically; inspect `schema_migrations` and PostgreSQL logs before retrying.
- A migration checksum mismatch requires a new forward migration, not editing an applied migration.
- If the DB is unavailable, workers must stop claiming tasks and must not fall back to SQLite for tenant-owned data.
- Social posts remain pending/approved; do not retry a post unless its idempotency key and platform state are verified.
