# NEXORA AI — Autonomous Company Production Blueprint

## Safety boundary
All work is staged on \`repair/nexora-full-repair-20261217\`. Never push to main, promote Production, provision a paid service, or send public posts without explicit approval. The discovery target is up to 100 candidates/day; it is not an instruction to activate 100 tools. Every integration remains pending until verified, sandbox-tested, within cost/quota policy, HTTPS host-allowlisted, and separately approved by an administrator. The default allowlist is empty (fail closed).

## Current runtime truth
The existing Agent Engine is request-driven and uses SQLite plus the current provider registry. It is not a persistent always-on worker. The PostgreSQL schema and queue adapter in this branch are implementation building blocks; they are not connected to a live database until a PG driver, DATABASE_URL, network policy, migration, backup policy, and integration tests are approved and configured. Vercel Cron can invoke a protected endpoint, but Cron alone is not a durable worker. A continuously running worker needs a supported process host or queue consumer. Do not claim jobs ran unless the worker recorded a completion event.

## Architecture and contracts
Manager -> Planner -> department agent -> QA -> Delivery -> Accountant. All handoffs use CompanyTaskContract in server/agents/contracts.ts. A task must have an owner, department, kind, idempotency key, bounded priority, max attempts, and a checkpoint. Result objects include artifact references and evidence. Agent roles: management, planning, HR, accounting, research, writing, image, video, website, app, files, delivery, QA. The current providerRegistry is the text/model gateway; actual image/video renderers and platform delivery connectors must be separately implemented and tested.

## PostgreSQL migration
Apply server/db/postgres/schema.sql to a dedicated PostgreSQL database only after explicit approval. Required secrets: DATABASE_URL (pooled URL for server requests), DATABASE_DIRECT_URL (migration/admin connection if provider requires it). Do not store secrets in Git. Restrict DB network access, enforce TLS, enable backups/PITR where available, and use least-privilege roles. Migration sequence: provision -> backup current data -> apply schema -> seed agents -> dual-write in a test environment -> compare counts -> switch Preview -> verify sessions/tasks -> retain rollback path. Current auth/session storage remains SQLite until separately migrated; switching only tasks does not make the whole app production-durable.

## Queue and worker
Use transactions with SELECT ... FOR UPDATE SKIP LOCKED to claim tasks. Leases expire after 90 seconds. Save checkpoints after each external step. Use idempotency keys for every task and outbound action. Retry only transient failures with exponential backoff and jitter; validation, permission, billing, and invalid-credential failures go directly to terminal failure or operator review. Max attempts 3 by default, max 8 by policy. On terminal failure, write dead_letter_queue and audit_logs. A worker must heartbeat, stop accepting new tasks on shutdown, and commit results only if it still owns the lease. Never execute generated code on the API process; use an isolated sandbox with no secrets and strict CPU/memory/time/network limits.

## HR lifecycle
Discover up to 100 candidates/day in total from approved vendor directories and curated catalogs. The default budget reserves up to 60 slots for senior-agent benchmarks first; the remaining slots (up to 40) are available to general tool discovery. The 01:00 `tool_discovery` handler may call both `discoverTools()` and the optional `discoverSeniorAgents()` hook; both must share the `hr_daily_discovery` database counter to prevent exceeding the cap. Do not crawl arbitrary URLs or call candidate APIs before URL allowlisting and SSRF validation. Verify HTTPS, documentation, provider identity, scopes, data handling, pricing and rate limits. Run a synthetic sandbox test with test credentials and a strict budget. Evaluate quality, latency, uptime, cost, quota and safety. Approval remains manual. The approval function enforces passed verify/test/evaluate, remaining quota and cost cap. For replacements, deploy a tested agent at 10% canary, compare quality/error/cost over a defined sample, then gradually raise traffic. Roll back immediately on security incidents, quota exhaustion, or error thresholds. Retain audit logs; do not bulk-delete workers or their task history.

## Senior / High-Speed Talent Recruiter
`server/agents/seniorAgentRecruiter.ts` ranks candidate integrations on a reproducible benchmark: quality 35%, p95 latency/speed 25%, uptime multiplied by failure-free reliability 20%, cost-per-success 10%, and verified security 10%. A candidate needs at least 20 samples, a passing isolated test, security pass, p95 <= 5s, uptime >= 99%, failure rate <= 2%, quota remaining, and the policy score threshold. Senior tier additionally requires score >= 0.92 and speed score >= 0.85. Discovery shares the database-enforced 100-candidate/day cap with other HR discovery. Candidates are persisted in `agents` as `candidate`, never auto-activated; admin approval moves them only to `testing`, followed by reviewed canary and measurable rollback gates. The catalog adapter is intentionally an interface: connect only approved provider directories and sandbox runners; no unverified crawler or arbitrary endpoint calls are included.

## Night schedule
The scheduler exposes jobs and UTC cron expressions in server/agents/nightlyScheduler.ts. Convert schedule to desired timezone before configuring host Cron. For Pakistan Standard Time (UTC+5), local 00:00 corresponds to UTC 19:00 on the previous day; local 06:00 corresponds to UTC 01:00. Schedule each job separately with a shared-secret header, idempotency key, and DB advisory lock. 12:00 queue sweep; 12:15 health; 01:00 discovery; 02:00 production task processing; 03:00 retry sweep; 04:00 HR evaluation; 05:00 report preparation; 06:00 report finalization. Vercel Cron invocations must remain short; dispatch bounded batches to a durable worker rather than trying to run six hours in one function.

## Reporting
Only aggregate completed records from tasks, agents, provider_usage, tool_registry and delivery receipts. Missing metrics are null / "not connected", never zero or fabricated. Engagement metrics require verified platform analytics access. Store company and department snapshots in daily_reports with evidence references. reporting.ts renders escaped HTML and short WhatsApp text. Implement ReportSender with an approved email provider (SMTP/Resend/etc.) and WhatsApp Business Cloud API or approved BSP. Required WhatsApp fields include business phone number ID, access token, recipient opt-in and approved template where policy requires it. Keep tokens in host secrets, not code. No outbound sender is configured in this branch.

## API contract
- POST /api/agents/tasks — authenticated task creation; enforce daily budget and input validation.
- GET /api/agents/tasks — caller's tasks only.
- GET /api/agents/tasks/:id — caller's task and events only.
- POST /api/agents/dispatch — bounded request-driven dispatch.
- GET /api/agents/hr/status — admin only.
- GET /api/agents/hr/audit — admin only.
- Internal scheduled jobs must use a separate secret and an allowlisted job name; do not expose admin routes to public cron.

## Validation gates
1. \`npm ci\`
2. \`npm run lint\`
3. \`npm test\`
4. \`npm run build\`
5. Apply SQL to an ephemeral PostgreSQL test database; run migrations twice to prove idempotency.
6. Concurrent claim test: N workers must never receive the same task.
7. Lease expiry/recovery, retry backoff, dead-letter and checkpoint tests.
8. HR test: failed verify, failed test, over-budget, no quota, unapproved, approval, canary and rollback.
9. Report test: no source rows -> no report; missing analytics -> null; HTML escaping; recipient not configured -> NOT SENT.
10. Preview E2E and mobile browser test. Production remains unchanged until explicit approval.

## Git operations
Use branch \`repair/nexora-full-repair-20261217\`. Commit changes there only. Verify the branch head before update; use fast-forward compare-and-swap. Review CI and Preview. No Main merge or Production promotion is part of this work.
