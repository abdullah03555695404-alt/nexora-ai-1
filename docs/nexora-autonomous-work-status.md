# NEXORA AI — Auth migration session report

Branch: `gemini/nexora-step-by-step`
Baseline: `6cab67f7991ae38e0b325f6e108c5898e67a052e`

## Scope completed in this session

### Item 0002 — PostgreSQL repository/service layer
- Added `server/db/postgres/authRepository.ts`: user CRUD, session creation/lookup/revocation/expiry cleanup, admin_config CRUD.
- Added salted scrypt password hash/verify and HMAC-SHA256 session-token hashing.
- Added mock tests for password verification, safe public-user mapping, parameterized SQL, CRUD, cleanup and repository recreation/session persistence.
- Added `server/db/migrateLegacyAuth.ts`: explicit dry-run by default; `--apply` copies legacy users, compatible unexpired sessions and only `admin_passcode_hash`. It never copies the SQLite session secret or unknown config values. Session rows are copied only if configured PostgreSQL SESSION_SECRET matches the existing SQLite session secret.
- Status: implementation authored; runtime test result depends on current GitHub Actions run.

### Item 0003 — async PostgreSQL auth middleware
- Updated `server/middleware/auth.ts` so `attachAuth` is asynchronous and reads PostgreSQL sessions whenever DATABASE_URL is configured.
- PostgreSQL failure returns a generic 503 and does not fall back to SQLite, avoiding stale-session acceptance.
- Cookie and bearer-token parsing retained; expired/disabled sessions are rejected by repository query.
- Usage audit records go to PostgreSQL `audit_logs` in PostgreSQL mode without request bodies, tokens, cookies or IP addresses.
- Legacy SQLite helper exports and quota counting remain for compatibility; the AI quota subsystem has not yet been migrated. SQLite is therefore not safe to delete yet.
- Status: core session authentication migrated conditionally; full middleware/usage/quota cutover is partial.

### Item 0004 — PostgreSQL Auth routes
- Added PostgreSQL-first route handlers for `register`, `login`, `logout`, `me`, `admin-status`, `claim-admin`, and `ws-ticket`.
- Registration enforces validation and unique-email conflict handling; login preserves compatibility with existing password hashes.
- Admin bootstrap is atomic through PostgreSQL unique-key conflict handling.
- The legacy Google endpoint trusted client-supplied identity fields. PostgreSQL mode now returns 501 until server-side Google credential verification is implemented; this intentionally prevents account takeover.
- SQLite route handlers remain as a compatibility path only when DATABASE_URL is not configured.
- Status: PostgreSQL routes implemented; Google OAuth remains blocked pending verified credential integration and end-to-end tests.

## Verification
- Mock tests authored for repository CRUD, password/session helpers, session restart simulation, middleware fail-closed behavior and security helpers.
- PostgreSQL disposable CI workflow: `.github/workflows/nexora-branch-ci.yml` (no deploy step).
- First CI run failed at `npm ci` before tests because package.json overrides did not match the committed lockfile. Overrides were aligned to locked transitive versions; a subsequent run is queued/in progress. Do not mark tests PASS until the run completes.
- Real production database migration/session tests: `PENDING_LIVE_DB`.
- No production DB was accessed and no migration was applied to a real database.

## Remaining blockers
1. Confirm the latest CI run passes `npm ci`, migrations, tests, TypeScript check and build.
2. Configure the same pre-existing SESSION_SECRET in PostgreSQL runtime before migrating sessions; otherwise users must sign in again.
3. Implement server-side Google OAuth credential verification.
4. Migrate AI quota reads/writes and all remaining SQLite Auth consumers before deleting SQLite.
5. Run integration/restart tests against an approved disposable PostgreSQL database.

## Safety
- Changes confined to `gemini/nexora-step-by-step`.
- No main/locked branch changes or merges.
- No Vercel deploy, webhook, live publishing or production migration.
- No credential values included in source or logs.
- Vercel build-rate-limit statuses were not treated as deployment results.
