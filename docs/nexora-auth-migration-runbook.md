# NEXORA Auth PostgreSQL Migration Runbook

## Safety boundary
- Work branch: `gemini/nexora-step-by-step`.
- Never merge, publish, deploy, or invoke a deployment webhook as part of this runbook.
- Never print connection strings, passwords, tokens, cookies, or provider credentials.
- PostgreSQL is authoritative for Auth when `DATABASE_URL` is configured. SQLite remains the compatibility store when PostgreSQL is not configured; other application data/quota stores are not yet fully migrated.

## Preflight and migration
1. Take a verified backup of the SQLite data directory and target PostgreSQL database using the approved operator process.
2. Confirm PostgreSQL 15+ and the required migration role privileges.
3. Store `DATABASE_URL` and `SESSION_SECRET` in the runtime secret manager; never paste them into chat or logs.
4. Run `npm run migrate:postgres` in a controlled maintenance window. This applies migrations 001–010.
5. Run `npm run migrate:legacy-auth` first without flags. This is a dry-run and reports counts only.
6. If preserving old sessions is required, set `LEGACY_SESSION_SECRET` in the secret manager to the exact secret used by the old SQLite deployment. Do not guess. If the exact legacy secret is unknown, allow existing sessions to be skipped and require users to sign in again.
7. Only after backup verification and an approved maintenance window, run `npm run migrate:legacy-auth -- --apply`. The operation is transactional. It copies users, compatible unexpired sessions, tenant memberships and only `admin_passcode_hash`; it does not copy the SQLite session secret or unrelated config values.
8. Verify imported counts and run Auth smoke tests before directing traffic to PostgreSQL.

## Rollback
- Stop application writes and confirm a current backup exists.
- Review `migrations/009_auth_schema.down.sql`; it drops the Auth tables and is destructive.
- Review `migrations/010_tenant_control_plane.down.sql`; it restores the original tenant-only visibility policy.
- Execute rollback scripts only against the intended database after explicit operator confirmation.
- Verify the intended schema and restore from backup if necessary.
- Do not automatically roll back on a transient connection failure.

## Incident / database outage
- Fail closed for authentication: do not silently authenticate from stale cache or fall back to a second writable identity store.
- Return a generic 503 response for unavailable Auth storage; do not expose driver errors.
- Keep queued jobs durable and resume only after PostgreSQL readiness is confirmed.
- Use bounded retries with exponential backoff and jitter for transient database operations; never retry validation, permission, or uniqueness errors.
- Record only error class, operation name, correlation ID, and retry count. Never log SQL parameters or credential material.

## Verification status
- Latest disposable PostgreSQL 15 CI run: PASS for migrations 001–010, test suite, TypeScript check and Vite build.
- Real production database migration, session continuity and restart checks remain `PENDING_LIVE_DB`.
- No production DB was accessed and no production migration or deployment was performed.
