import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import JSZip from 'jszip';
import { Router, type Response } from 'express';
import { getCooldownStatus } from '../ai/geminiClient.ts';
import { listProviders, testProviderConnection, type ProviderId } from '../ai/providerRegistry.ts';
import { env } from '../config/env.ts';
import { backupsDir, db, dbPath } from '../db/sqlite.ts';
import {
  getActorDailyUsage,
  getRateLimits,
  rateLimitAi,
  recordUsageLog,
  requireAdmin,
  requireAuth,
  type AuthedRequest,
} from '../middleware/auth.ts';

export const workspaceRoutes = Router();

const PROJECT_ARCHITECTURE = [
  { path: 'server.ts', role: 'Express + Vite middleware/static entry point (port 3000) with security headers & dev manifest' },
  { path: 'server/config/env.ts', role: 'Server-side environment variables loader' },
  { path: 'server/db/sqlite.ts', role: 'node:sqlite WAL schema for users, sessions, settings, threads, items, projects, logs' },
  { path: 'server/middleware/auth.ts', role: 'scrypt hashing, HMAC sessions, single-use WS tickets, RBAC, quota rate limiting' },
  { path: 'server/ai/geminiClient.ts', role: 'GoogleGenAI client + smart 429 cooldown routing' },
  { path: 'server/ai/providerRegistry.ts', role: 'Multi-provider adapter (Gemini/Groq/OpenRouter/OpenAI/Claude/Ollama) with failover' },
  { path: 'server/routes/authRoutes.ts', role: 'Auth, sessions, WS tickets, and protected first-run admin setup' },
  { path: 'server/routes/aiRoutes.ts', role: 'SSE chat, specialized modules, DOCX/XLSX parse, Vision OCR, TTS, transcription' },
  { path: 'server/routes/unifiedChatRoutes.ts', role: 'Intent-routed chat & artifact SSE endpoint with Multi-AI failover' },
  { path: 'server/routes/mediaStudioRoutes.ts', role: 'Capabilities check, prompt enhancer, AI image/video gen, Remove.bg proxy' },
  { path: 'server/routes/builderRoutes.ts', role: 'App Builder SQLite projects, React runtime bundle, ZIP export, AI architect' },
  { path: 'server/routes/websiteRoutes.ts', role: 'Website Builder SQLite projects, file lock guard, AI architect, ZIP export' },
  { path: 'server/liveVoiceWs.ts', role: 'Origin-checked WebSocket bridge on /api/voice/live with single-use WS ticket auth' },
  { path: 'server/utils/documentParser.ts', role: 'Zero-dependency JSZip DOCX & XLSX text/table parser' },
  { path: 'server/routes/workspaceRoutes.ts', role: 'SQLite-backed threads/items/settings for local compatibility; admin diagnostics and DB backups (not durable on Vercel serverless)' },
  { path: 'src/App.tsx', role: 'Main NEXORA AI shell, drawer menu, theme, EN/UR/AR RTL/LTR, state orchestration' },
  { path: 'src/i18n/translations.ts', role: 'Complete English, Urdu (RTL), and Arabic (RTL) dictionary' },
  { path: 'src/hooks/usePWAInstall.ts', role: 'PWA install prompt and online/offline status hooks' },
  { path: 'src/utils/ffmpegEngine.ts', role: 'Client-side FFmpeg.wasm video pipeline, SRT parser & audio extraction' },
  { path: 'src/utils/mediaProjectStore.ts', role: 'IndexedDB storage for saving and reopening Image & Video projects' },
  { path: 'src/utils/builderRuntime.ts', role: 'Sucrase TS/JSX bundler, isolated iframe harness, templates, ZIP import & formatter' },
  { path: 'src/components/ChatWorkspace.tsx', role: 'Streaming SSE chat, artifact previews, provider/failover badges, TTS fallback' },
  { path: 'src/components/PromptBar.tsx', role: 'Multimodal prompt bar with camera, .pdf/.docx/.xlsx upload, mic, and provider selector' },
  { path: 'src/components/StudioModules.tsx', role: 'Research, Coding, Document AI, Writing/Translation, Education Quiz, Business' },
  { path: 'src/components/UnifiedBuilderWorkspace.tsx', role: 'Unified App & Website Builder IDE with live preview, console, AI error fix & ZIP' },
  { path: 'src/components/VoiceConversation.tsx', role: 'Hands-free VAD voice call, barge-in, Gemini Live WS via single-use ticket, dictation' },
  { path: 'src/components/UnifiedImageStudio.tsx', role: 'Image Studio: crop, undo/redo, Chroma BG removal, filters, captions, cloud gen' },
  { path: 'src/components/UnifiedVideoStudio.tsx', role: 'Video Studio: FFmpeg.wasm/MediaRecorder, multi-slide/audio mix, subtitles, cloud gen' },
  { path: 'src/components/UtilitiesWorkspace.tsx', role: 'Notes, Tasks, and Cloud Storage Vault with export/import' },
  { path: 'src/components/ProductivityAdmin.tsx', role: 'Admin Console: 6-state AI diagnostics, user permissions, verified DB backups, source ZIP' },
];

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

