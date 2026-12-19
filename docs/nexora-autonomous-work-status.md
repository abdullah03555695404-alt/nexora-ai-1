# NEXORA AI engineering status (branch-only)

Branch: `gemini/nexora-step-by-step`

## Implemented in this change
- PostgreSQL Auth repository abstraction for user/session/admin-config CRUD and password/session helpers.
- Separate asynchronous PostgreSQL auth middleware adapter; it is not wired into the live app yet.
- Input validation, redaction, environment validation, and bounded transient retry helpers.
- Mock unit tests for the above helpers.
- Auth schema rollback SQL and migration/incident runbook.

## Deliberately not cut over
The existing `server.ts` and multiple routes still import the synchronous SQLite-backed `server/middleware/auth.ts` and `server/db/sqlite.ts`. Replacing these centrally without migrating all consumers would break request handling and non-auth data access. The PostgreSQL middleware therefore remains an adapter until the route dependency graph and usage/quota storage are migrated. No SQLite data or tables are removed.

## Test classification
- Mock tests: authored; execution status must be confirmed by CI/local Node runtime.
- PostgreSQL migration, real CRUD, and restart persistence: `PENDING_LIVE_DB`.
- Full app lint/build and end-to-end route checks: `NOT RUN` in this connector-only session.
- No deployment, webhook, or publishing operation is part of this work.
