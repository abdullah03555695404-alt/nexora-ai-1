# NEXORA AI — Phase 3 Full Project Audit

**Audit branch:** `audit/phase-3-full-project`  
**Base branch:** `gemini/nexora-step-by-step`  
**Base commit reviewed:** `85f04fea7d9fba8b75792177704349eb27cb687c`  
**Audit date:** 20 December 2026  
**Deployment policy:** No production deployment, no changes to `main`, no payment activation.

## Executive result

**Source and CI verification: PASS when the audit branch workflows complete. Production readiness: BLOCKED.**

The repository has a substantial React/Vite frontend, Express API, PostgreSQL multi-tenant task/queue backend, SQLite compatibility storage, specialist agents, media tools, social adapters, PWA configuration, and automated tests. The audit found and corrected one API-contract defect that prevented two specialist agent kinds from being submitted through the public task API.

A passing CI build does not mean the deployed service, durable user storage, external providers, persistent worker, social publishing, or mobile browser experience is live and verified.

## Areas reviewed

1. Repository structure, package scripts, TypeScript/Vite configuration and Vercel API dispatcher.
2. Server startup, Express middleware, error handling and environment configuration.
3. Authentication, session handling, CSRF checks, tenant ownership and admin routes.
4. AI provider registry, rate limiting, free-tier confirmation and media provider gates.
5. Agent task types, orchestration, worker runtime, queue leases and tenant boundaries.
6. PostgreSQL migrations, migration checksums, rollback workflow and SQLite compatibility storage.
7. Media, builder, website, workspace, social publishing, voice and PWA deployment documentation.

## Fixed during this audit

### Specialist task API mismatch

The specialist profile tests already covered `qa` and `writing`, but the public `/api/agents/tasks` route and the `TaskKind`/HR maps only accepted `research`, `code`, `image`, `website`, and `app`. As a result, QA and writing specialists could be selected internally but not submitted through that task API.

Changes on this audit branch:
- Added a single exported supported-task-kind list and runtime type guard.
- Added `qa` and `writing` to the `TaskKind` type.
- Mapped QA to the tester role/quality department and writing to the writer role/content department.
- Updated the authenticated agent task route to use the shared type guard.
- Added test-first coverage for accepted and rejected task kinds.
- Corrected README and in-app architecture wording so SQLite workspace storage is not described as durable cloud sync on Vercel.

## Findings still open

### P1 — User data persistence is not production-durable for several modules

On Vercel, `server/db/sqlite.ts` explicitly stores its database under `/tmp/nexora-data`. The workspace, App Builder, Website Builder, and media-generation history routes still read/write SQLite. PostgreSQL authentication and agent queue support do not automatically migrate these module records to PostgreSQL. Vercel temporary storage is not a durable multi-instance database.

**Required before production:** implement and test PostgreSQL/object-storage persistence for these modules, including ownership, migration, backup and restore. Until then, do not promise durable cloud sync or rely on these records surviving serverless instance replacement.

### P1 — Persistent agent execution is not activated

The worker is disabled by default and must run on a dedicated always-on host. The Gemini worker provider path remains fail-closed until the operator explicitly confirms an eligible free tier. No persistent worker host was provisioned or started in this audit.

**Required before live agent execution:** configure PostgreSQL on the worker host, apply migrations, verify the free-tier terms/quotas, obtain explicit operator authorization, and run worker health/lease/recovery tests on that host.

### P1 — Production database and recovery are not proven

CI validates PostgreSQL migrations and rollback in disposable test databases. This audit did not connect to a production database, apply live migrations, or perform a real backup/restore drill.

**Required before production:** provision PostgreSQL 15+, configure secrets, apply migrations, take a backup, and verify restore into an isolated database.

### P2 — Google sign-in is intentionally unavailable

The Google authentication route returns HTTP 501 until server-side Google credential verification is implemented. This is safer than trusting client-supplied Google identity, but Google OAuth is not a completed feature.

### P2 — Social publishing remains integration-dependent

Live social publishing requires platform credentials, approved permissions, a configured adapter, and owner approval. Facebook remains in development mode by default. No live social post was attempted or published.

### P2 — Mobile/PWA and voice need live-device verification

CI build success does not prove install prompts, offline behavior, audio/video permissions, WebSocket upgrades, or the mobile UI work on the user's Android device and target browser. These real-device checks were not run in this repository audit.

### P2 — External paid providers are optional, not verified free services

Image/video/background-removal adapters are marked as requiring provider keys and/or paid access in capabilities/configuration. No paid key was activated and no paid request was made. A provider key being configured must not be interpreted as proof of a free quota.

## Verification boundary

- Repository source changes are isolated to this audit branch.
- Automated verification must complete successfully on the audit commit before this audit branch is called CI-PASS.
- Production deployment: **NOT RUN**.
- Production database migration: **NOT RUN**.
- Live worker execution: **NOT RUN / BLOCKED**.
- Paid API activation or paid media generation: **NOT RUN**.
- Live social publishing: **NOT RUN**.
- Android real-device/PWA/voice acceptance: **NOT RUN**.
- Independent secret-scanning service: **NOT RUN**.

## Release decision

**NOT READY for full production launch.** The codebase and automated checks can pass while durable workspace storage, production database recovery, a persistent worker host, provider eligibility, and real-device acceptance remain open. Keep production deployment and paid provider activation disabled until those items are independently verified.
