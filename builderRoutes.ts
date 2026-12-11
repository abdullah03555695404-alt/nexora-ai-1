import path from 'node:path';
import { Type } from '@google/genai';
import { Router, type Response } from 'express';
import JSZip from 'jszip';
import {
  buildModelConfig,
  formatGeminiError,
  getActiveGeminiModel,
  getAlternateGeminiModel,
  getGeminiClient,
  isTransientModelError,
  markModelCooldown,
  PRIMARY_GEMINI_MODEL,
  withTimeout,
} from '../ai/geminiClient.ts';
import {
  generateProviderReply,
  PROVIDER_PRIORITY,
  sanitizeProviderError,
  type ProviderId,
  type ProviderSelectId,
} from '../ai/providerRegistry.ts';
import { db } from '../db/sqlite.ts';
import {
  rateLimitAi,
  recordUsageLog,
  requireAuth,
  type AuthedRequest,
} from '../middleware/auth.ts';

export const builderRoutes = Router();

export interface BuilderFileEntry {
  path: string;
  content: string;
}

const VALID_FRAMEWORKS = new Set(['html-js', 'typescript', 'react-ts']);
const MAX_FILES_PER_PROJECT = 80;
const MAX_TOTAL_CHARS = 1_200_000;

let cachedReactRuntimeBundle: string | null = null;

async function getReactRuntimeBundle(): Promise<string> {
  if (cachedReactRuntimeBundle) return cachedReactRuntimeBundle;
  try {
    const esbuild = await import('esbuild');
    const entrySource = `
      import * as React from 'react';
      import * as ReactDOM from 'react-dom';
      import * as ReactDOMClient from 'react-dom/client';
      import * as ReactJSXRuntime from 'react/jsx-runtime';
      window.__NEXORA_MODULES__ = {
        'react': React,
        'react-dom': ReactDOM,
        'react-dom/client': ReactDOMClient,
        'react/jsx-runtime': ReactJSXRuntime,
      };
      window.React = React;
      window.ReactDOM = ReactDOM;
    `;
    const result = await esbuild.build({
      stdin: {
        contents: entrySource,
        resolveDir: process.cwd(),
        loader: 'js',
      },
      bundle: true,
      write: false,
      minify: true,
      format: 'iife',
      platform: 'browser',
      target: ['es2020'],
      define: {
        'process.env.NODE_ENV': '"production"',
      },
    });
    const outText = result.outputFiles?.[0]?.text || '';
    if (outText) {
      cachedReactRuntimeBundle = outText;
      return outText;
    }
  } catch {
    // Fallback below if esbuild unavailable in slim runtime
  }
  return 'window.__NEXORA_MODULES__ = window.__NEXORA_MODULES__ || {};';
}

export function sanitizeBuilderFilePath(raw: string): string | null {
  const normalized = path.posix.normalize(String(raw || '').trim().replace(/\\/g, '/'));
  if (!normalized || normalized === '.' || normalized === '..') return null;
  if (normalized.startsWith('/') || normalized.startsWith('../') || normalized.includes('/../')) {
    return null;
  }
  if (/^\.env($|\.)/i.test(path.posix.basename(normalized)) && !normalized.endsWith('.example')) {
    return null;
  }
  if (normalized.length > 160 || /[\0\r\n]/.test(normalized)) return null;
  return normalized;
}

function sanitizeFilesArray(raw: unknown): BuilderFileEntry[] {
  if (!Array.isArray(raw)) return [];
  const deduped = new Map<string, string>();
  let totalChars = 0;

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as { path?: unknown; content?: unknown };
    const safePath = sanitizeBuilderFilePath(String(candidate.path || ''));
    if (!safePath) continue;
    const content = typeof candidate.content === 'string' ? candidate.content : String(candidate.content || '');
    if (deduped.size >= MAX_FILES_PER_PROJECT) break;
    if (totalChars + content.length > MAX_TOTAL_CHARS) break;
    totalChars += content.length;
    deduped.set(safePath, content);
  }

  return Array.from(deduped.entries()).map(([p, content]) => ({ path: p, content }));
}