workspaceRoutes.get('/platform/status', (req: AuthedRequest, res: Response) => {
  const role = req.auth?.role || 'guest';
  const limits = getRateLimits(role);
  const dailyUsed = req.auth ? getActorDailyUsage(req.auth.actorKey) : 0;
  res.json({
    providers: listProviders(),
    role,
    limits,
    dailyUsed,
    cooldowns: getCooldownStatus(),
    architecture: PROJECT_ARCHITECTURE,
  });
});

const VALID_PROVIDER_IDS = new Set<ProviderId>(['gemini', 'groq', 'openrouter', 'openai', 'anthropic', 'ollama']);

workspaceRoutes.post(
  '/providers/:id/test',
  requireAdmin,
  rateLimitAi,
  async (req: AuthedRequest, res: Response) => {
    const id = String(req.params.id || '').trim() as ProviderId;
    if (!VALID_PROVIDER_IDS.has(id)) {
      res.status(400).json({ error: 'Unknown provider identifier.' });
      return;
    }
    const result = await testProviderConnection(id);
    res.json(result);
  }
);

workspaceRoutes.get('/workspace/threads', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.auth!.user!.id;
  const rows = db
    .prepare(
      'SELECT id, title, provider, model, messages_json, updated_at FROM threads WHERE user_id = ? ORDER BY updated_at DESC LIMIT 60'
    )
    .all(userId) as Array<{
    id: string;
    title: string;
    provider: string;
    model: string;
    messages_json: string;
    updated_at: number;
  }>;

  res.json({
    threads: rows.map((r) => ({
      id: r.id,
      title: r.title,
      provider: r.provider,
      model: r.model,
      messages: safeJsonParse(r.messages_json, []),
      updatedAt: r.updated_at,
    })),
  });
});

workspaceRoutes.post('/workspace/threads', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.auth!.user!.id;
  const { id, title, provider, model, messages, updatedAt } = req.body as {
    id?: string;
    title?: string;
    provider?: string;
    model?: string;
    messages?: unknown[];
    updatedAt?: number;
  };
  if (!id || !title) {
    res.status(400).json({ error: 'Thread id and title are required.' });
    return;
  }

  const threadId = String(id).slice(0, 80);
  const existing = db
    .prepare('SELECT user_id FROM threads WHERE id = ?')
    .get(threadId) as { user_id: string } | undefined;
  if (existing && existing.user_id !== userId) {
    res.status(403).json({ error: 'Forbidden: thread belongs to another user.' });
    return;
  }

  const ts = typeof updatedAt === 'number' ? updatedAt : Date.now();
  db.prepare(
    `INSERT INTO threads (id, user_id, title, provider, model, messages_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       provider = excluded.provider,
       model = excluded.model,
       messages_json = excluded.messages_json,
       updated_at = excluded.updated_at
     WHERE threads.user_id = excluded.user_id`
  ).run(
    threadId,
    userId,
    String(title).slice(0, 140),
    String(provider || 'gemini').slice(0, 32),
    String(model || 'gemini-4-hydrogen').slice(0, 64),
    JSON.stringify(Array.isArray(messages) ? messages.slice(-60) : []),
    ts
  );
  res.json({ ok: true, updatedAt: ts });
});

