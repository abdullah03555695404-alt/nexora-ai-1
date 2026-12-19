# NEXORA Auth PostgreSQL Migration Runbook

## Safety boundary
- Work branch: `gemini/nexora-step-by-step`.
- Never merge, publish, deploy, or invoke a deployment webhook as part of this runbook.
- Never print connection strings, passwords, tokens, cookies, or provider credentials.
- PostgreSQL is the intended Auth store; SQLite remains active for existing application routes until the route/middleware cutover is separately verified.

## Migration
1. Take a verified database backup using the database operator's approved process.
2. Confirm the target is PostgreSQL 15+ and that the migration role has only required privileges.
3. Set `DATABASE_URL` in the runtime secret manager; do not paste it into chat or logs.
4. Run `npm run migrate:postgres` in a controlled maintenance window.
5. Verify migration versions and presence of `users`, `sessions`, and `admin_config`.
6. Run Auth integration tests with a disposable database through `TEST_DATABASE_URL`.

## Rollback
- Stop application writes and confirm a current backup exists.
- Review `migrations/009_auth_schema.down.sql`; it drops all three Auth tables and is destructive.
- Execute only against the intended database after explicit operator confirmation.
- Verify the tables are absent and restore from backup if needed.
- Do not automatically rollback on a transient connection failure.

## Incident / database outage
- Fail closed for authentication: do not silently authenticate from stale cache or fall back to a second writable identity store.
- Return a generic 503 response for unavailable Auth storage; do not expose driver errors.
- Keep queued jobs durable and resume only after PostgreSQL readiness is confirmed.
- Use bounded retries with exponential backoff and jitter for transient database operations; never retry validation, permission, or uniqueness errors.
- Record only error class, operation name, correlation ID, and retry count. Never log SQL parameters or credential material.

## Verification status
- Mock unit tests can run without a database.
- Migration, restart persistence, and real SQL integration checks remain `PENDING_LIVE_DB` until a disposable PostgreSQL 15+ database is provided.
- This document does not authorize deployment or production migration.
