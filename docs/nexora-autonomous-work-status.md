# NEXORA AI — PostgreSQL Auth migration status

Branch: `gemini/nexora-step-by-step`
Baseline: `6cab67f7991ae38e0b325f6e108c5898e67a052e`
Verified code commit: `5e55af492641740f867ff7feebcfe08e3495a5e1`

## This session — items 2, 3 and 4

### Item 0002 — PostgreSQL repository/service layer
- Added `server/db/postgres/authRepository.ts` for users, sessions and admin_config.
- User registration plus default-tenant membership plus first session now commit atomically.
- User role/status updates and deletion use transactions and transaction-local RLS context.
- Password hashes retain the existing salted scrypt format; session tokens are opaque and stored as HMAC-SHA256 hashes.
- Added `server/db/migrateLegacyAuth.ts`, dry-run by default. Apply mode copies users, compatible sessions and only `admin_passcode_hash`; it excludes SQLite's session secret and unrelated config.
- Session transfer is conservative: set `LEGACY_SESSION_SECRET` only in the secret manager when it is exactly the secret used by the old SQLite deployment. Otherwise existing sessions are skipped rather than silently invalidated.
- Status: implementation and disposable-PostgreSQL integration coverage PASS in CI.

### Item 0003 — asynchronous PostgreSQL Auth middleware
- `attachAuth` now resolves sessions asynchronously from PostgreSQL whenever `DATABASE_URL` is configured.
- PostgreSQL errors fail closed with generic 503; no SQLite fallback occurs in PostgreSQL mode.
- Bearer and HttpOnly cookie parsing retained; expired and disabled sessions are rejected.
- Usage audit writes use transaction-local worker control and tenant scope to satisfy RLS, and do not log secrets, request bodies or IP addresses.
- Status: PostgreSQL session middleware and audit path implemented. Distributed Auth brute-force limiting and AI daily quota storage remain SQLite/in-memory compatibility work, so this is not a complete application-wide data cutover.

### Item 0004 — PostgreSQL Auth routes
- PostgreSQL-first handlers cover register, login, logout, me, admin-status, claim-admin and ws-ticket.
- Registration is atomic and assigns the default tenant membership.
- Admin promotion updates the user and tenant membership in one RLS-aware transaction.
- The legacy Google endpoint trusted client-supplied identity fields. PostgreSQL mode intentionally returns 501 until server-side Google credential verification is implemented; this blocks the unsafe legacy behavior.
- SQLite handlers remain as compatibility fallback only when `DATABASE_URL` is absent.
- Status: core email/password Auth routes implemented; Google sign-in remains BLOCKED pending verified credential integration.

## Verification
- GitHub Actions run `50476286373` for commit `5e55af492641740f867ff7feebcfe08e3495a5e1`: SUCCESS.
- `npm ci`: PASS.
- PostgreSQL 15 disposable migrations, including migrations 009 and 010: PASS.
- `npm test`: PASS.
- `npm run lint` (TypeScript no-emit check): PASS.
- `npm run build`: PASS.
- Latest branch verification confirms the PostgreSQL migration, complete test suite, TypeScript check and production build all succeeded in one CI run.
- Mock tests cover password hashing, session hashing, parameterized repository queries, user privacy and session persistence simulation.
- Disposable PostgreSQL integration tests cover repository registration/session creation, password verification, role updates under RLS, disabled-session rejection, transaction rollback, admin_config CRUD and deletion.
- Real production database access and production migration: `PENDING_LIVE_DB`. No production database was accessed.

## Remaining work / blockers
1. Google sign-in needs server-side ID-token verification and end-to-end provider tests.
2. Distributed Auth brute-force protection is not yet backed by PostgreSQL.
3. AI quota reads/writes and remaining SQLite-dependent application stores still need migration before SQLite can be retired.
4. Real DB restart, migration rehearsal and production cutover require an approved disposable/production database and operator-controlled secrets.
5. Frontend expired-session/logout and full browser/mobile Auth flows still need end-to-end verification.

## Safety
- Changes confined to `gemini/nexora-step-by-step`; branch is ahead of baseline and not behind it.
- No main/locked branch changes, merge, Vercel deployment, webhook or live publishing.
- CI workflow has no deploy step and cancels superseded verification runs.
- Vercel `build-rate-limit` checks are external preview/build-limit statuses, not evidence of a deployment.
