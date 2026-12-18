# NEXORA AI — Autonomous Night Shift Implementation Pack

**Target branch:** `repair/nexora-full-repair-20261217`  
**Safety:** no Main/Production changes, no database provisioning, no paid service activation, no Vercel deployment.

## 1. What is implemented in this branch

- `server/db/postgres/pool.ts`: lazy PostgreSQL pool adapter compatible with the `PgPool` interface in `server/agents/postgresQueue.ts`. It validates pool settings, does not print credentials, and exposes graceful shutdown.
- `server/db/postgres/migrate.ts`: checksummed, advisory-locked, transactional initial migration runner. It refuses to silently re-run a changed applied migration.
- `server/agents/postgresQueue.ts`: enqueue/claim/checkpoint/complete/fail plus lease renewal and expired-lease recovery.
- `server/workers/queueWorker.ts`: task processing with initial/final checkpoints, lease heartbeat, completion and retry/DLQ failure handling.
- `server/workers/workerRuntime.ts`: persistent polling loop, bounded concurrency, stale lease recovery, worker heartbeat and graceful stop.
- `server/agents/nightOpsAdapter.ts`: PostgreSQL advisory locks, health check, queue sweep, senior recruiter integration and injected service adapters.
- `server/agents/hrLifecycle.ts`: stricter Canary and rollback identity/state checks.
- `server/tests/agent-company.test.ts`: senior approval, Canary, rollback, invalid state and transaction failure tests.
- `server/tests/postgres.integration.test.ts`: opt-in real PostgreSQL 15+ migration and queue integration test; skipped unless `TEST_DATABASE_URL` is set.
- `server/reports/autonomousTemplates.ts`: evidence-first central and department JSON/Text/HTML templates for Video, Image, Web, App, Writing, Delivery, HR and Accounting.
- `.env.example`: documented optional PostgreSQL and Worker settings.

## 2. Required package dependency (not yet installed)

The current `package.json` and `package-lock.json` do **not** contain `pg`. The pool imports it lazily so the existing SQLite app can still build without PostgreSQL enabled. Before using PostgreSQL mode, install the driver on the Repair branch and commit both manifest files:

```bash
npm install pg
```

This is an ordinary open-source package install, not a paid database or service. It must update both `package.json` and `package-lock.json`. Do not add only the package.json line because CI uses `npm ci`.

## 3. Environment variables

Set these only in a local test environment or in an approved worker host. Do not commit real secrets.

```env
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/nexora_test
PG_POOL_MAX=5
PG_IDLE_TIMEOUT_MS=30000
PG_CONNECTION_TIMEOUT_MS=10000
PG_SSL=true

NEXORA_WORKER_ID=nexora-worker-01
NEXORA_WORKER_CONCURRENCY=2
NEXORA_WORKER_POLL_MS=3000
NEXORA_CRON_SECRET=replace-with-a-long-random-secret

# Do not enable provider execution until provider, cost and quota policy is wired.
NEXORA_WORKER_EXECUTION_ENABLED=false
```

- `DATABASE_URL` is mandatory only when PostgreSQL mode is started.
- `PG_SSL=true` uses certificate verification; do not disable certificate validation to hide TLS errors.
- `PG_POOL_MAX` is capped at 30; idle and connection timeouts are validated.
- Never log the URL or password.
- PostgreSQL 15+ is required because the schema uses `UNIQUE NULLS NOT DISTINCT`.

## 4. Local/test database setup and migration

Use a **dedicated disposable test database**. Do not point these commands at Production or a database containing important data.

Check server version:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "SELECT version();"
```

Run the versioned migration:

```npx tsx server/db/postgres/migrate.ts
```

Run it a second time. The expected output is `skipped: ["001_initial_schema"]`, not a second schema application.

Verify core tables:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "SELECT to_regclass('public.agents'), to_regclass('public.tasks'), to_regclass('public.dead_letter_queue'), to_regclass('public.worker_leases'), to_regclass('public.audit_logs'), to_regclass('public.daily_reports'), to_regclass('public.schema_migrations');"
```

Check migration history:

```bash
psql "$DATABASE_URL" -c "SELECT version,name,checksum,applied_at FROM schema_migrations ORDER BY version;"
```

The migration runner:
1. acquires a PostgreSQL advisory lock;
2. creates `schema_migrations`;
3. compares the SHA-256 checksum if the version was already applied;
4. applies the schema inside a transaction after removing only the schema file's outer BEGIN/COMMIT;
5. records version/name/checksum in the same transaction;
6. releases the advisory lock.

Never edit an already-applied migration. Add a new numbered migration instead.

## 5. Queue integration tests

Set a test-only connection string. The test runner will run migrations and create/delete rows with unique idempotency keys:

```bash
TEST_DATABASE_URL="$DATABASE_URL" TEST_PG_SSL=true npm test
```

Without `TEST_DATABASE_URL`, the PostgreSQL integration test is skipped and reports why. It does not silently claim PostgreSQL was tested.

Checklist:
- [ ] PostgreSQL version is 15 or newer.
- [ ] Migration runs once and is skipped on the second run.
- [ ] A repeated idempotency key returns the same task ID.
- [ ] Two workers cannot claim the same task (also run a two-connection concurrency test before production).
- [ ] Checkpoint succeeds only for the current lease owner.
- [ ] Completion changes state to succeeded and clears the lease.
- [ ] A final failed attempt creates exactly one DLQ record.
- [ ] Expired leases are recovered and audited.
- [ ] Worker shutdown stops new claims and closes the pool.

## 6. Worker runtime contract