workspaceRoutes.delete('/workspace/threads/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.auth!.user!.id;
  const threadId = String(req.params.id || '');
  const existing = db
    .prepare('SELECT user_id FROM threads WHERE id = ?')
    .get(threadId) as { user_id: string } | undefined;
  if (existing && existing.user_id !== userId) {
    res.status(403).json({ error: 'Forbidden: thread belongs to another user.' });
    return;
  }
  db.prepare('DELETE FROM threads WHERE id = ? AND user_id = ?').run(threadId, userId);
  res.json({ ok: true });
});

workspaceRoutes.get('/workspace/items', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.auth!.user!.id;
  const rows = db
    .prepare(
      'SELECT id, kind, title, content, meta_json, updated_at FROM workspace_items WHERE user_id = ? ORDER BY updated_at DESC LIMIT 200'
    )
    .all(userId) as Array<{
    id: string;
    kind: string;
    title: string;
    content: string;
    meta_json: string;
    updated_at: number;
  }>;
  res.json({
    items: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      title: r.title,
      content: r.content,
      meta: safeJsonParse(r.meta_json, {}),
      updatedAt: r.updated_at,
    })),
  });
});

workspaceRoutes.post('/workspace/items', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.auth!.user!.id;
  const { id, kind, title, content, meta, updatedAt } = req.body as {
    id?: string;
    kind?: string;
    title?: string;
    content?: string;
    meta?: Record<string, unknown>;
    updatedAt?: number;
  };
  if (!id || !kind || !title) {
    res.status(400).json({ error: 'Item id, kind, and title are required.' });
    return;
  }

  const rawContent = typeof content === 'string' ? content : String(content || '');
  if (rawContent.length > 2_000_000) {
    res.status(413).json({
      error: 'Item exceeds the 2 MB Vault storage limit. Compress or split the file before saving.',
    });
    return;
  }

  const itemId = String(id).slice(0, 80);
  const existing = db
    .prepare('SELECT user_id FROM workspace_items WHERE id = ?')
    .get(itemId) as { user_id: string } | undefined;
  if (existing && existing.user_id !== userId) {
    res.status(403).json({ error: 'Forbidden: item belongs to another user.' });
    return;
  }

  const ts = typeof updatedAt === 'number' ? updatedAt : Date.now();
  db.prepare(
    `INSERT INTO workspace_items (id, user_id, kind, title, content, meta_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       kind = excluded.kind,
       title = excluded.title,
       content = excluded.content,
       meta_json = excluded.meta_json,
       updated_at = excluded.updated_at
     WHERE workspace_items.user_id = excluded.user_id`
  ).run(
    itemId,
    userId,
    String(kind).slice(0, 24),
    String(title).slice(0, 180),
    rawContent,
    JSON.stringify(meta || {}),
    ts
  );
  res.json({ ok: true, updatedAt: ts });
});

workspaceRoutes.delete('/workspace/items/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.auth!.user!.id;
  const itemId = String(req.params.id || '');
  const existing = db
    .prepare('SELECT user_id FROM workspace_items WHERE id = ?')
    .get(itemId) as { user_id: string } | undefined;
  if (existing && existing.user_id !== userId) {
    res.status(403).json({ error: 'Forbidden: item belongs to another user.' });
    return;
  }
  db.prepare('DELETE FROM workspace_items WHERE id = ? AND user_id = ?').run(itemId, userId);
  res.json({ ok: true });
});

workspaceRoutes.get('/workspace/settings', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.auth!.user!.id;
  const row = db
    .prepare('SELECT settings_json, updated_at FROM user_settings WHERE user_id = ?')
    .get(userId) as { settings_json: string; updated_at: number } | undefined;
  res.json({
    settings: safeJsonParse(row?.settings_json, {}),
    updatedAt: row?.updated_at || null,
  });
});