function buildDeployGuideMarkdown(name: string, framework: string, entryFile: string): string {
  const frameworkLabel =
    framework === 'react-ts'
      ? 'React + TypeScript (Vite recommended for production build)'
      : framework === 'typescript'
        ? 'TypeScript Web App'
        : 'Static HTML / CSS / JavaScript';

  return `# ${name} — Build & Deployment Guide

**Project Type:** ${frameworkLabel}
**Entry File:** \`${entryFile}\`

## 1. Local Preview & Development
${
  framework === 'react-ts'
    ? `- Inside **NEXORA App & Website Builder**, files are compiled directly in an isolated browser sandbox.
- To run outside NEXORA locally with Vite:
  1. \`npm install react react-dom\`
  2. \`npm install -D vite @vitejs/plugin-react typescript @types/react @types/react-dom\`
  3. \`npx vite\` (dev) or \`npx vite build\` (production \`dist/\` folder).`
    : `- Open \`${entryFile}\` via any static HTTP server (e.g. \`npx serve .\`) or upload all exported files to Vercel, Netlify, Cloudflare Pages, or GitHub Pages.`
}

## 2. Deployment Checklist
- [ ] Replace any placeholder brand copy, meta tags, and titles in \`${entryFile}\`.
- [ ] Verify mobile & tablet breakpoints (375px, 768px, 1280px).
- [ ] Configure external API keys/databases only on a secure backend proxy (never embed private API secrets in client-side source).
- [ ] Run production build (\`vite build\`) before uploading static assets if using React/TypeScript.
`;
}

// Serve hermetic React 19 runtime bundle for sandboxed iframe (zero third-party CDN calls)
builderRoutes.get('/builder/vendor/react-runtime.js', async (_req: AuthedRequest, res: Response) => {
  const bundle = await getReactRuntimeBundle();
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(bundle);
});

// List authenticated user's saved App Builder projects
builderRoutes.get('/builder/projects', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.auth!.user!.id;
  const rows = db
    .prepare(
      `SELECT id, name, framework, description, files_json, entry_file, updated_at
       FROM builder_projects WHERE user_id = ? ORDER BY updated_at DESC LIMIT 60`
    )
    .all(userId) as Array<{
    id: string;
    name: string;
    framework: string;
    description: string;
    files_json: string;
    entry_file: string;
    updated_at: number;
  }>;

  res.json({
    projects: rows.map((r) => {
      let files: BuilderFileEntry[] = [];
      try {
        files = JSON.parse(r.files_json) as BuilderFileEntry[];
      } catch {
        files = [];
      }
      return {
        id: r.id,
        name: r.name,
        framework: r.framework,
        description: r.description,
        files,
        entryFile: r.entry_file,
        updatedAt: r.updated_at,
      };
    }),
  });
});

// Create or update a builder project for the authenticated owner
builderRoutes.post('/builder/projects', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.auth!.user!.id;
  const { id, name, framework, description, files, entryFile, updatedAt } = req.body as {
    id?: string;
    name?: string;
    framework?: string;
    description?: string;
    files?: unknown;
    entryFile?: string;
    updatedAt?: number;
  };

  if (!id || !name) {
    res.status(400).json({ error: 'Project id and name are required.' });
    return;
  }

  const projectId = String(id).slice(0, 80);
  const existing = db
    .prepare('SELECT user_id FROM builder_projects WHERE id = ?')
    .get(projectId) as { user_id: string } | undefined;

  if (existing && existing.user_id !== userId) {
    res.status(403).json({ error: 'Forbidden: project belongs to another user.' });
    return;
  }

  const safeFiles = sanitizeFilesArray(files);
  if (safeFiles.length === 0) {
    res.status(400).json({ error: 'Project must contain at least one valid file.' });
    return;
  }

  const safeFramework = framework && VALID_FRAMEWORKS.has(framework) ? framework : 'html-js';
  const safeEntry = sanitizeBuilderFilePath(entryFile || 'index.html') || safeFiles[0].path;
  const ts = typeof updatedAt === 'number' ? updatedAt : Date.now();

  db.prepare(
    `INSERT INTO builder_projects (id, user_id, name, framework, description, files_json, entry_file, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       framework = excluded.framework,
       description = excluded.description,
       files_json = excluded.files_json,
       entry_file = excluded.entry_file,
       updated_at = excluded.updated_at
     WHERE builder_projects.user_id = excluded.user_id`
  ).run(
    projectId,
    userId,
    String(name).slice(0, 120),
    safeFramework,
    String(description || '').slice(0, 500),
    JSON.stringify(safeFiles),
    safeEntry,
    ts
  );

  res.json({ ok: true, updatedAt: ts });
});

builderRoutes.delete('/builder/projects/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.auth!.user!.id;
  const projectId = String(req.params.id || '');
  const existing = db
    .prepare('SELECT user_id FROM builder_projects WHERE id = ?')
    .get(projectId) as { user_id: string } | undefined;
  if (existing && existing.user_id !== userId) {
    res.status(403).json({ error: 'Forbidden: project belongs to another user.' });
    return;
  }
  db.prepare('DELETE FROM builder_projects WHERE id = ? AND user_id = ?').run(projectId, userId);
  res.json({ ok: true });
});

