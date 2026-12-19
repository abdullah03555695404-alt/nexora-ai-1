import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import JSZip from 'jszip';
import { env } from '../config/env.ts';
import {
  buildCandidateProviders,
  generateProviderReply,
  isSafeOllamaUrl,
  listProviders,
  parseRetryAfterMs,
  ProviderHttpError,
  recordProviderFailure,
  resolveProviderModel,
  sanitizeProviderError,
  validateChatImages,
} from '../ai/providerRegistry.ts';
import { extractDocxText, extractXlsxText } from '../utils/documentParser.ts';

type AuthModule = typeof import('../middleware/auth.ts');
type AuthRoutesModule = typeof import('../routes/authRoutes.ts');
type WorkspaceRoutesModule = typeof import('../routes/workspaceRoutes.ts');
type AiRoutesModule = typeof import('../routes/aiRoutes.ts');
type BuilderRoutesModule = typeof import('../routes/builderRoutes.ts');

describe('NEXORA AI Security, Multi-AI Failover, Auth, RBAC, Builder & Storage Suite', () => {
  const tempDirs: string[] = [];
  const prevDataDir = process.env.NEXORA_DATA_DIR;
  let isolatedDataDir = '';

  let authMod!: AuthModule;
  let builderMod!: BuilderRoutesModule;
  let apiServer!: http.Server;
  let apiBaseUrl = '';

  before(async () => {
    isolatedDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-isolated-db-'));
    tempDirs.push(isolatedDataDir);
    process.env.NEXORA_DATA_DIR = isolatedDataDir;

    authMod = await import('../middleware/auth.ts');
    builderMod = await import('../routes/builderRoutes.ts');
    const authRoutesMod: AuthRoutesModule = await import('../routes/authRoutes.ts');
    const workspaceRoutesMod: WorkspaceRoutesModule = await import('../routes/workspaceRoutes.ts');
    const aiRoutesMod: AiRoutesModule = await import('../routes/aiRoutes.ts');

    const app = express();
    app.use(express.json({ limit: '4mb' }));
    app.use(authMod.attachAuth);
    app.use('/api/auth', authRoutesMod.authRoutes);
    app.use('/api', workspaceRoutesMod.workspaceRoutes);
    app.use('/api', aiRoutesMod.aiRoutes);

    apiServer = http.createServer(app);
    await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = apiServer.address();
    assert.ok(addr && typeof addr === 'object');
    apiBaseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (apiServer) {
      await new Promise<void>((resolve) => apiServer.close(() => resolve()));
    }
    if (prevDataDir === undefined) {
      delete process.env.NEXORA_DATA_DIR;
    } else {
      process.env.NEXORA_DATA_DIR = prevDataDir;
    }
    for (const dir of tempDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup failures in temp directories
      }
    }
  });

  it('1. Scrypt password hashing verifies matching password and rejects wrong passwords', () => {
    const hash = authMod.hashPassword('NexoraSecret!2026');
    assert.ok(hash.includes(':'));
    assert.equal(authMod.verifyPassword('NexoraSecret!2026', hash), true);
    assert.equal(authMod.verifyPassword('WrongPassword!2026', hash), false);
    assert.equal(authMod.verifyPassword('NexoraSecret!2026', 'malformed-hash'), false);
  });

  it('2. HMAC session token hashing is deterministic and opaque', () => {
    const raw = 'session_token_example_123456';
    const digestA = authMod.hashToken(raw);
    const digestB = authMod.hashToken(raw);
    const digestOther = authMod.hashToken('different_token_123456');
    assert.equal(digestA, digestB);
    assert.notEqual(digestA, raw);
    assert.notEqual(digestA, digestOther);
    assert.equal(digestA.length, 64);
  });

  it('3. Single-use WebSocket tickets authenticate once and expire on reuse', () => {
    const ticket = authMod.createWsTicket({
      user: null,
      tokenHash: null,
      actorKey: 'ip:127.0.0.1',
      role: 'guest',
      authSource: 'none',
    });
    assert.ok(ticket.length >= 32);

    const first = authMod.consumeWsTicket(ticket);
    assert.ok(first);
    assert.equal(first.actorKey, 'ip:127.0.0.1');
    assert.equal(first.authSource, 'ticket');

    const second = authMod.consumeWsTicket(ticket);
    assert.equal(second, null);
    assert.equal(authMod.consumeWsTicket('non-existent-ticket'), null);
  });

  it('4. Origin host validation permits matching host and rejects cross-origin hijack', () => {
    assert.equal(
      authMod.isSameHostOrigin({
        host: 'nexora.local:3000',
        origin: 'http://nexora.local:3000',
      }),
      true
    );
    assert.equal(
      authMod.isSameHostOrigin({
        host: 'nexora.local:3000',
        'x-forwarded-host': 'ais-dev.example.run.app',
        origin: 'https://ais-dev.example.run.app',
      }),
      true
    );
    assert.equal(
      authMod.isSameHostOrigin({
        host: 'nexora.local:3000',
        origin: 'https://evil-attacker.example',
      }),
      false
    );
    assert.equal(authMod.isSameHostOrigin({ host: 'nexora.local:3000' }, false), false);
    assert.equal(authMod.isSameHostOrigin({ host: 'nexora.local:3000' }, true), true);
  });

  it('5. SSRF protection validates Ollama endpoints strictly', () => {
    assert.equal(isSafeOllamaUrl('http://localhost:11434'), true);
    assert.equal(isSafeOllamaUrl('http://127.0.0.1:11434'), true);
    assert.equal(isSafeOllamaUrl('https://ollama.example.com'), true);

    assert.equal(isSafeOllamaUrl('http://169.254.169.254/latest/meta-data'), false);
    assert.equal(isSafeOllamaUrl('https://10.0.0.5:11434'), false);
    assert.equal(isSafeOllamaUrl('https://192.168.1.25:11434'), false);
    assert.equal(isSafeOllamaUrl('https://172.16.0.12:11434'), false);
    assert.equal(isSafeOllamaUrl('http://remote-ollama.example.com:11434'), false);
    assert.equal(isSafeOllamaUrl('not-a-valid-url'), false);
  });

  it('6. Builder path sanitization blocks traversal, absolute paths, and .env secrets', () => {
    assert.equal(builderMod.sanitizeBuilderFilePath('src/App.tsx'), 'src/App.tsx');
    assert.equal(builderMod.sanitizeBuilderFilePath('.env.example'), '.env.example');
    assert.equal(builderMod.sanitizeBuilderFilePath('src\\components\\Hero.tsx'), 'src/components/Hero.tsx');

    assert.equal(builderMod.sanitizeBuilderFilePath('../server/config/env.ts'), null);
    assert.equal(builderMod.sanitizeBuilderFilePath('/etc/passwd'), null);
    assert.equal(builderMod.sanitizeBuilderFilePath('.env'), null);
    assert.equal(builderMod.sanitizeBuilderFilePath('.env.local'), null);
    assert.equal(builderMod.sanitizeBuilderFilePath('config/.env.production'), null);
    assert.equal(builderMod.sanitizeBuilderFilePath('..'), null);
  });

  it('7. Secret redaction masks API keys and bearer tokens in error messages', () => {
    const raw =
      'Failed calling endpoint with AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz12345 and sk-proj1234567890abcdef and gsk_1234567890abcdef1234 and Bearer superSecretToken999';
    const clean = sanitizeProviderError(raw);
    assert.equal(clean.includes('AIzaSy'), false);
    assert.equal(clean.includes('sk-proj'), false);
    assert.equal(clean.includes('gsk_1234'), false);
    assert.equal(clean.includes('superSecretToken999'), false);
    assert.ok(clean.includes('[REDACTED_KEY]'));
    assert.ok(clean.includes('Bearer [REDACTED]'));
  });

  it('8. Multi-AI failover transparently falls back from rate-limited primary to healthy secondary mock', async () => {
    const server = http.createServer((req, res) => {
      if (req.url?.includes('/v1/chat/completions')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [{ message: { content: 'Mock Ollama Failover Reply OK' } }],
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    assert.ok(address && typeof address === 'object');

    const prevEnv = {
      geminiApiKey: env.geminiApiKey,
      groqApiKey: env.groqApiKey,
      openRouterApiKey: env.openRouterApiKey,
      openAiApiKey: env.openAiApiKey,
      anthropicApiKey: env.anthropicApiKey,
      ollamaBaseUrl: env.ollamaBaseUrl,
    };
    const originalFetch = globalThis.fetch;

    try {
      env.geminiApiKey = '';
      env.openRouterApiKey = '';
      env.openAiApiKey = '';
      env.anthropicApiKey = '';
      env.groqApiKey = 'gsk_mock_test_key_0000000000000000';
      env.ollamaBaseUrl = `http://127.0.0.1:${address.port}`;

      const candidates = buildCandidateProviders({ requested: 'groq', allowFailover: true });
      assert.deepEqual(candidates, ['groq', 'ollama']);

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const target = typeof input === 'string' ? input : input.toString();
        if (target.includes('api.groq.com')) {
          return new Response(JSON.stringify({ error: { message: 'Rate limit 429 simulated' } }), {
            status: 429,
            headers: { 'Content-Type': 'application/json', 'Retry-After': '30' },
          });
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      const result = await generateProviderReply({
        provider: 'groq',
        systemInstruction: 'You are a test responder.',
        turns: [{ role: 'user', text: 'Ping' }],
        allowFailover: true,
      });

      assert.equal(result.text, 'Mock Ollama Failover Reply OK');
      assert.equal(result.provider, 'ollama');
      assert.equal(result.failoverUsed, true);
      assert.equal(result.failoverFrom, 'groq');

      const providersSnapshot = listProviders();
      const groqInfo = providersSnapshot.find((p) => p.id === 'groq');
      assert.ok(groqInfo);
      assert.equal(groqInfo.status, 'temporarily_limited');
      assert.ok(groqInfo.cooldownRemainingSec > 0 && groqInfo.cooldownRemainingSec <= 35);
    } finally {
      globalThis.fetch = originalFetch;
      Object.assign(env, prevEnv);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('9. Chat image validation rejects malformed, unsupported, and oversized payloads before provider calls', () => {
    assert.equal(validateChatImages([{ role: 'user', text: 'ok', imageBase64: 'aGVsbG8=', imageMimeType: 'image/png' }]), null);
    assert.equal(validateChatImages([null])?.status, 400);
    assert.equal(validateChatImages([{ role: 'user', text: 'bad', imageBase64: 'not base64!', imageMimeType: 'image/png' }])?.status, 400);
    assert.equal(validateChatImages([{ role: 'user', text: 'bad', imageBase64: 'aGVsbG8=', imageMimeType: 'image/svg+xml' }])?.status, 400);
    assert.equal(validateChatImages([{ role: 'user', text: 'bad', imageBase64: 'aGVsbG8=' }])?.status, 400);
    const oversized = 'A'.repeat(Math.ceil((8 * 1024 * 1024 + 1) * 4 / 3));
    assert.equal(validateChatImages([{ role: 'user', text: 'large', imageBase64: oversized, imageMimeType: 'image/png' }])?.status, 413);
  });

  it('9. Vision-capable OpenRouter receives image data instead of silently dropping it', async () => {
    const prevEnv = {
      geminiApiKey: env.geminiApiKey,
      groqApiKey: env.groqApiKey,
      openRouterApiKey: env.openRouterApiKey,
      openAiApiKey: env.openAiApiKey,
      anthropicApiKey: env.anthropicApiKey,
      ollamaBaseUrl: env.ollamaBaseUrl,
    };
    const originalFetch = globalThis.fetch;
    let capturedBody: Record<string, unknown> | undefined;

    try {
      env.geminiApiKey = '';
      env.groqApiKey = '';
      env.openRouterApiKey = 'or-mock-test-key';
      env.openAiApiKey = '';
      env.anthropicApiKey = '';
      env.ollamaBaseUrl = '';

      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({
          choices: [{ message: { content: 'Image understood.' } }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }) as typeof fetch;

      const result = await generateProviderReply({
        provider: 'openrouter',
        systemInstruction: 'Describe the image.',
        turns: [{
          role: 'user',
          text: 'What is in this picture?',
          imageBase64: 'aGVsbG8=',
          imageMimeType: 'image/png',
        }],
        allowFailover: false,
      });

      assert.equal(result.text, 'Image understood.');
      assert.equal(capturedBody?.model, 'google/gemma-3-27b-it:free');
      const messages = capturedBody?.messages as Array<{ role: string; content: unknown }>;
      const userMessage = messages.find((message) => message.role === 'user');
      assert.ok(Array.isArray(userMessage?.content));
      const imagePart = (userMessage?.content as Array<{ type: string; image_url?: { url?: string } }>)
        .find((part) => part.type === 'image_url');
      assert.equal(imagePart?.image_url?.url, 'data:image/png;base64,aGVsbG8=');
    } finally {
      globalThis.fetch = originalFetch;
      Object.assign(env, prevEnv);
    }
  });

  it('10. JSZip generates valid source archive bytes without exposing secret env files', async () => {
    const zip = new JSZip();
    const projectFiles = [
      { path: 'index.html', content: '<!doctype html><html><body>Hello</body></html>' },
      { path: 'src/App.tsx', content: 'export default function App() { return <h1>Nexora</h1>; }' },
      { path: '.env', content: 'SECRET=should_not_exist' },
    ];

    for (const file of projectFiles) {
      const safe = builderMod.sanitizeBuilderFilePath(file.path);
      if (safe) zip.file(safe, file.content);
    }
    zip.file('README.md', '# Nexora Export\n');

    const buf = await zip.generateAsync({ type: 'nodebuffer' });
    assert.equal(buf.subarray(0, 2).toString('utf8'), 'PK');

    const loaded = await JSZip.loadAsync(buf);
    assert.ok(loaded.file('index.html'));
    assert.ok(loaded.file('src/App.tsx'));
    assert.ok(loaded.file('README.md'));
    assert.equal(loaded.file('.env'), null);
  });

  it('11. Ephemeral SQLite WAL + VACUUM INTO produces verified integrity backup', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-sqlite-test-'));
    tempDirs.push(tmpDir);

    const liveTmpPath = path.join(tmpDir, 'live.db');
    const backupTmpPath = path.join(tmpDir, 'backup.db');

    const testDb = new DatabaseSync(liveTmpPath);
    try {
      testDb.exec('PRAGMA journal_mode = WAL;');
      testDb.exec('CREATE TABLE items (id TEXT PRIMARY KEY, val TEXT NOT NULL);');
      testDb.prepare('INSERT INTO items (id, val) VALUES (?, ?)').run('1', 'nexora-ok');
      const escaped = backupTmpPath.replace(/'/g, "''");
      testDb.exec(`VACUUM INTO '${escaped}'`);
    } finally {
      testDb.close();
    }

    const backupDb = new DatabaseSync(backupTmpPath, { readOnly: true });
    try {
      const integrity = backupDb.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
      assert.equal(integrity.integrity_check, 'ok');
      const row = backupDb.prepare('SELECT val FROM items WHERE id = ?').get('1') as { val: string };
      assert.equal(row.val, 'nexora-ok');
    } finally {
      backupDb.close();
    }
  });

  it('12. Document parser extracts clean text/tables from real DOCX and XLSX ZIP buffers', async () => {
    const docxZip = new JSZip();
    docxZip.file(
      'word/document.xml',
      '<w:document><w:body><w:p><w:r><w:t>Hello &amp; Welcome to NEXORA</w:t></w:r></w:p><w:p><w:r><w:t>Line 2 OK</w:t></w:r></w:p></w:body></w:document>'
    );
    const docxBuf = await docxZip.generateAsync({ type: 'nodebuffer' });
    const docxText = await extractDocxText(docxBuf);
    assert.equal(docxText, 'Hello & Welcome to NEXORA\nLine 2 OK');

    const xlsxZip = new JSZip();
    xlsxZip.file(
      'xl/sharedStrings.xml',
      '<sst><si><t>Product</t></si><si><t>NEXORA Pro</t></si></sst>'
    );
    xlsxZip.file(
      'xl/worksheets/sheet1.xml',
      '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>42</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" t="inlineStr"><is><t>Active</t></is></c></row></sheetData></worksheet>'
    );
    const xlsxBuf = await xlsxZip.generateAsync({ type: 'nodebuffer' });
    const xlsxText = await extractXlsxText(xlsxBuf);
    assert.ok(xlsxText.includes('[sheet1]'));
    assert.ok(xlsxText.includes('Product\t42'));
    assert.ok(xlsxText.includes('NEXORA Pro\tActive'));

    await assert.rejects(() => extractDocxText(Buffer.from('not a zip')), /Can't find end of central directory|Invalid/i);
  });

  it('13. Retry-After parser, model resolution, and failure state transitions work safely', () => {
    assert.equal(parseRetryAfterMs('120'), 120_000);
    assert.equal(parseRetryAfterMs('1'), 5_000);
    assert.equal(parseRetryAfterMs('9999'), 1_800_000);
    const futureHttpDate = new Date(Date.now() + 45_000).toUTCString();
    const dateMs = parseRetryAfterMs(futureHttpDate);
    assert.ok(typeof dateMs === 'number' && dateMs >= 35_000 && dateMs <= 50_000);
    assert.equal(parseRetryAfterMs('invalid-date'), undefined);

    // Cross-provider model names must never leak across provider boundaries
    assert.equal(resolveProviderModel('gemini', 'gpt-4o-mini'), 'gemini-4-hydrogen');
    assert.equal(resolveProviderModel('gemini', 'gemini-3.5-flash-lite'), 'gemini-3.5-flash-lite');
    assert.equal(resolveProviderModel('groq', 'gemini-4-hydrogen'), 'llama-3.3-70b-versatile');
    assert.equal(resolveProviderModel('groq', 'llama-3.1-8b-instant'), 'llama-3.1-8b-instant');

    const prevOpenAi = env.openAiApiKey;
    try {
      env.openAiApiKey = 'sk-mock-valid-test-key-00000000';
      recordProviderFailure('openai', new ProviderHttpError('Rate limit 429', 429, 25_000));
      let openAiInfo = listProviders().find((p) => p.id === 'openai');
      assert.equal(openAiInfo?.status, 'temporarily_limited');

      recordProviderFailure('openai', new ProviderHttpError('HTTP 401 unauthorized', 401));
      openAiInfo = listProviders().find((p) => p.id === 'openai');
      assert.equal(openAiInfo?.status, 'invalid_credentials');
    } finally {
      env.openAiApiKey = prevOpenAi;
    }
  });

  it('13. Auth, RBAC, Admin user controls, tenant isolation, and verified SQLite backup work end-to-end', async () => {
    const prevAdminPasscode = env.adminPasscode;
    env.adminPasscode = 'NexoraTestAdmin!2026';

    try {
      // Unauthenticated admin request -> 401
      const unauthAdmin = await fetch(`${apiBaseUrl}/api/admin/overview`);
      assert.equal(unauthAdmin.status, 401);

      // Register User A & User B
      const regA = await fetch(`${apiBaseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'usera@nexora.test',
          name: 'User Alpha',
          password: 'PasswordA!2026',
        }),
      });
      assert.equal(regA.status, 201);
      const dataA = (await regA.json()) as { token: string; user: { id: string; role: string } };
      assert.equal(dataA.user.role, 'member');

      const regB = await fetch(`${apiBaseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'userb@nexora.test',
          name: 'User Beta',
          password: 'PasswordB!2026',
        }),
      });
      assert.equal(regB.status, 201);
      const dataB = (await regB.json()) as { token: string; user: { id: string; role: string } };

      // Member cannot access admin overview -> 403
      const memberAdmin = await fetch(`${apiBaseUrl}/api/admin/overview`, {
        headers: { Authorization: `Bearer ${dataA.token}` },
      });
      assert.equal(memberAdmin.status, 403);

      // Tenant isolation: User A saves a thread & item, User B cannot overwrite or delete them
      const saveThreadA = await fetch(`${apiBaseUrl}/api/workspace/threads`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${dataA.token}`,
        },
        body: JSON.stringify({
          id: 'thread-alpha-1',
          title: 'Alpha Private Thread',
          provider: 'gemini',
          model: 'gemini-4-hydrogen',
          messages: [{ id: 'm1', role: 'user', text: 'Secret' }],
        }),
      });
      assert.equal(saveThreadA.status, 200);

      const overwriteThreadB = await fetch(`${apiBaseUrl}/api/workspace/threads`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${dataB.token}`,
        },
        body: JSON.stringify({
          id: 'thread-alpha-1',
          title: 'Hijacked',
          messages: [],
        }),
      });
      assert.equal(overwriteThreadB.status, 403);

      const deleteThreadB = await fetch(`${apiBaseUrl}/api/workspace/threads/thread-alpha-1`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${dataB.token}` },
      });
      assert.equal(deleteThreadB.status, 403);

      const saveItemA = await fetch(`${apiBaseUrl}/api/workspace/items`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${dataA.token}`,
        },
        body: JSON.stringify({
          id: 'vault-alpha-1',
          kind: 'vault',
          title: 'Alpha Note',
          content: 'Private content',
        }),
      });
      assert.equal(saveItemA.status, 200);

      const deleteItemB = await fetch(`${apiBaseUrl}/api/workspace/items/vault-alpha-1`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${dataB.token}` },
      });
      assert.equal(deleteItemB.status, 403);

      // Elevate User A to admin
      const claimRes = await fetch(`${apiBaseUrl}/api/auth/claim-admin`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${dataA.token}`,
        },
        body: JSON.stringify({ passcode: 'NexoraTestAdmin!2026' }),
      });
      assert.equal(claimRes.status, 200);

      // Admin cannot self-demote -> 400
      const selfDemote = await fetch(`${apiBaseUrl}/api/admin/users/${dataA.user.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${dataA.token}`,
        },
        body: JSON.stringify({ role: 'member' }),
      });
      assert.equal(selfDemote.status, 400);

      // Admin updates User B quota and disables User B
      const patchUserB = await fetch(`${apiBaseUrl}/api/admin/users/${dataB.user.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${dataA.token}`,
        },
        body: JSON.stringify({
          daily_limit_override: 250,
          status: 'disabled',
        }),
      });
      assert.equal(patchUserB.status, 200);
      const patchBody = (await patchUserB.json()) as {
        ok: boolean;
        user: { status: string; daily_limit_override: number | null };
      };
      assert.equal(patchBody.ok, true);
      assert.equal(patchBody.user.status, 'disabled');
      assert.equal(patchBody.user.daily_limit_override, 250);

      // Disabled user login -> 403 and revoked session -> 403 on write/me
      const disabledLogin = await fetch(`${apiBaseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'userb@nexora.test',
          password: 'PasswordB!2026',
        }),
      });
      assert.equal(disabledLogin.status, 403);

      // Verified backup endpoint creates readable backup DB in isolatedDataDir/backups
      const backupRes = await fetch(`${apiBaseUrl}/api/admin/backup`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${dataA.token}` },
      });
      assert.equal(backupRes.status, 200);
      const backupData = (await backupRes.json()) as {
        ok: boolean;
        backup: { fileName: string; sizeBytes: number; integrityOk: boolean };
      };
      assert.equal(backupData.ok, true);
      assert.equal(backupData.backup.integrityOk, true);
      assert.ok(backupData.backup.sizeBytes > 0);
      assert.ok(fs.existsSync(path.join(isolatedDataDir, 'backups', backupData.backup.fileName)));
    } finally {
      env.adminPasscode = prevAdminPasscode;
    }
  });

  it('14. AI document parse & chat validation routes handle valid and invalid inputs safely', async () => {
    const docxZip = new JSZip();
    docxZip.file('word/document.xml', '<w:document><w:body><w:p><w:r><w:t>Route Parse OK</w:t></w:r></w:p></w:body></w:document>');
    const b64 = await docxZip.generateAsync({ type: 'base64' });

    const parseOk = await fetch(`${apiBaseUrl}/api/documents/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName: 'sample.docx', fileBase64: b64 }),
    });
    assert.equal(parseOk.status, 200);
    const parsedJson = (await parseOk.json()) as { text: string; format: string };
    assert.equal(parsedJson.format, 'docx');
    assert.equal(parsedJson.text, 'Route Parse OK');

    const parseBadExt = await fetch(`${apiBaseUrl}/api/documents/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName: 'malware.exe', fileBase64: b64 }),
    });
    assert.equal(parseBadExt.status, 400);

    const chatEmpty = await fetch(`${apiBaseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [] }),
    });
    assert.equal(chatEmpty.status, 400);
  });
});
