# NEXORA AI — Master Handoff & Complete Five-System Architecture

This package contains the complete, self-contained **NEXORA AI** platform (`NEXORA_AI_FINAL_UPGRADED.zip`) integrating **five production systems** alongside multilingual chat, research, coding, documents, writing/translation, education, business, notes, full JSON backup/restore, and SQLite account sync.

---

## Included Five Core Systems

1. **System 1 — Professional Image Studio (`src/components/studios/ImageStudio.tsx`, `src/components/ConfirmModal.tsx`)**
   - Upload images (rejects 0-byte, >25MB, or undecodable files; downscales >2400px images safely for mobile speed), crop (free + aspect presets), resize, rotate (`90°` + straighten `-45°..45°`), flip H/V, zoom.
   - Real-time canvas adjustments: brightness, contrast, saturation, unsharp convolution sharpness, blur, hue-rotate, sepia, grayscale, vignette, invert, plus quick preset filters.
   - Text & bilingual watermark layers (`X`, `Y`, `Font Size`, `Opacity`, color, drop shadow, backdrop scrim).
   - Built-in transparent SVG sticker presets (`src/utils/stickerPresets.ts`) + custom logo/sticker upload (`X`, `Y`, `Scale`, `Opacity`).
   - Free client-side Chroma Key background removal (corner color picker + tolerance + edge feather), plus optional server-proxied `REMOVEBG_API_KEY`.
   - Undo / Redo (`Ctrl+Z` / `Ctrl+Y`), Compare Original toggle, PNG / JPEG / WebP export, IndexedDB in-place Save/Update + Save Copy (`src/utils/mediaProjectStore.ts`), `ConfirmModal` before destructive actions, Gemini Vision OCR & image analysis, and gated AI image gen (`ENABLE_PAID_GEMINI_MEDIA`).

2. **System 2 — Professional Video Studio (`src/components/studios/VideoStudio.tsx`, `src/utils/ffmpegEngine.ts`)**
   - Multi-clip upload (rejects 0-byte/undecodable clips, warns >120MB on mobile), live player & timeline reorder, split, duplicate, remove (with confirmation modal), trim start/end, playback speed (`0.25x`–`4x`), transitions (`fade` / `none`).
   - Aspect ratio crop (`Original`, `16:9`, `9:16`, `1:1`, `4:3`), rotate (`0°/90°/180°/270°`), flip H/V, brightness/contrast/saturation sliders, color filters.
   - Timed text/title overlays, custom `.SRT` subtitle import & cue editor, built-in graphic sticker PNG overlays (`stickerPresetToPngFile`) + custom logo overlay.
   - Audio controls: extract WAV audio, mute, keep original, replace audio track, mix background music with fade-in/fade-out and volume sliders.
   - Client-side `FFmpeg.wasm` MP4 / WebM / GIF export with progressive WASM FS memory cleanup (`releaseFile`), live progress, cancelation, error handling, IndexedDB in-place Save/Update + Save Copy, and optional server-gated Runway / Replicate / Veo providers.

3. **System 3 — App Builder (`src/components/AppBuilder.tsx`, `src/utils/builderRuntime.ts`, `server/routes/builderRoutes.ts`)**
   - Code-first multi-file HTML, CSS, JavaScript, TypeScript, and React IDE.
   - Sucrase TS/JSX compilation, isolated `<iframe sandbox="allow-scripts">` execution with captured runtime console/errors, SQLite project save/reopen, `ConfirmModal` delete guards, starter templates, AI file generator/fixer, and ZIP import/export.

4. **System 4 — Dedicated Website Builder (`src/components/WebsiteBuilder.tsx`, `server/routes/websiteRoutes.ts`)**
   - Separate site-building workflow tailored for Urdu (RTL), English, and Arabic prompts.
   - 5 category starters (`Landing Page`, `Business Website` Urdu RTL, `Dashboard / Admin`, `Form & Lead Funnel`, `Educational Portal`) in HTML/CSS/JS or React + TypeScript.
   - Rename, Duplicate, Delete (with `ConfirmModal` + SQLite sync), manual-edit tracking (`manualEditedPaths`), and per-file Lock toggles (`lockedPaths`) enforced server-side.
   - One-click visual polish actions, isolated responsive preview (`Desktop` / `Tablet` / `Mobile`), code editor, SQLite persistence (`website_projects` table), ZIP export with `DEPLOYMENT_GUIDE.md`, and transparent deployment preparation steps.