// Export project cleanly as downloadable ZIP (with Deployment Guide + safe paths)
builderRoutes.post('/builder/export-zip', rateLimitAi, async (req: AuthedRequest, res: Response) => {
  const { name = 'nexora-app', framework = 'html-js', entryFile = 'index.html', files } = req.body as {
    name?: string;
    framework?: string;
    entryFile?: string;
    files?: unknown;
  };

  const safeFiles = sanitizeFilesArray(files);
  if (safeFiles.length === 0) {
    res.status(400).json({ error: 'No valid project files provided for ZIP export.' });
    return;
  }

  const zip = new JSZip();
  const hasReadme = safeFiles.some((f) => f.path.toLowerCase() === 'readme.md');
  for (const file of safeFiles) {
    zip.file(file.path, file.content);
  }
  if (!hasReadme) {
    zip.file('README.md', buildDeployGuideMarkdown(String(name), String(framework), String(entryFile)));
  }

  const archive = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const slug =
    String(name)
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'nexora-app';

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${slug}.zip"`);
  res.send(archive);
});

function parseBuilderJson(raw: string): {
  summary?: string;
  explanation?: string;
  warnings?: string[];
  filesToUpsert?: Array<{ path: string; content: string }>;
  filesToDelete?: string[];
} {
  const cleaned = (raw || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) return {};
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('AI builder output did not contain valid JSON.');
  }
}

