# NEXORA integration sprint

This branch contains application code and tests only. It does not create provider accounts, OAuth approvals, credentials, databases, or persistent hosting.

## Environment placeholders

Set values only in the secret manager for the intended environment; never commit real values.

- `GEMINI_API_KEY`
- `GROQ_API_KEY`
- `OPENROUTER_API_KEY`
- `OPENAI_API_KEY`
- `ANTHROPIC_API_KEY`
- `DATABASE_URL` (PostgreSQL)
- `NEXORA_WORKER_ENABLED=true` and `NEXORA_WORKER_ID` on a persistent worker host
- `NEXORA_PUBLIC_URL` (HTTPS public origin used for social post approval links)
- `FB_APP_ID`, `FB_APP_SECRET`, `FB_PAGE_ID`, `FB_TOKEN_ENCRYPTION_KEY`, `PUBLIC_BASE_URL`, `FB_GRAPH_API_VERSION`

Do not enable paid services or add billing details without explicit owner approval. OpenAI and Anthropic credentials may incur charges; keep them unset unless explicitly authorized.

## Current implementation boundaries

- Autonomous goal submission is a durable PostgreSQL queue operation; execution requires the separately deployed worker.
- Social publishing is adapter-driven and remains approval-gated. Platform credentials and platform-specific adapters must be configured before real publishing.
- Facebook OAuth token helpers use authenticated encryption and signed, short-lived, replay-protected state. The Facebook app itself still requires Meta developer configuration and user consent.
- GitHub Actions verifies code on the feature branch. A green CI run does not prove third-party OAuth/API connectivity.
- Vercel serverless functions are not a persistent worker host. Do not claim 24/7 agent execution until a worker host and database are configured and health-checked.

## Verification

Run `npm ci`, `npm run lint`, `npm test`, and `npm run build`. Confirm GitHub Actions on `gemini/nexora-step-by-step`. Do not merge to `main` or deploy production as part of this sprint.
