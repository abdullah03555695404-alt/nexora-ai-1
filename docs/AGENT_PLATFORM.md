# NEXORA Multi-Agent Runtime

Topology: authenticated Agent API -> SQLite task ledger -> bounded dispatcher -> existing Model Gateway (providerRegistry) -> role prompt -> result plus append-only audit event. Existing provider selection and failover are reused.

Roles: planner, researcher, coder, tester, reviewer, image art director, website builder, app architect. Initial task kinds are research, code, image, website, and app. Image jobs produce a generation brief; actual rendering must use the existing Media Studio/provider integration. App and website jobs produce implementation artifacts; generated code is not executed or deployed automatically.

Routes:
POST /api/agents/tasks with kind/title/prompt/payload/priority
GET /api/agents/tasks
GET /api/agents/tasks/:id
POST /api/agents/dispatch
GET /api/agents/hr/status (admin only)
GET /api/agents/hr/audit (admin only)
POST /api/agents/hr/dispatch (admin only)

All routes require authentication; HR routes also require admin role. Defaults: 100 tasks per user/day, concurrency 4, max 2 tasks per dispatch, 3 attempts, 90-second lease. Failed tasks retry and then enter dead-letter status. Expired leases recover work after a crashed invocation. Results are committed only by the current lease owner.

Persistence: the schema uses the existing SQLite module. This is durable only on a host with persistent disk. Vercel Functions have ephemeral writable storage; the current /tmp database is NOT durable across cold starts or instances. Do not claim cross-instance queue durability or production-safe account persistence until a shared database adapter is installed and migration-tested. No paid database is provisioned.

Failover: providerRegistry remains the model transport and owns provider selection/failover. This layer records provider/model/capability counts and smoothed latency. Providers own actual RPM/TPM quota data; the system cannot reset exhausted quotas. Missing credentials are not treated as capacity. No fan-out is enabled by default because it multiplies token spend.

AI HR guardrails: dispatcher is request-driven, not a permanent background process. Backlog pressure is advisory; work per invocation and concurrency are capped. Failed workers are quarantined by dead-lettering after retries. There is no autonomous paid hiring, billing change, account creation, or deployment. Serverless capacity remains controlled by host limits.

Production steps: replace SQLite queue/session storage with shared Postgres/Turso-compatible storage and transactional claims; add external durable queue and scheduled worker; ingest provider-specific RPM/TPM/token metrics; connect image rendering and object storage; add browser E2E and auth lifecycle tests. Keep production traffic off until complete.
