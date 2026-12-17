# NEXORA AI

Multilingual full-stack AI workspace supporting **English**, **Urdu (RTL + Noto Nastaliq Urdu)**, and **Arabic (RTL)** with server-side Gemini AI, SQLite persistence, role-based access control, real-time Live Voice WebSocket & dictation, App & Website Builders with sandboxed live preview, HTML5 Canvas Image Studio & WebM Video Studio + optional cloud AI media generation, and installable PWA support.

---

## 1. Architecture & File Map

| Path | Purpose |
| --- | --- |
| `server.ts` | Express server + HTTP/WebSocket server (`ws` on `/api/voice/live`) + Vite middleware (dev) / `dist/` static server (prod) on port `3000` |
| `server/config/env.ts` | Server-side environment loader (`GEMINI_API_KEY`, `ADMIN_PASSCODE`, `ENABLE_PAID_GEMINI_MEDIA`, optional external & custom image/video providers, ephemeral `crypto.randomBytes(32)` session secret fallback) |
| `server/db/sqlite.ts` | `node:sqlite` (`DatabaseSync`) schema at `data/nexora.db` for 9 tables (`users`, `sessions`, `admin_config`, `threads`, `workspace_items`, `usage_logs`, `builder_projects`, `website_projects`, `media_generations`) |
| `server/middleware/auth.ts` | `scrypt` password hashing, HMAC-SHA256 Bearer session tokens, `attachAuth`, `requireAuth`, `requireAdmin`, `rateLimitAi`, `rateLimitAuth`, `recordUsageLog` |
| `server/ai/geminiClient.ts` | `@google/genai` client, primary (`gemini-4-hydrogen`) + fallback (`gemini-3.1-flash-lite`) routing, 5-minute cooldown cache, TTS & Transcribe models |
| `server¶»§q«^