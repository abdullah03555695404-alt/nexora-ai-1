# NEXORA AI — Deployment & Public Launch Guide

## 1. Prerequisites & Environment Variables

Create a `.env` file (or configure platform Secrets) based on `.env.example`:

- `GEMINI_API_KEY` (required): Server-side Gemini API key.
- `APP_URL`: Your public HTTPS domain (e.g. `https://nexora.yourdomain.com`).
- `ADMIN_PASSCODE` (recommended before public launch): Strong administrator passcode. If unset, complete the one-time **First-Run Admin Setup** inside **Account & Admin** immediately after starting the server.
- `SESSION_SECRET` (recommended in production): Random 64-char hex string so sessions persist across server restarts.
- Optional external providers: `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OLLAMA_BASE_URL`.
- Optional paid media generation: `ENABLE_PAID_GEMINI_MEDIA` (`false` by default), `REMOVEBG_API_KEY`, `RUNWAY_API_KEY`, `REPLICATE_API_TOKEN`, `IMAGE_API_URL`, `VIDEO_CREATE_URL`.

Never expose `.env` or secret keys in frontend code or Git commits.

---

## 2. Database Setup (`node:sqlite`)

NEXORA AI uses Node.js 22 built-in `node:sqlite` (`DatabaseSync`) with WAL mode enabled.

- **Database file**: `data/nexora.db` (created automatically on first boot with all 9 tables: `users`, `sessions`, `admin_config`, `threads`, `workspace_items`, `usage_logs`, `builder_projects`, `website_projects`, `media_generations`).
- **Persistence on Cloud Hosts**: Mount a persistent volume at `/app/data` so user accounts, synced threads, saved items, builder projects, media history, and admin config survive container redeploys.
- **Backup**: Copy `data/nexora.db` while idle or use `sqlite3 data/nexora.db ".backup backup.db"`.

---

## 3. Build & Start Locally / Self-Hosted VPS

```bash
npm install
npm run lint     # Verify TypeScript (tsc --noEmit)
npm run build    # Build Vite React + PWA bundle into dist/
NODE_ENV=production npm start
```

The server listens on `0.0.0.0:3000` (or `process.env.PORT`).

---

## 4. Publishing a Real Public Website URL

Choose any Node 22 or Docker host:

1. **Google Cloud Run** (Docker):
   - Use the included `Dockerfile`.
   - Set environment variables (`GEMINI_API_KEY`, `ADMIN_PASSCODE`, `SESSION_SECRET`, `NODE_ENV=production`).
   - Attach Cloud Storage FUSE / persistent disk for `/app/data` if persisting SQLite beyond container lifetime.
2. **Railway / Render / Fly.io**:
   - Connect your Git repo or upload the exported **Source ZIP**.
   - Build command: `npm install && npm run build`
   - Start command: `npm start`
   - Add a persistent disk mounted at `/app/data` and configure environment secrets.

---


## 6. Persistent Worker, Restart & Monitoring

Vercel request functions are not a continuously running worker host. Durable queue processing and scheduled social publishing require a separate always-on Node/Docker worker host with PostgreSQL configured.

The repository includes `compose.worker.yml`. On a Docker host, provide a private `.env` file with `DATABASE_URL`, `PG_SSL`, and required server-side provider credentials, then run:

```bash
docker compose -f compose.worker.yml up -d --build
docker compose -f compose.worker.yml logs -f nexora-worker
```

The Compose service uses `restart: unless-stopped`; fatal worker errors exit non-zero so the container runtime can restart it. This restart policy only applies after the worker is actually deployed to a Docker host. Keep `.env` out of Git.

Health endpoints: `GET /api/health/live` checks process liveness; `GET /api/health` checks PostgreSQL readiness. Optional alert delivery uses one HTTPS webhook value: `NEXORA_ALERT_WEBHOOK_URL`. Alerts are deduplicated and contain only event names and short error categories, not request bodies or credentials.

## 5. Pre-Launch Checklist

- [ ] `npm run lint` and `npm run build` pass with zero errors.
- [ ] `GEMINI_API_KEY` and `ADMIN_PASSCODE` are set in host Secrets.
- [ ] `.env` and `data/*.db` are NOT committed or inside public backups.
- [ ] Verify HTTPS public URL loads `/`, `/manifest.webmanifest`, and `/api/platform/status`.
- [ ] Register or verify your Admin account via **Account & Admin**.
- [ ] Verify guest/member daily request rate limits and Privacy/Terms disclosures.
