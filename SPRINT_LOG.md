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
- `server/tests/rateLimit.test.ts` — scoped sliding-window rate limits and retry-after calculations.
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
- `server/middleware/rateLimit.ts` — per-scope in-process sliding-window guard and HTTP 429 middleware.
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
| Queue / retry / DLQ | Unit + fake PostgreSQL contract tests | CI verification pending |
| Company orchestrator | Planner and idempotency contract tests | CI verification pending |
| OAuth | AES-GCM token/state tests + env config tests | CI verification pending |
| Social | Receipt/schedule tests + multi-platform mock adapter tests | CI verification pending |
| Agent lifecycle | Lifecycle and pause/resume unit tests | CI verification pending |
| Health/readiness | Snapshot unit tests; route is wired | CI verification pending |
| Media | Metadata contract unit tests | CI verification pending |
| Play Store | Offline metadata validation tests | CI verification pending |
| Security | Rate-limit and audit redaction tests | CI verification pending |
| E2E | Mock queue/OAuth/social scheduling workflow | CI verification pending |
| PostgreSQL migrations | Existing CI migration and rollback steps | CI verification pending |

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
- The rate limiter is process-local and is not a globally distributed quota across serverless replicas.
- Readiness reports configured provider adapters, not successful live provider connectivity. The worker field reports its enabled configuration, not a proven live heartbeat.
- Social mock adapters and the E2E workflow do not publish externally. Actual platform OAuth credentials, permissions and provider verification remain manual.
- Media metadata is validated from provider-supplied metadata. No media upload or Play Store release was performed.
- No claim of 24/7 autonomous operation is made.

## Recommended next milestone
Run the commands above and obtain a green PostgreSQL CI run on this branch. Then configure one approved OAuth provider and one persistent worker host in a preview/staging environment, and verify the full workflow with mock publishing before enabling any real platform adapter.