`startWorker(pool, handlers, options)` runs the durable polling loop. Supply:
- one unique worker ID per process;
- bounded concurrency (1–16);
- lease duration longer than the expected heartbeat interval;
- task handlers for the kinds that are actually connected and approved.

The worker performs:
1. claim via `FOR UPDATE SKIP LOCKED`;
2. write a started checkpoint;
3. run the registered handler;
4. renew the lease periodically;
5. allow handler checkpoints;
6. write a ready-to-complete checkpoint;
7. complete or schedule retry / DLQ on failure;
8. recover expired leases on a periodic sweep.

The runtime is deliberately adapter-based. It does not invent provider handlers for Image/Video/Website/App or make provider calls just because a task exists. A real handler must be registered for each capability, with provider allowlist, benchmark, cost/quota enforcement, idempotency, and output verification. No provider execution is enabled by default.

## 7. NightOps and 12 AM–6 AM Pakistan schedule

`createNightOps({pool, seniorCatalog, ...services})` connects the scheduler to PostgreSQL. It uses session-level advisory locks held on a dedicated client until `releaseLock`. The catalog and remaining department/report services are injected explicitly; they must be real adapters, not mock data.

| Pakistan time | UTC cron | Job |
|---|---:|---|
| 12:00 AM | 19:00 previous day | Queue sweep / expired lease recovery |
| 12:15 AM | 19:15 previous day | Database health check |
| 1:00 AM | 20:00 | Senior discovery first, then general tool discovery |
| 2:00 AM | 21:00 | Approved production work handlers |
| 3:00 AM | 22:00 | Retry and DLQ review |
| 4:00 AM | 23:00 | HR review |
| 5:00 AM | 00:00 | Prepare company and department reports |
| 6:00 AM | 01:00 | Finalize reports |

The matching example cron file is `ops/nexora-cron.example`. It is an example only. The current cron HTTP route also requires `configureNightOps(createNightOps(...))` at application startup; the route must not be treated as live until this wiring is completed and tested. A serverless function is not a persistent Worker.

## 8. Senior candidate lifecycle test matrix

`server/tests/agent-company.test.ts` covers these cases:

### approveSeniorCandidate
- eligible candidate moves candidate → testing;
- candidate does not become active;
- below-threshold / non-senior / wrong-state candidate is rejected;
- audit event is written;
- transaction rolls back on database failure;
- admin identity must come from authenticated admin middleware when exposed as an API route.

### canaryReplace
- valid testing replacement gets 1–25% canary traffic;
- old active agent retains the remainder;
- 0%, >25%, non-integer percentage and identical IDs are rejected;
- missing agent or old agent not active is rejected;
- candidate not in testing is rejected;
- database failure between updates rolls back both changes;
- audit event is written in the same transaction.

### rollbackCanary
- old agent returns to 100% traffic;
- canary agent becomes quarantined with 0% traffic;
- empty reason, identical IDs, missing IDs and invalid states are rejected;
- audit failure rolls back the transaction;
- rollback is idempotency-safe only if a separate explicit already-rolled-back response is added; current service rejects non-canary state.

Before live replacement, add measured canary comparison windows (quality, P95 latency, failure rate, quota, cost-per-success) and an automatic rollback threshold. The current service changes traffic state; it does not yet autonomously prove canary quality over time.

## 9. Evidence-first company and department reports

Use `server/reports/autonomousTemplates.ts`:
- `buildAutonomousDailyReport()`
- `renderAutonomousJson()`
- `renderAutonomousText()`
- `renderAutonomousHtml()`

The report contains:
- company status and human summary;
- completed and blocked work;
- cost and quota status;
- department snapshots for Video, Image, Web (stored as `website`), App, Writing, Delivery, HR and Accounting;
- technical files, APIs, limitations, tests and evidence sources.

Unknown values must be represented as `null` with status `NOT_MEASURED`, `NOT_CONNECTED`, or `BLOCKED`. Do not convert unknown likes/views, outputs, cost, quota or delivery status to zero. Zero is valid only when a database query measured an actual zero.

### Example metric representation

```json
{
  "value": null,
  "unit": "views",
  "status": "NOT_CONNECTED",
  "source": "No social analytics connector is configured"
}
```

### Department coverage

| Department | What can be reported | What stays unavailable until connected |
|---|---|---|
| Video | tasks, generated output records, provider cost/quota | actual render success, public views/likes |
| Image | tasks, verified image artifacts, provider cost/quota | external engagement |
| Web | build tasks, test/deployment evidence | live deployment unless verified |
| App | code/build/test records | store release unless connected |
| Writing | drafts, reviews, approved documents | delivery/open rates unless provider supplies them |
| Delivery | queue deliveries, verified receipts | email/WhatsApp if no sender is connected |
| HR | candidates, approvals, benchmark, Canary and rollback | actual hires unless audit-confirmed |
| Accounting | provider_usage and invoices when imported | unknown spend must remain null |

## 10. Current blockers — do not misrepresent

- PostgreSQL is not provisioned or connected.
- The `pg` runtime package is not in package.json/package-lock.json yet.
- Migration and queue integration tests have not been run against a real PostgreSQL 15+ database.
- The Worker runtime is implemented as a reusable process library; concrete provider task handlers and a managed always-on host are not configured.
- NightOps requires real catalog/sandbox/report adapters and startup wiring.
- The internal cron route is not active until NightOps is configured.
- Candidate discovery still needs an approved real catalog source and a sandbox that blocks DNS rebinding/private IPs, redirects, unbounded execution, and secret exfiltration.
- Canary automatic health-window comparison and automatic promotion/retirement are not complete.
- Email/WhatsApp delivery and social analytics are not connected.

No new Vercel deployment is required for local integration testing. Do not attempt one during the rate-limit window.
