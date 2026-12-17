# NEXORA AI â€” Deployment & Public Launch Guide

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
- **Persistence on Cloud Hosts**: Mount a persistent volume at `/app/data` so user accounts, synced threads, saved items, builder¶»§q«^