# NEXORA AI

Multilingual full-stack AI workspace supporting **English**, **Urdu (RTL + Noto Nastaliq Urdu)**, and **Arabic (RTL)** with server-side Gemini AI, local SQLite compatibility storage, optional PostgreSQL-backed durable multi-tenant services, role-based access control, real-time Live Voice WebSocket & dictation, App & Website Builders with sandboxed live preview, HTML5 Canvas Image Studio & WebM Video Studio + optional cloud AI media generation, and installable PWA support.

---

## 1. Architecture & File Map

| Path | Purpose |
| --- | --- |
| `server.ts` | Express server + HTTP/WebSocket server (`ws` on `/api/voice/live`) + Vite middleware (dev) / `dist/` static server (prod) on port `3000` |
| `server/config/env.ts` | Server-side environment loader (`GEMINI_API_KEY`, `ADMIN_PASSCODE`, `ENABLE_PAID_GEMINI_MEDIA`, optional external & custom image/video providers, ephemeral `crypto.randomBytes(32)` session secret fallback) |
| `server/db/sqlite.ts` | Local `node:sqlite` (`DatabaseSync`) compatibility schema at `data/nexora.db`; not a shared multi-instance database |\n| `server/db/postgres/` | PostgreSQL pool, advisory-locked/checksummed migrations, tenant isolation, durable quotas, OAuth token storage, and operational data |\n| `server/workers/` | Persistent PostgreSQL-backed task and social-publishing workers; requires a continuously running worker host |
| `server/middleware/auth.ts` | `scrypt` password hashing, HMAC-SHA256 Bearer session tokens, `attachAuth`, `requireAuth`, `requireAdmin`, `rateLimitAi`, `rateLimitAuth`, `recordUsageLog` |
| `server/ai/geminiClient.ts` | `@google/genai` client, primary (`gemini-4-hydrogen`) + fallback (`gemini-3.1-flash-lite`) routing, 5-minute cooldown cache, TTS & Transcribe models |
| `server/ai/providerRegistry.ts` | Multi-provider registry (`gemini`, `openrouter`, `openai`, `anthropic`, `ollama`) with streaming and unary fallback |
| `server/liveVoiceWs.ts` | WebSocket relay for real-time Gemini Live Voice (`noServer` upgrade on `/api/voice/live`) with fallback-ready audio session signaling |
| `server/routes/authRoutes.ts` | `/api/auth/register`, `/login`, `/logout`, `/me`, `/admin-status`, `/claim-admin` (atomic first-run setup + env override) |
| `server/routes/unifiedChatRoutes.ts` | Unified SSE chat & automatic intent router (`POST /api/unified-chat`) handling general Q&A, App building, Website building, AI Image generation, and AI Video generation inside one stream |
| `server/routes/aiRoutes.ts` | Unary & SSE chat, specialized modules, DOCX/XLSX parse, Vision OCR, TTS, transcription, conversational voice turn (`/api/voice/converse`), and `/api/studio/media-check` |
| `server/routes/mediaStudioRoutes.ts` | Studio capabilities, Gemini prompt enhancer, AI image generation/editing, background removal, async AI video jobs & polling, per-user SQLite `media_generations` history |
| `server/routes/builderRoutes.ts` | AI multi-file React/HTML/CSS App Builder generation, local React runtime bundle (`/api/builder/vendor/react-runtime.js`), + SQLite saved app projects (`/api/builder/*`) |
| `server/routes/websiteRoutes.ts` | AI website generator + SQLite saved website projects (`/api/website/*`) |
| `server/routes/workspaceRoutes.ts` | SQLite-backed `/api/workspace/threads`, `/api/workspace/items`, settings, admin diagnostics and ZIP export; local/compatibility persistence only (not durable on Vercel serverless) |
| `server/utils/documentParser.ts` | Zero-dependency JSZip DOCX & XLSX text/table parser |
| `Dockerfile` & `DEPLOYMENT.md` | Production container & database/public launch deployment instructions |
| `src/App.tsx` | Unified Gemini-style single-chat shell (`h-[100dvh]`), compact 52px header (`History Drawer` + `NEXORA AI` + language/theme/new chat), slide-over history & account sync |
| `src/components/ChatWorkspace.tsx` | Central unified chat stream with image upload, Web Speech + MediaRecorder voice typing, neural TTS/Browser playback, and bottom-pinned auto-growing composer |
| `src/components/InlineArtifactCard.tsx` | Inline chat renderer for generated Apps & Websites (live sandboxed Preview / Code toggle + ZIP download), Images, and Video storyboards/jobs |

---

## 2. Environment Variables (`.env.example`)

Copy `.env.example` to `.env` for local or external deployments (never commit real secrets):

