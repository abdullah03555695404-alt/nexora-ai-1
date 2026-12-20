# NEXORA AI Sprint Log

**Target branch:** `gemini/nexora-step-by-step`  
**Scope:** branch-safe backend hardening, OAuth, social adapters, worker lifecycle, media contracts and CI verification.  
**Safety:** no `main` edits, no production deployment, no payment activation, and no real API credentials added.

## Files created

### Tests (written before their corresponding new modules)
- `server/tests/postgresQueue.integration.test.ts` — enqueue idempotency, tenant validation, claim, leases, retry, DLQ and recovery.
- `server/tests/facebookOAuthConfig.test.ts` — missing configuration, key length, redirect URL and Graph API version.
- `server/tests/socialAdapters.test.ts` — multi-platform mock adapters, rate-limit retry/backoff, invalid receipts and cancellation.
- `server/tests/readiness.test.ts` — database/worker/adapter readiness contract.
- `server/tests/companyOrchestrator.test.ts` — durable task planning, idempotency and invalid plan handling.
- `server/tests/mediaContracts.test.ts` — resolution, duration, aspect ratio, thumbnail and caption validation.
- `server/tests/playStoreMetadata.test.ts` — version code/name, changelog and policy-safe metadata.
- `server/tests/socialWorkflow.e2e.test.ts` — mock task → agent → encrypted OAuth-token verification → approved social schedule → status update.
- `server/tests/rateLimit.test.ts` — scoped sliding-window fallback and retry-after calculations.
- `server/tests/postgres-distributed-rate-limit.test.ts` — two independent middleware instances share one PostgreSQL quota under 40 concurrent requests.
- `server/tests/auditLog.test.ts` — recursive secret/PII redaction and structured audit records.
- `server/tests/agentControl.test.ts` — pause/resume/stop state and shutdown-safe waiters.

### Implementations and integrations
- `server/agents/queueRetryPolicy.ts` — bounded exponential retry, jitter, DLQ decision and safe error sanitization.
- `server/agents/postgresQueue.ts` — queue audit event, retry policy and validated expired-lease batch handling.
- `server/agents/companyOrchestrator.ts` — safe JSON plan parsing and idempotency-key validation.
- `server/social/facebookOAuthConfig.ts` — fail-closed environment configuration resolver.
- `server/social/oauthSecurity.ts` — AES-256-GCM token encryption and opaque encrypted OAuth state.
- `server/social/facebookOAuth.ts` — validated config integration and OAuth lifecycle audit events.
- `server/social/socialAdapters.ts` — deterministic mock adapters and bounded retry runner.
- `server/social/socialPosting.ts` — social lifecycle audit events and scheduling/publishing integration.
- `server/monitoring/readiness.ts` — readiness snapshot contract.
- `server/routes/healthRoutes.ts` — `/ready` endpoint with queue depth and configured adapter reporting.
- `server/agents/mockSocialWorkflow.ts` — database-backed mock E2E workflow, with no external publish call.
- `server/media/mediaContracts.ts` — media metadata validation.
- `server/media/mediaConnectors.ts` — metadata contract enforced before storage.
- `server/release/playStoreMetadata.ts` — offline Play Store release metadata validation.
- `server/middleware/rateLimit.ts` — per-scope sliding-window fallback plus shared PostgreSQL fixed-window counters and HTTP 429 middleware.
- `server/routes/socialRoutes.ts` — rate limiting for social post creation and scheduling.
- `server/routes/autonomousRoutes.ts` — rate limiting for task submissions.
- `server/monitoring/auditLog.ts` — structured audit records with token/password/PII redaction.
- `server/workers/workerRuntime.ts` — safe pause/resume/stop control wired to the fair-tenant worker.
- `server/agents/agentControl.ts` — worker execution control state machine.

## Existing modules used by this sprint
- `server/agents/taskApiContract.ts`
- `server/agents/agentLifecycle.ts`
- `server/workers/queueWorker.ts`
- `server/social/socialPublishing.ts`
- `server/routes/autonomousRoutes.ts`

## Test matrix