workspaceRoutes.put('/workspace/settings', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.auth!.user!.id;
  const raw = req.body && typeof req.body === 'object' ? req.body : {};
  const sanitized: Record<string, unknown> = {};
  const allowedKeys = ['lang', 'theme', 'voiceName', 'handsFreeSilenceMs', 'preferredProvider', 'preferredModel'];
  for (const k of allowedKeys) {
    if (k in (raw as Record<string, unknown>)) {
      const val = (raw as Record<string, unknown>)[k];
      if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
        sanitized[k] = typeof val === 'string' ? val.slice(0, 120) : val;
      }
    }
  }
  const now = Date.now();
  db.prepare(
    `INSERT INTO user_settings (user_id, settings_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       settings_json = excluded.settings_json,
       updated_at = excluded.updated_at`
  ).run(userId, JSON.stringify(sanitized), now);
  res.json({ ok: true, settings: sanitized, updatedAt: now });
});

function maskActorKey(actorKey: string): string {
  if (!actorKey) return 'unknown';
  if (actorKey.startsWith('ip:')) {
    const rawIp = actorKey.slice(3);
    if (rawIp === '127.0.0.1' || rawIp === '::1' || rawIp === 'local') return 'ip:local';
    const parts = rawIp.split('.');
    if (parts.length === 4) return `ip:${parts[0]}.${parts[1]}.x.x`;
    return `ip:${rawIp.slice(0, 8)}...`;
  }
  return actorKey.slice(0, 18);
}

function getBackupList(): Array<{ fileName: string; sizeBytes: number; createdAt: number }> {
  try {
    if (!fs.existsSync(backupsDir)) return [];
    return fs
      .readdirSync(backupsDir)
      .filter((f) => f.endsWith('.db'))
      .map((f) => {
        const st = fs.statSync(path.join(backupsDir, f));
        return {
          fileName: f,
          sizeBytes: st.size,
          createdAt: st.mtimeMs,
        };
      })
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 10);
  } catch {
    return [];
  }
}