- `GEMINI_API_KEY`: Required for server-side Gemini AI endpoints.
- `APP_URL`: Public URL where the app is hosted.
- `ADMIN_PASSCODE`: Optional server-side admin passcode. If left blank, the Account Sync modal / admin API accepts an initial first-run setup stored hashed in SQLite. If set, `ADMIN_PASSCODE` always overrides any claimed fallback hash.
- `SESSION_SECRET`: Recommended 64-char hex secret for persistent Bearer tokens across restarts.
- `ENABLE_PAID_GEMINI_MEDIA`: Set `true` only when billed Imagen/Veo access is enabled on your Gemini API key (`false` by default).
- Optional external providers: `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OLLAMA_BASE_URL`.
- Optional media generation endpoints/keys: `REMOVEBG_API_KEY`, `RUNWAY_API_KEY`, `REPLICATE_API_TOKEN`, `IMAGE_API_URL`, `IMAGE_API_KEY`, `IMAGE_MODEL`, `VIDEO_CREATE_URL`, `VIDEO_STATUS_URL_TEMPLATE`, `VIDEO_API_KEY`.

---

## 3. Scripts & Verification

```bash
npm install        # Install dependencies
npm run lint       # Run TypeScript check (tsc --noEmit)
npm run build      # Build production frontend + PWA service worker into dist/
npm run dev        # Start development Express + Vite server on port 3000
npm start          # Start the Express server via tsx on port 3000
```

---

## 4. Security & Rate-Limiting Design

- **Server-Side Keys**: All AI provider keys stay strictly in `process.env` on the server.
- **Auth & Sessions**: Passwords use `scrypt` with random 16-byte salts and `crypto.timingSafeEqual`. Session tokens are held strictly in React memory (`Authorization: Bearer`), hashed with HMAC-SHA256 in SQLite `sessions`.
- **RBAC**: Protected sync routes require `requireAuth`; provider probes, telemetry, and ZIP export require `requireAdmin`.
- **Rate Limits**:
  - Auth endpoints (`/register`, `/login`, `/claim-admin`): 15 attempts/minute per IP.
  - AI endpoints: Guest (`12/min`, `40/day`), Member (`30/min`, `120/day`), Admin (`120/min`, `1000/day`).
- **Paid Media Gate**: `GET /api/studio/capabilities` and `GET /api/studio/media-check` report provider readiness accurately without billing automatically.

---

## 5. Local SQLite Compatibility Schema (`data/nexora.db`)

`server/db/sqlite.ts` uses Node's built-in `node:sqlite` (`DatabaseSync`) for local/compatibility persistence. It is not shared across serverless instances and does not replace PostgreSQL for durable multi-tenant worker features:

- `users`, `sessions`, `admin_config`
- `threads`, `workspace_items`
- `builder_projects`, `website_projects`
- `media_generations`, `usage_logs`

For durable multi-tenant tasks, distributed rate limits/quotas, Facebook OAuth token storage, social queues, worker leases, and audit history, configure PostgreSQL and run `npm run migrate:postgres`. See `DEPLOYMENT.md` before enabling a persistent worker.

---

## 6. Key REST & WebSocket Endpoints

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `POST /api/unified-chat` | Rate-limited | Unified intent router & SSE stream for general chat, inline App/Website builder, AI image, and AI video |
| `GET /api/platform/status` | Optional | Configured AI providers, daily request usage, role limits, module map |
| `POST /api/providers/:id/test` | Admin (`requireAdmin`) | Live latency & connectivity probe for `gemini`, `openrouter`, `openai`, `anthropic`, `ollama` |
| `POST /api/auth/*` | Public / Bearer | Register, login, logout, session check, first-run admin setup |
| `POST /api/chat` & `/api/chat/stream` | Rate-limited | Unary & SSE multimodal chat |
| `WS /api/voice/live` | Rate-limited | Full-duplex Gemini Live Voice WebSocket relay with barge-in support |
| `POST /api/voice/converse`, `/tts`, `/transcribe` | Rate-limited | Conversational voice turn, neural TTS WAV synthesis, audio transcription |
| `POST /api/ai/module`, `/api/ai/vision`, `/api/documents/parse` | Rate-limited | Research, coding, document parser, writing, quiz, business, Vision OCR |
| `GET/POST/DELETE /api/studio/*` | Optional / Bearer | Studio capabilities, media gate, prompt enhancer, image/video generation & polling, per-user AI media history |
| `GET/POST/DELETE /api/builder/*` & `/api/website/*` | Bearer (`requireAuth`) | AI code generation and SQLite-backed saved projects; durable cloud persistence is not yet implemented for Vercel |
| `GET/POST/DELETE /api/workspace/*` | Bearer (`requireAuth`) | User-scoped SQLite workspace data; local compatibility only, not durable cloud sync on Vercel |
| `GET /api/admin/overview`, `/source-files`, `/export-zip` | Admin (`requireAdmin`) | Telemetry overview, source manifest, and clean `NEXORA_AI_FINAL_UPGRADED.zip` download |
