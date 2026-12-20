# NEXORA AI — Deployment & Operations Guide

## 1. Deployment modes

NEXORA has two distinct runtime modes:

- **Web/API application:** Express serves the API and built Vite frontend. Vercel can run the serverless API dispatcher and static frontend, but serverless functions are not permanent workers.
- **Persistent worker:** PostgreSQL-backed task processing, lease recovery, scheduled jobs, and social publishing run in a separate long-lived Node.js process. Do not expect a Vercel request function to stay alive between requests.

Use PostgreSQL for durable multi-tenant tasks, distributed quotas/rate limits, OAuth token storage, social queues, worker leases, and audit history. Local SQLite is a compatibility/local-development store, not a shared database for serverless instances.

## 2. Required environment configuration

Set secrets in the hosting provider's secret manager. Never commit .env, database credentials, API keys, OAuth secrets, or encryption keys.

Core application:
- GEMINI_API_KEY: server-side Gemini key. Persistent task-worker execution remains blocked unless NEXORA_GEMINI_FREE_TIER_CONFIRMED=true. Only set that flag after checking current provider billing and quota conditions.
- SESSION_SECRET: strong random secret for stable sessions.
- ADMIN_PASSCODE: optional first-run administrator passcode; protect it as a secret.
- APP_URL and NEXORA_PUBLIC_URL: public HTTPS application origin where required.
- DATABASE_URL: PostgreSQL connection string for durable features.
- PG_SSL: enable TLS when required by the database host.

Worker:
- NEXORA_WORKER_ENABLED=true only on the dedicated persistent worker host.
- NEXORA_WORKER_ID: unique worker identifier.
- NEXORA_WORKER_CONCURRENCY: integer from 1 to 16; start conservatively.
- NEXORA_WORKER_POLL_MS: polling interval in milliseconds.
- NEXORA_SOCIAL_POLL_MS: social queue polling interval.

Optional integrations:
- AI providers: GROQ_API_KEY, OPENROUTER_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY, OLLAMA_BASE_URL.
- Object storage: NEXORA_STORAGE_ENDPOINT, NEXORA_STORAGE_REGION, NEXORA_STORAGE_BUCKET, NEXORA_STORAGE_ACCESS_KEY_ID, NEXORA_STORAGE_SECRET_ACCESS_KEY, NEXORA_STORAGE_PUBLIC_BASE_URL.
- Alerts: NEXORA_ALERT_WEBHOOK_URL (HTTPS only; alerts are deduplicated and must not contain secrets or user content).
- Internal cron: NEXORA_CRON_SECRET (strong random bearer secret).

## 3. PostgreSQL setup and migrations

1. Provision a PostgreSQL 15+ database.
2. Configure DATABASE_URL and the appropriate PG_SSL setting.
3. Run the repository migration command: npm run migrate:postgres
4. Confirm the migration command exits successfully before enabling workers.
5. Keep database backups and test restore procedures before production use.

The migration runner uses a PostgreSQL advisory lock, records migration checksums, and refuses to silently reapply an edited migration. Create a new numbered migration for schema changes; do not modify a migration already applied to a live database.

CI uses a disposable PostgreSQL 15 database to test migrations and PostgreSQL-backed behavior. A passing CI run does not mean production credentials, production migrations, OAuth providers, or external publishing have been configured.

## 4. Build and run

Node.js 22 or newer is required.

- npm ci
- npm run lint
- npm test
- npm run build
- npm start

The web process listens on PORT (default 3000). For local development use npm run dev.

## 5. Persistent worker deployment

Deploy the worker on a host that supports a continuously running Node.js/Docker process and restart policies. Configure the same PostgreSQL database and only the server-side credentials the worker needs.

Run with NEXORA_WORKER_ENABLED=true and npm run worker.

The included compose.worker.yml can be used on a Docker host:
- docker compose -f compose.worker.yml up -d --build
- docker compose -f compose.worker.yml logs -f nexora-worker

Use a private environment file on the host; never put it in Git. Configure the host/container to restart the worker after a crash. A restart policy does not provide availability if the host itself is stopped, suspended, or out of service.

The worker uses PostgreSQL-backed task leases and recovery. Social publishing additionally requires a configured platform adapter and credentials. By default, social publishing is blocked unless a supported adapter is configured. Facebook publishing defaults to development/unpublished mode; do not switch to live mode until the Page, permissions, token, and test publication have been verified by the account owner.

## 6. Facebook Page OAuth (optional)

Facebook OAuth requires a Meta app configured for this exact HTTPS callback URL:
https://YOUR_DOMAIN/api/social/facebook/oauth/callback

Configure these server-only variables:
- FB_APP_ID
- FB_APP_SECRET
- FB_PAGE_ID
- FB_TOKEN_ENCRYPTION_KEY: 32 random bytes encoded as 64 hexadecimal characters or base64.
- PUBLIC_BASE_URL: the HTTPS origin of this deployment.
- FB_GRAPH_API_VERSION: the Graph API version supported by your Meta app.
- FB_PUBLISH_MODE=development until testing is complete.

The OAuth flow requests Page-related permissions and stores encrypted tokens in PostgreSQL. Meta app review, business/Page access, permission approval, and provider-side configuration are external requirements; repository code cannot grant them. Never paste access tokens or app secrets into chat, source code, or client-side environment variables.

## 7. Health checks and monitoring

- GET /api/health/live: process liveness only.
- GET /api/health: PostgreSQL readiness check; returns HTTP 503 when the database is unavailable.
- Optional alerts use NEXORA_ALERT_WEBHOOK_URL. Alert delivery fails closed when shared PostgreSQL throttling is unavailable.

Monitor application logs, worker restarts, database capacity, queue age, failed/dead-letter tasks, and backup/restore health. A successful liveness response does not prove PostgreSQL or background workers are healthy.

## 8. Pre-launch verification checklist

- [ ] CI migration, test, TypeScript, and frontend build checks pass on the release commit.
- [ ] Production PostgreSQL migrations have been run and independently verified.
- [ ] Database backup and restore have been tested.
- [ ] Session and administrator secrets are configured securely.
- [ ] No secret or database file is committed or publicly downloadable.
- [ ] Public HTTPS app and API routes load correctly.
- [ ] /api/health/live and /api/health return expected results.
- [ ] Persistent worker is deployed, enabled, and restarting correctly.
- [ ] External provider billing/quota and permissions are verified before enabling provider execution.
- [ ] Social integrations remain in safe development mode until an owner approves live publishing.
- [ ] Authentication, tenant isolation, account recovery, privacy disclosures, and mobile browser behavior are tested before public launch.

## 9. Important limitations

A passing build or CI workflow is not a production launch. It does not prove that a live database is provisioned, provider keys work, OAuth review is complete, social posts can be published, a persistent worker is running, or the application has been tested on real mobile devices. Verify each external dependency separately and do not enable paid services without explicit owner approval.
