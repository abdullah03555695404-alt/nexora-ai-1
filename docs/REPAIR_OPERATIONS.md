# NEXORA AI — Repair Branch Operations

This branch is an isolated repair workspace. It does not deploy to Production.

## Install and lockfile
Run on Node.js 22:
```bash
npm install --package-lock-only --ignore-scripts
npm ci
npm run lint
npm run build
npm test
```
The Repair CI workflow regenerates `package-lock.json` and uploads it as the `nexora-generated-package-lock` artifact. If CI cannot update the repository, download that artifact, replace the tracked `package-lock.json`, then commit it on this branch:
```bash
git add package-lock.json
git commit -m "chore: sync npm lockfile"
git push origin repair/nexora-full-repair-20261217
```

## PostgreSQL
Use a dedicated PostgreSQL 15+ database only:
```bash
export DATABASE_URL="postgresql://USER:PASSWORD@localhost:5432/nexora_test_temp"
export TEST_DATABASE_URL="$DATABASE_URL"
export PG_SSL=false
npx tsx server/db/postgres/migrate.ts
npm test
```
Migration 002 assigns all pre-existing tenant-owned records to `legacy-default`. Existing application users are not automatically attached to that tenant. Each user must provision a tenant through `POST /api/tenant/provision` or be explicitly mapped by an administrator. Existing SQLite HR tasks can be copied non-destructively after provisioning:
```bash
NEXORA_MIGRATE_OWNER_ID="authenticated-user-id" npm run migrate:legacy-agent-tasks
```
The import uses the owner-to-tenant membership, an idempotency key per legacy task, and never deletes SQLite source rows.

## Persistent worker
The worker is disabled unless explicitly enabled on a persistent host:
```bash
NEXORA_WORKER_ENABLED=true
NEXORA_WORKER_ID=nexora-worker-01
NEXORA_WORKER_CONCURRENCY=2
NEXORA_GEMINI_FREE_TIER_CONFIRMED=true
npm run worker
``
A tenant must also have an explicitly configured positive daily token budget. The tenant owner can set a free-tier token allowance through `PATCH /api/tenant/budget` with `{"dailyTokenCap":10000,"maxConcurrency":2,"dailySpendCapMicros":0}`. New tenants default to zero spend and zero tokens. Paid spend is locked to zero in this route and Gemini failover to paid providers is disabled. Never set the free-tier confirmation flag unless the key/account is known to be on a free tier.

Do not start this worker in a Vercel serverless function. Vercel Production deployment is not part of this repair.

## Media
The media pipeline requires external trend, image, video, voice and policy/copyright adapters plus local `ffmpeg` and `ffprobe`. No external paid provider is activated by default. Missing adapters fail closed.

Supported export sizes:
- 9:16 — 1080 × 1920
- 16:9 — 1920 × 1080
- 1:1 — 1080 × 1080
- 4:5 — 1080 × 1350

## Social posting
Posts are tenant-scoped, idempotent and require manual confirmation. Platform publishing remains blocked until official OAuth/API adapters and credentials are configured and verified. The default adapters never publish.

## MCP, A2A and sandbox
MCP/A2A contracts validate message shape and tenant identity. The Docker sandbox requires a preloaded `node:22-alpine` image and a working Docker daemon. It uses `--pull=never` and `--network=none`; missing Docker is a hard failure, not an unsafe local fallback.

## Reports
Email and WhatsApp report hooks remain disabled by default. Enable only after approved provider adapters are configured and tested.