| Area | Automated coverage | Current status |
|---|---|---|
| Queue / retry / DLQ | Unit + fake PostgreSQL contract tests | CI PASS — latest Repair CI and Branch Verification |
| Company orchestrator | Planner and idempotency contract tests | CI PASS — latest Repair CI and Branch Verification |
| OAuth | AES-GCM token/state tests + env config tests | CI PASS — latest Repair CI and Branch Verification |
| Social | Receipt/schedule tests + multi-platform mock adapter tests | CI PASS — latest Repair CI and Branch Verification |
| Agent lifecycle | Lifecycle and pause/resume unit tests | CI PASS — latest Repair CI and Branch Verification |
| Health/readiness | Snapshot unit tests; route is wired | CI PASS — latest Repair CI and Branch Verification |
| Media | Metadata contract unit tests | CI PASS — latest Repair CI and Branch Verification |
| Play Store | Offline metadata validation tests | CI PASS — latest Repair CI and Branch Verification |
| Security | Rate-limit and audit redaction tests | CI PASS — latest Repair CI and Branch Verification |
| E2E | Mock queue/OAuth/social scheduling workflow | CI PASS — latest Repair CI and Branch Verification |
| PostgreSQL migrations | Existing CI migration and rollback steps | CI PASS — latest Repair CI and Branch Verification |

## Commands to run

```bash
npm ci
npm run lint
npm run build
npm test
```

For PostgreSQL-backed tests and migrations, configure a disposable local PostgreSQL database first, then run:

```bash
npm run migrate:postgres
npm test
```

The CI workflow also creates an isolated non-superuser PostgreSQL role, applies migrations, runs `npm test`, and verifies migration rollback.

## Environment variable names

Names only; no values are stored in this repository:
- Database/worker: `DATABASE_URL`, `PG_SSL`, `NEXORA_WORKER_ENABLED`, `NEXORA_WORKER_ID`, `NEXORA_WORKER_CONCURRENCY`, `NEXORA_WORKER_POLL_MS`
- AI providers: `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OLLAMA_BASE_URL`
- Facebook OAuth: `FB_APP_ID`, `FB_APP_SECRET`, `FB_PAGE_ID`, `PUBLIC_BASE_URL`, `FB_TOKEN_ENCRYPTION_KEY`, `FB_GRAPH_API_VERSION`
- Social gateway: `NEXORA_SOCIAL_GATEWAY_URL`, `NEXORA_SOCIAL_GATEWAY_API_KEY`
- Media/storage: `NEXORA_IMAGE_CONNECTORS`, `NEXORA_AUDIO_CONNECTORS`, `NEXORA_VIDEO_CONNECTORS`, `NEXORA_STORAGE_UPLOAD_URL`, `NEXORA_STORAGE_UPLOAD_API_KEY`
- Operations: `NEXORA_CRON_SECRET`, `NEXORA_ALERT_WEBHOOK_URL`

## Known boundaries and risks
- The task queue is PostgreSQL-backed; a separately hosted persistent worker is still required for continuous execution. Vercel request functions are not that worker.
- The pause/resume control is process-local. Durable task checkpoints and lease recovery protect interrupted work; pause state itself is not shared across worker replicas.
- Auth brute-force limits, AI minute/daily quotas, social post limits and autonomous task submission limits use atomic PostgreSQL counters in PostgreSQL mode. Process-local guards remain only for SQLite compatibility.
- Readiness now verifies live PostgreSQL worker leases (running state, unexpired lease and recent heartbeat). Provider adapter names remain configuration evidence only, not successful live provider connectivity.
- Social mock adapters and the E2E workflow do not publish externally. Actual platform OAuth credentials, permissions and provider verification remain manual.
- Media metadata is validated from provider-supplied metadata. No media upload or Play Store release was performed.
- No claim of 24/7 autonomous operation is made.

## Latest verification
- Commit `bf262d1b8c91a22580f8833b7ce6c60ec2553f14`: NEXORA Repair CI run `50623405053` PASS, including migrations 001–014, tests, build and full registered migration rollback.
- NEXORA Branch Verification run `50623404981` PASS, including migrations, tests, type check and build.
- Auth distributed rate-limit middleware test (40 concurrent attempts), shared API rate-limit test (40 concurrent requests across two middleware instances) and live worker-heartbeat readiness tests PASS.

## Recommended next milestone
Configure an owner-approved Google OAuth client and one persistent worker host in a disposable staging environment. Verify Google ID-token sign-in, worker heartbeat/restart/lease recovery and one mock social workflow. Do not enable paid provider services or real publishing without explicit approval.