// Real AI Multi-File Coding Assistant (server-side Gemini + Multi-AI failover, EN/UR/AR supported)
builderRoutes.post('/builder/ai', rateLimitAi, async (req: AuthedRequest, res: Response) => {
  const started = Date.now();
  const {
    mode = 'edit',
    prompt,
    framework = 'html-js',
    activeFilePath = 'index.html',
    errorLog = '',
    files = [],
    lang = 'en',
    provider: rawProvider,
  } = req.body as {
    mode?: 'generate' | 'edit' | 'fix-error' | 'explain' | 'improve-ui';
    prompt?: string;
    framework?: string;
    activeFilePath?: string;
    errorLog?: string;
    files?: unknown;
    lang?: string;
    provider?: string;
  };

  const cleanPrompt = String(prompt || '').trim().slice(0, 4000);
  if (!cleanPrompt && mode !== 'fix-error') {
    res.status(400).json({ error: 'Instruction prompt is required.' });
    return;
  }

  const allowedSet = new Set<string>(['auto', ...PROVIDER_PRIORITY]);
  const requestedProvider: ProviderSelectId =
    rawProvider && allowedSet.has(rawProvider) ? (rawProvider as ProviderSelectId) : 'auto';

  const safeFiles = sanitizeFilesArray(files);
  const projectSnapshot = safeFiles
    .slice(0, 20)
    .map((f) => `--- FILE: ${f.path} ---\n${f.content.slice(0, 12000)}`)
    .join('\n\n')
    .slice(0, 45000);

  const systemInstruction = `You are the NEXORA AI App & Website Builder Senior Architect.
You inspect and edit multi-file web projects (HTML/CSS/JS, TypeScript, and React+TSX) that run inside a browser sandbox.
CRITICAL RULES:
1. NEVER put API keys, passwords, tokens, or secrets in client-side code.
2. NEVER generate mock broken buttons; implement real interactive logic.
3. For HTML/JS projects, link CSS/JS with relative paths (e.g. "./styles.css", "./app.js") so the sandbox bundler loads them cleanly.
4. For React+TSX projects, keep entry rendering in "src/main.tsx" (mounting onto document.getElementById('root') from "index.html") and modular components under "src/". Use standard React imports ('react', 'react-dom/client'). Do not rely on external npm packages not included in React runtime unless loaded via standard browser APIs.
5. In "explain" mode, return "filesToUpsert": [] and "filesToDelete": [] and provide a clear explanation in "explanation".
6. In "generate", "edit", "fix-error", or "improve-ui" modes, return COMPLETE updated file contents in "filesToUpsert" (never truncate with "..." or "// rest unchanged").
7. Respond to summary & explanation in user language (${lang === 'ur' ? 'Urdu' : lang === 'ar' ? 'Arabic' : 'English'}), while keeping code identifiers and clean HTML/CSS/TS valid.
8. Include RTL support (dir="rtl") automatically if building an Urdu or Arabic UI.`;

  const userPayload = [
    `Mode: ${mode}`,
    `Framework: ${framework}`,
    `Currently Open File: ${activeFilePath}`,
    errorLog ? `Runtime/Build Errors:\n${String(errorLog).slice(0, 3000)}` : '',
    `User Request: ${cleanPrompt || 'Fix the runtime/build errors shown above cleanly.'}`,
    safeFiles.length > 0 ? `\nCurrent Project Files:\n${projectSnapshot}` : '\nCurrent Project: Empty project.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      summary: { type: Type.STRING },
      explanation: { type: Type.STRING },
      warnings: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
      filesToUpsert: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            path: { type: Type.STRING },
            content: { type: Type.STRING },
          },
          required: ['path', 'content'],
        },
      },
      filesToDelete: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
    },
    required: ['summary', 'explanation', 'filesToUpsert', 'filesToDelete'],
  };

  let usedProvider: ProviderId = requestedProvider === 'auto' ? 'gemini' : requestedProvider;
  let activeModel = getActiveGeminiModel();
  let failoverUsed = false;
  let failoverFrom: ProviderId | undefined;
  let parsed: {
    summary?: string;
    explanation?: string;
    warnings?: string[];
    filesToUpsert?: Array<{ path: string; content: string }>;
    filesToDelete?: string[];
  } = {};

  try {
    const ai = getGeminiClient();
    const shouldTryGeminiFirst = Boolean(ai) && (requestedProvider === 'auto' || requestedProvider === 'gemini');

    if (shouldTryGeminiFirst && ai) {
      try {
        const callModel = async (targetModel: string) => {
          const config = {
            ...buildModelConfig(targetModel, systemInstruction),
            responseMimeType: 'application/json',
            responseSchema,
          };
          return withTimeout(
            ai.models.generateContent({
              model: targetModel,
              contents: userPayload,
              config,
            }),
            45000,
            'App Builder AI'
          );
        };

        let response;
        try {
          response = await callModel(activeModel);
        } catch (firstErr) {
          if (isTransientModelError(firstErr)) {
            markModelCooldown(activeModel);
            activeModel = getAlternateGeminiModel(activeModel);
            response = await callModel(activeModel);
          } else {
            throw firstErr;
          }
        }
        parsed = parseBuilderJson(response.text || '{}');
        usedProvider = 'gemini';
      } catch (geminiErr) {
        // Attempt cross-provider failover if available
        const fallback = await generateProviderReply({
          provider: 'auto',
          systemInstruction: `${systemInstruction}\nOutput strictly valid JSON object matching { "summary": string, "explanation": string, "warnings": string[], "filesToUpsert": [{"path": string, "content": string}], "filesToDelete": string[] } with no markdown text outside JSON.`,
          turns: [{ role: 'user', text: userPayload }],
        }).catch(() => {
          throw geminiErr;
        });
        parsed = parseBuilderJson(fallback.text);
        usedProvider = fallback.provider;
        activeModel = fallback.model;
        failoverUsed = fallback.provider !== 'gemini';
        failoverFrom = failoverUsed ? 'gemini' : undefined;
      }
    } else {
      const reply = await generateProviderReply({
        provider: requestedProvider,
        systemInstruction: `${systemInstruction}\nOutput strictly valid JSON object matching { "summary": string, "explanation": string, "warnings": string[], "filesToUpsert": [{"path": string, "content": string}], "filesToDelete": string[] } with no markdown text outside JSON.`,
        turns: [{ role: 'user', text: userPayload }],
      });
      parsed = parseBuilderJson(reply.text);
      usedProvider = reply.provider;
      activeModel = reply.model;
      failoverUsed = reply.failoverUsed;
      failoverFrom = reply.failoverFrom;
    }

    const upserts = sanitizeFilesArray(parsed.filesToUpsert || []);
    const deletes = Array.isArray(parsed.filesToDelete)
      ? parsed.filesToDelete
          .map((d) => sanitizeBuilderFilePath(String(d)))
          .filter((d): d is string => Boolean(d))
      : [];

    const latencyMs = Date.now() - started;
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: '/api/builder/ai',
      provider: usedProvider,
      model: activeModel,
      status: 200,
      latencyMs,
    });

    res.json({
      summary: parsed.summary || 'Completed request.',
      explanation: parsed.explanation || '',
      warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [],
      filesToUpsert: upserts,
      filesToDelete: deletes,
      provider: usedProvider,
      model: activeModel,
      failoverUsed,
      failoverFrom,
      latencyMs,
    });
  } catch (err) {
    const formatted = formatGeminiError(err);
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: '/api/builder/ai',
      provider: usedProvider,
      model: PRIMARY_GEMINI_MODEL,
      status: formatted.status,
      latencyMs: Date.now() - started,
    });
    res.status(formatted.status).json({ error: sanitizeProviderError(formatted.message) });
  }
});