5. **System 5 — Real-Time Voice Conversation & Editable Dictation (`src/components/VoiceConversation.tsx`, `server/liveVoiceWs.ts`, `src/components/MediaStudios.tsx`, `src/components/ChatWorkspace.tsx`)**
   - **Browser & Mic Capability Status Bar**: Live indicators (`Mic API`, `Web SpeechRec`, `Browser Voices`, `Live WS`) plus confirmation modal before clearing call log or dictation.
   - **Hands-Free VAD Voice Call**: `getUserMedia` + Web Audio `AnalyserNode` real-time mic level meter & voice activity detection; speaks back via Gemini TTS WAV (`POST /api/voice/converse`) or automatic browser `SpeechSynthesis` fallback when Gemini TTS free quota is throttled.
   - **Barge-in & Call Controls**: Speak to interrupt AI playback, Mute/Unmute Mic, Speaker On/Off, Stop AI Speech button, End Call, sensitivity slider, spoken language (`EN`/`UR`/`AR`), and saveable call transcript log.
   - **Gemini Live WebSocket (`/api/voice/live`)**: Native `16kHz -> 24kHz` PCM streaming bridge using `@google/genai` `gemini-3.8-live` over `ws`.
   - **Editable Speech-to-Text Dictation**: Live Web Speech API (`interimResults: true`) with automatic `MediaRecorder -> POST /api/voice/transcribe` fallback in both Voice Studio and AI Chat.
   - **Full Workspace JSON Backup & Restore**: File Manager exports and imports Notes/Files, Chat threads, App Builder projects, and Website Builder projects together cleanly.

---

## Transfer & Setup in Another Google AI Studio / Node Account

1. **Install dependencies** (requires Node.js 22+ with native `node:sqlite`):
   ```bash
   npm install
   ```
2. **Configure environment variables**:
   Copy `.env.example` to `.env` (or add secrets in AI Studio / Cloud Secrets):
   - `GEMINI_API_KEY`: Required for Gemini text, Vision OCR, transcription, App/Website AI builders, and Voice Conversation.
   - `ADMIN_PASSCODE`: Optional (if left empty, Account & Admin shows a secure one-time first-run setup form stored hashed via `scrypt` in SQLite).
   - `ENABLE_PAID_GEMINI_MEDIA=false`: Keep `false` unless you explicitly attach a billing-enabled key for paid image/video generation APIs.
   - Optional: `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OLLAMA_BASE_URL`, `REMOVEBG_API_KEY`, `RUNWAY_API_KEY`, `REPLICATE_API_TOKEN`.
3. **Run development server** (runs Express + Vite + Live WebSocket on port `3000`):
   ```bash
   npm run dev
   ```
4. **Type-check and build for production**:
   ```bash
   npm run lint
   npm run build
   npm start
   ```

---

## Security & Privacy Notes

- **Zero secrets in client code or ZIP exports**: All provider keys live strictly on the Express backend (`server/config/env.ts`). `data/*.db`, `.env`, and `node_modules` are excluded from exports.
- **Auth & RBAC**: Passwords use random salt `scrypt` hashes; Bearer tokens live in React memory (not `localStorage`). User threads, saved items, and App/Website projects enforce strict `user_id` ownership checks.
- **Sandboxed Builder Previews**: User/AI-generated HTML/JS/React apps execute strictly inside `<iframe sandbox="allow-scripts">` (never `allow-same-origin`) and never run on the host server.

---

## Known Browser & Mobile Limitations

- **Video Studio (`FFmpeg.wasm`)**: Runs client-side inside browser WebAssembly memory; large >1080p multi-minute videos on low-RAM mobile devices may hit browser memory caps—use `720p` or shorter clips on phones. WebM export relies on `MediaRecorder`/browser codecs when `libvpx` is unavailable in core-mt.
- **Microphone / Live Voice Call**: Browsers require `HTTPS` (or `localhost`) for `navigator.mediaDevices.getUserMedia` and Web Speech API (`SpeechRecognition`). If a browser lacks Web Speech API (e.g., Firefox or certain Android WebViews), NEXORA automatically uses `MediaRecorder` + server-side `/api/voice/transcribe`.
- **Voice Playback**: When free Gemini TTS quota reaches limits, Hands-Free Call automatically announces and switches to the device's built-in `window.speechSynthesis` voices without failing the call.