workspaceRoutes.get('/admin/overview', requireAdmin, (_req: AuthedRequest, res: Response) => {
  const dayAgo = Date.now() - 86_400_000;
  const users = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.role, u.status, u.daily_limit_override, u.created_at,
              (SELECT COUNT(*) FROM usage_logs l WHERE l.user_id = u.id AND l.created_at >= ?) as requests24h
       FROM users u
       ORDER BY u.created_at DESC
       LIMIT 100`
    )
    .all(dayAgo);
  const rawLogs = db
    .prepare(
      'SELECT id, actor_key, user_id, route, provider, model, status, latency_ms, created_at FROM usage_logs ORDER BY created_at DESC LIMIT 60'
    )
    .all() as Array<{
    id: number;
    actor_key: string;
    user_id: string | null;
    route: string;
    provider: string;
    model: string;
    status: number;
    latency_ms: number;
    created_at: number;
  }>;
  const logs = rawLogs.map((l) => ({
    ...l,
    actor_key: maskActorKey(l.actor_key),
  }));
  const counts = {
    users: (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c,
    threads: (db.prepare('SELECT COUNT(*) as c FROM threads').get() as { c: number }).c,
    items: (db.prepare('SELECT COUNT(*) as c FROM workspace_items').get() as { c: number }).c,
    builderProjects: (db.prepare('SELECT COUNT(*) as c FROM builder_projects').get() as { c: number }).c,
    websiteProjects: (db.prepare('SELECT COUNT(*) as c FROM website_projects').get() as { c: number }).c,
    requests24h: (
      db.prepare('SELECT COUNT(*) as c FROM usage_logs WHERE created_at >= ?').get(dayAgo) as { c: number }
    ).c,
  };

  let integrityOk = false;
  let walMode = 'unknown';
  let dbSizeBytes = 0;
  try {
    const check = db.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
    integrityOk = check?.integrity_check === 'ok';
    const jm = db.prepare('PRAGMA journal_mode').get() as { journal_mode?: string } | undefined;
    walMode = jm?.journal_mode || 'unknown';
    if (fs.existsSync(dbPath)) {
      dbSizeBytes = fs.statSync(dbPath).size;
    }
  } catch {
    integrityOk = false;
  }

  res.json({
    users,
    logs,
    counts,
    providers: listProviders(),
    database: {
      integrityOk,
      walMode,
      dbSizeBytes,
      backups: getBackupList(),
    },
    security: {
      sessionCookieHttpOnly: true,
      wsOriginChecked: true,
      wsSingleUseTicket: true,
      rbacEnforced: true,
      adminPasscodeConfigured: Boolean(env.adminPasscode),
      paidMediaEnabled: env.enablePaidGeminiMedia,
    },
    architecture: PROJECT_ARCHITECTURE,
  });
});

workspaceRoutes.patch('/admin/users/:id', requireAdmin, (req: AuthedRequest, res: Response) => {
  const targetId = String(req.params.id || '').trim();
  const actorId = req.auth!.user!.id;
  if (!targetId) {
    res.status(400).json({ error: 'User ID is required.' });
    return;
  }

  const target = db
    .prepare('SELECT id, role, status, daily_limit_override FROM users WHERE id = ?')
    .get(targetId) as
    | { id: string; role: 'member' | 'admin'; status: 'active' | 'disabled'; daily_limit_override: number | null }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const { role, status, daily_limit_override, dailyLimitOverride } = req.body as {
    role?: unknown;
    status?: unknown;
    daily_limit_override?: unknown;
    dailyLimitOverride?: unknown;
  };
  const limitInput =
    daily_limit_override !== undefined ? daily_limit_override : dailyLimitOverride;

  const nextRole = role === 'admin' || role === 'member' ? role : target.role;
  const nextStatus = status === 'active' || status === 'disabled' ? status : target.status;

  if (targetId === actorId && (nextRole !== 'admin' || nextStatus !== 'active')) {
    res.status(400).json({ error: 'You cannot demote or disable your own active admin account.' });
    return;
  }

  let nextLimit: number | null = target.daily_limit_override;
  if (limitInput === null || limitInput === '') {
    nextLimit = null;
  } else if (typeof limitInput === 'number' && Number.isFinite(limitInput)) {
    const rounded = Math.round(limitInput);
    nextLimit = rounded > 0 ? Math.min(10000, rounded) : null;
  }

  db.prepare('UPDATE users SET role = ?, status = ?, daily_limit_override = ? WHERE id = ?').run(
    nextRole,
    nextStatus,
    nextLimit,
    targetId
  );

  if (nextStatus === 'disabled') {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
  }

  recordUsageLog({
    actorKey: req.auth!.actorKey,
    userId: actorId,
    route: `/api/admin/users/${targetId}`,
    provider: 'system',
    model: `${nextRole}:${nextStatus}`,
    status: 200,
    latencyMs: 0,
  });

  res.json({
    ok: true,
    user: {
      id: targetId,
      role: nextRole,
      status: nextStatus,
      daily_limit_override: nextLimit,
    },
  });
});

workspaceRoutes.post('/admin/backup', requireAdmin, (req: AuthedRequest, res: Response) => {
  try {
    if (!fs.existsSync(backupsDir)) {
      fs.mkdirSync(backupsDir, { recursive: true, mode: 0o700 });
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `nexora_backup_${stamp}.db`;
    const targetPath = path.join(backupsDir, fileName);
    const escapedPath = targetPath.replace(/'/g, "''");
    db.exec(`VACUUM INTO '${escapedPath}';`);
    try {
      fs.chmodSync(targetPath, 0o600);
    } catch {
      // Ignore chmod errors
    }

    const verifyDb = new DatabaseSync(targetPath, { readOnly: true });
    let integrityOk = false;
    try {
      const row = verifyDb.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
      integrityOk = row?.integrity_check === 'ok';
    } finally {
      verifyDb.close();
    }

    if (!integrityOk) {
      fs.unlinkSync(targetPath);
      res.status(500).json({ error: 'Backup created but failed SQLite integrity check.' });
      return;
    }

    const stat = fs.statSync(targetPath);
    recordUsageLog({
      actorKey: req.auth!.actorKey,
      userId: req.auth!.user!.id,
      route: '/api/admin/backup',
      provider: 'system',
      model: 'sqlite-vacuum',
      status: 200,
      latencyMs: 0,
    });

    res.json({
      ok: true,
      backup: {
        fileName,
        sizeBytes: stat.size,
        createdAt: stat.mtimeMs,
        integrityOk: true,
      },
      backups: getBackupList(),
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to create verified database backup.',
    });
  }
});

function collectCleanSourceFiles(rootDir: string): Array<{ path: string; content: Buffer; isText: boolean }> {
  const rootFiles = [
    'package.json',
    'bun.lock',
    'package-lock.json',
    'pnpm-lock.yaml',
    'yarn.lock',
    'tsconfig.json',
    'vite.config.ts',
    'index.html',
    'metadata.json',
    '.env.example',
    '.gitignore',
    'MASTER_HANDOFF.md',
    'README.md',
    'DEPLOYMENT.md',
    'Dockerfile',
    'server.ts',
  ];
  const includeDirs = ['src', 'server', 'public'];
  const excludedNames = new Set([
    'node_modules',
    'dist',
    'dev-dist',
    'data',
    '.env',
    '.env.local',
    'aistudio',
  ]);
  const textExt = /\.(ts|tsx|js|jsx|mjs|cjs|json|css|html|md|svg|txt|yml|yaml|example|gitignore|lock)$/i;

  const collected: Array<{ path: string; content: Buffer; isText: boolean }> = [];
  const seen = new Set<string>();

  const addSafeFile = (absPath: string) => {
    const resolved = path.resolve(absPath);
    if (!resolved.startsWith(rootDir + path.sep)) return;
    const base = path.basename(resolved);
    if (
      excludedNames.has(base) ||
      base.endsWith('.db') ||
      base.endsWith('.db-wal') ||
      base.endsWith('.db-shm') ||
      base.endsWith('.zip')
    ) {
      return;
    }
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return;
    const rel = path.relative(rootDir, resolved).replace(/\\/g, '/');
    if (seen.has(rel)) return;
    seen.add(rel);
    const isText =
      textExt.test(base) || base === 'Dockerfile' || base === '.env.example' || base === '.gitignore';
    collected.push({
      path: rel,
      content: fs.readFileSync(resolved),
      isText: isText && base !== 'bun.lock',
    });
  };

  for (const relFile of rootFiles) {
    addSafeFile(path.join(rootDir, relFile));
  }

  const walkDir = (dirPath: string) => {
    const resolvedDir = path.resolve(dirPath);
    if (!resolvedDir.startsWith(rootDir + path.sep) || !fs.existsSync(resolvedDir)) return;
    for (const entry of fs.readdirSync(resolvedDir, { withFileTypes: true })) {
      if (excludedNames.has(entry.name)) continue;
      const child = path.join(resolvedDir, entry.name);
      if (entry.isDirectory()) {
        walkDir(child);
      } else if (entry.isFile()) {
        addSafeFile(child);
      }
    }
  };

  for (const dir of includeDirs) {
    walkDir(path.join(rootDir, dir));
  }

  return collected.sort((a, b) => a.path.localeCompare(b.path));
}

workspaceRoutes.get('/admin/source-files', requireAdmin, (_req: AuthedRequest, res: Response) => {
  const rootDir = path.resolve(process.cwd());
  const collected = collectCleanSourceFiles(rootDir);
  const files = collected
    .filter((f) => f.isText)
    .map((f) => ({
      path: f.path,
      bytes: f.content.length,
      content: f.content.toString('utf8'),
    }));
  res.json({
    totalFiles: collected.length,
    textFiles: files.length,
    files,
  });
});

workspaceRoutes.get('/admin/export-zip', requireAdmin, async (_req: AuthedRequest, res: Response) => {
  const rootDir = path.resolve(process.cwd());
  const zip = new JSZip();
  for (const entry of collectCleanSourceFiles(rootDir)) {
    zip.file(entry.path, entry.content);
  }
  const archive = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader(
    'Content-Disposition',
    'attachment; filename="NEXORA_AI_FINAL_UPGRADED.zip"'
  );
  res.send(archive);
});
