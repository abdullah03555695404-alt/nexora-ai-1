# NEXORA AI — Core Backend and PostgreSQL Status

Branch: `gemini/nexora-step-by-step`
Latest verified code commit: `bf262d1b8c91a22580f8833b7ce6c60ec2553f14`

## Verified implementation

### PostgreSQL Auth
- PostgreSQL-first registration, login, logout, session lookup, admin status and admin claim routes.
- Registration creates the user, default-tenant membership and initial session atomically.
- Sessions are opaque; only HMAC-SHA256 token hashes are stored.
- Passwords use salted scrypt hashes.
- PostgreSQL errors fail closed; no SQLite fallback is used when `DATABASE_URL` is configured.
- Google sign-in remains disabled until a server-verified Google ID token flow and matching frontend credential handoff are implemented.

### Distributed protection and AI quota
- Migration `011_distributed_auth_rate_limit` adds a shared PostgreSQL authentication-attempt counter.
- `rateLimitAuth` uses atomic PostgreSQL upserts in PostgreSQL mode and fails closed on database errors.
- `server/tests/postgres-auth-rate-limit.test.ts` exercises the actual middleware with 40 concurrent requests; exactly 15 are accepted and the rest receive HTTP 429.
- Migration `012_distributed_ai_quota` adds shared minute and daily AI quota counters.
- `rateLimitAi` uses atomic PostgreSQL minute/daily counters in PostgreSQL mode and fails closed if quota protection is unavailable.
- Migration `014_distributed_api_rate_limits` adds shared API counters. Social post creation/scheduling and autonomous task submission now use atomic PostgreSQL fixed-window counters in PostgreSQL mode; only SQLite/no-DATABASE_URL compatibility mode uses process-local memory.

### Queue and persistent worker
- PostgreSQL queue includes tenant-aware scheduling, retry policy with bounded exponential backoff and jitter, dead-letter handling, checkpoints and expired-lease recovery.
- The persistent worker runtime, heartbeat updates, tenant leases and graceful stop are implemented.
- A persistent worker host still must be provisioned and configured by the operator. Vercel serverless functions are not a persistent worker host.
- The worker is not claimed to run 24/7 until a real host is configured and live heartbeat/lease checks succeed.

### Readiness
- `/ready` now checks actual PostgreSQL `worker_leases` rows: running state, unexpired lease and a recent heartbeat.
- Merely setting `NEXORA_WORKER_ENABLED=true` no longer makes readiness report healthy.
- Readiness includes the active worker count, database state, queue depth and configured adapter names.
- Configured adapter names do not prove successful live provider connectivity.

### Migration rollback
- Repair CI applies migrations 001–014 to a disposable PostgreSQL 15 database.
- Rollback verification now runs registered down migrations in reverse dependency order, then checks that tenant, auth, OAuth, alert, distributed auth-rate-limit and AI-quota tables are absent.
- No production database was accessed.

## Latest verification

- Commit: `bf262d1b8c91a22580f8833b7ce6c60ec2553f14`
- NEXORA Repair CI run `50623405053`: SUCCESS — dependency install, lint, build, PostgreSQL migrations, unit/integration tests, complete migration rollback, artifact upload and cleanup.
- NEXORA Branch Verification (No Deploy) run `50623404981`: SUCCESS — migrations, tests, TypeScript check, build and cleanup.
- The concurrent Auth limiter test and live-worker readiness tests passed.
- No main-branch change, production deployment, payment activation or live provider publish was performed.

## Remaining blockers — not safely solvable by code-only changes

1. Google sign-in: implement server-side ID-token verification, frontend credential handoff and end-to-end tests; requires a valid Google OAuth client ID configured by the owner.
2. Real AI provider connectivity: requires approved provider credentials and a controlled test; do not spend or enable paid services without explicit approval.
3. Facebook/other real OAuth: requires owner-controlled developer app credentials, callback registration, permissions and provider approval. Mock adapters do not prove real publishing.
4. Persistent worker operation: requires a real non-serverless host, PostgreSQL connection and secret configuration; then verify live heartbeat, lease recovery and restart behavior.
5. Remaining SQLite-dependent application stores and full data cutover: inventory each store, migrate with data-preserving tests, rehearse backup/restore and only then retire SQLite.
6. Full browser/mobile Auth flows: verify registration, login, expiry, logout, re-login and CSRF behavior in real browsers/devices.
7. Generic social/task API rate limiting remains process-local and should be moved to a shared PostgreSQL limiter before horizontally scaling those routes.

## Safety boundaries

- All changes are confined to `gemini/nexora-step-by-step`.
- Do not merge to `main`, deploy Production, enable payments or add paid credentials without explicit owner approval.
- A green CI run verifies code against disposable PostgreSQL; it does not establish production readiness or external provider connectivity.
