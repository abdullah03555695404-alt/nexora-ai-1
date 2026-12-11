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
import { sanitizeBuilderFilePath, type BuilderFileEntry } from './builderRoutes.ts';

export const websiteRoutes = Router();

const VALID_CATEGORIES = new Set(['landing', 'business', 'dashboard', 'form', 'educational']);
const VALID_STACKS = new Set(['html-css-js', 'react-ts']);
const VALID_LANGS = new Set(['en', 'ur', 'ar']);

function sanitizeWebsiteFiles(raw: unknown): BuilderFileEntry[] {
  if (!Array.isArray(raw)) return [];
  const map = new Map<string, string>();
  let total = 0;
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { path?: unknown; content?: unknown };
    const clean = sanitizeBuilderFilePath(String(rec.path || ''));
    if (!clean) continue;
    const text = typeof rec.content === 'string' ? rec.content : String(rec.content || '');
    if (map.size >= 60 || total + text.length > 1_000_000) break;
    total += text.length;
    map.set(clean, text);
  }
  return Array.from(map.entries()).map(([p, content]) => ({ path: p, content }));
}

function sanitizePathList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((p) => sanitizeBuilderFilePath(String(p || '')))
    .filter((p): p is string => Boolean(p))
    .slice(0, 60);
}

function buildWebsiteDeploymentGuide(params: {
  name: string;
  category: string;
  stack: string;
  siteLang: string;
  entryFile: string;
  files: BuilderFileEntry[];
}): string {
  const isReact = params.stack === 'react-ts';
  return `# ${params.name} — Website Deployment Preparation Guide

- **Website Category:** ${params.category}
- **Technology Stack:** ${isReact ? 'React 19 + TypeScript' : 'Responsive HTML5 / CSS3 / Vanilla JavaScript'}
- **Language / Direction:** ${params.siteLang.toUpperCase()} (${params.siteLang === 'ur' || params.siteLang === 'ar' ? 'RTL' : 'LTR'})
- **Entry File:** \`${params.entryFile}\`
- **Included Files:** ${params.files.map((f) => `\`${f.path}\``).join(', ')}

> **Publishing Notice:** Exporting this ZIP packages your verified local website source code cleanly. Your website is **not published live** until you deploy these files to a hosting provider below.

## Option A — Instant Static Hosting (HTML/CSS/JS)
${
  isReact
    ? `1. Install dependencies locally: \`npm install react react-dom && npm install -D vite @vitejs/plugin-react typescript @types/react @types/react-dom\`
2. Build production output: \`npx vite build\` (creates \`dist/\`)
3. Upload the generated \`dist/\` folder to **Vercel**, **Netlify Drop**, or **Cloudflare Pages**.`
    : `1. Preview locally using \`npx serve .\` or Python \`python3 -m http.server 8080\`.
2. Drag and drop this folder directly into **Netlify Drop**, **Cloudflare Pages**, or **Vercel**, or push to a GitHub repository connected to **GitHub Pages**.`
}

## Option B — Pre-Launch Checklist
- Verify title, OpenGraph tags, and brand/contact details inside \`${params.entryFile}\`.
- Test responsive layout at \`375px\` (mobile), \`768px\` (tablet), and \`1280px\` (desktop).
- Connect any contact or booking form action to a real backend endpoint or form service before production traffic.
`;
}

websiteRoutes.get('/website/projects', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.auth!.user!.id;
  const rows = db
    .prepare(
      `SELECT id, name, category, stack, site_lang, design_style, description,
              files_json, locked_paths_json, manual_paths_json, entry_file, updated_at
       FROM website_projects WHERE user_id = ? ORDER BY updated_at DESC LIMIT 60`
    )
    .all(userId) as Array<{
    id: string;
    name: string;
    category: string;
    stack: string;
    site_lang: string;
    design_style: string;
    description: string;
    files_json: string;
    locked_paths_json: string;
    manual_paths_json: string;
    entry_file: string;
    updated_at: number;
  }>;

  res.json({
    projects: rows.map((r) => {
      const parseSafe = <T,>(txt: string, fb: T): T => {
        try {
          return JSON.parse(txt) as T;
        } catch {
          return fb;
        }
      };
      return {
        id: r.id,
        name: r.name,
        category: r.category,
        stack: r.stack,
        siteLang: r.site_lang,
        designStyle: r.design_style,
        description: r.description,
        files: parseSafe(r.files_json, []),
        lockedPaths: parseSafe(r.locked_paths_json, []),
        manualEditedPaths: parseSafe(r.manual_paths_json, []),
        entryFile: r.entry_file,
        updatedAt: r.updated_at,
      };
    }),
  });
});

websiteRoutes.post('/website/projects', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.auth!.user!.id;
  const body = req.body as {
    id?: string;
    name?: string;
    category?: string;
    stack?: string;
    siteLang?: string;
    designStyle?: string;
    description?: string;
    files?: unknown;
    lockedPaths?: unknown;
    manualEditedPaths?: unknown;
    entryFile?: string;
    updatedAt?: number;
  };

  if (!body.id || !body.name) {
    res.status(400).json({ error: 'Website project id and name are required.' });
    return;
  }

  const projectId = String(body.id).slice(0, 80);
  const existing = db
    .prepare('SELECT user_id FROM website_projects WHERE id = ?')
    .get(projectId) as { user_id: string } | undefined;
  if (existing && existing.user_id !== userId) {
    res.status(403).json({ error: 'Forbidden: website project belongs to another user.' });
    return;
  }

  const safeFiles = sanitizeWebsiteFiles(body.files);
  if (safeFiles.length === 0) {
    res.status(400).json({ error: 'Website must include at least one valid file.' });
    return;
  }

  const safeCategory = body.category && VALID_CATEGORIES.has(body.category) ? body.category : 'landing';
  const safeStack = body.stack && VALID_STACKS.has(body.stack) ? body.stack : 'html-css-js';
  const safeLang = body.siteLang && VALID_LANGS.has(body.siteLang) ? body.siteLang : 'en';
  const safeEntry = sanitizeBuilderFilePath(body.entryFile || 'index.html') || safeFiles[0].path;
  const ts = typeof body.updatedAt === 'number' ? body.updatedAt : Date.now();

  db.prepare(
    `INSERT INTO website_projects
      (id, user_id, name, category, stack, site_lang, design_style, description, files_json, locked_paths_json, manual_paths_json, entry_file, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      category = excluded.category,
      stack = excluded.stack,
      site_lang = excluded.site_lang,
      design_style = excluded.design_style,
      description = excluded.description,
      files_json = excluded.files_json,
      locked_paths_json = excluded.locked_paths_json,
      manual_paths_json = excluded.manual_paths_json,
      entry_file = excluded.entry_file,
      updated_at = excluded.updated_at
     WHERE website_projects.user_id = excluded.user_id`
  ).run(
    projectId,
    userId,
    String(body.name).slice(0, 120),
    safeCategory,
    safeStack,
    safeLang,
    String(body.designStyle || 'modern-clean').slice(0, 40),
    String(body.description || '').slice(0, 500),
    JSON.stringify(safeFiles),
    JSON.stringify(sanitizePathList(body.lockedPaths)),
    JSON.stringify(sanitizePathList(body.manualEditedPaths)),
    safeEntry,
    ts
  );

  res.json({ ok: true, updatedAt: ts });
});

websiteRoutes.delete('/website/projects/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.auth!.user!.id;
  const projectId = String(req.params.id || '');
  const existing = db
    .prepare('SELECT user_id FROM website_projects WHERE id = ?')
    .get(projectId) as { user_id: string } | undefined;
  if (existing && existing.user_id !== userId) {
    res.status(403).json({ error: 'Forbidden: website project belongs to another user.' });
    return;
  }
  db.prepare('DELETE FROM website_projects WHERE id = ? AND user_id = ?').run(projectId, userId);
  res.json({ ok: true });
});

websiteRoutes.post('/website/export-zip', rateLimitAi, async (req: AuthedRequest, res: Response) => {
  const {
    name = 'nexora-website',
    category = 'landing',
    stack = 'html-css-js',
    siteLang = 'en',
    entryFile = 'index.html',
    files,
  } = req.body as {
    name?: string;
    category?: string;
    stack?: string;
    siteLang?: string;
    entryFile?: string;
    files?: unknown;
  };

  const safeFiles = sanitizeWebsiteFiles(files);
  if (safeFiles.length === 0) {
    res.status(400).json({ error: 'No valid website files supplied for export.' });
    return;
  }

  const zip = new JSZip();
  for (const file of safeFiles) {
    zip.file(file.path, file.content);
  }
  zip.file(
    'DEPLOYMENT_GUIDE.md',
    buildWebsiteDeploymentGuide({
      name: String(name),
      category: String(category),
      stack: String(stack),
      siteLang: String(siteLang),
      entryFile: String(entryFile),
      files: safeFiles,
    })
  );

  const archive = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const slug =
    String(name)
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'nexora-website';

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${slug}-website.zip"`);
  res.send(archive);
});

function parseWebsiteJson(raw: string): {
  summary?: string;
  designNotes?: string;
  deploymentChecklist?: string[];
  filesToUpsert?: unknown;
  filesToDelete?: unknown;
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
    throw new Error('Website AI did not return valid JSON.');
  }
}

websiteRoutes.post('/website/ai', rateLimitAi, async (req: AuthedRequest, res: Response) => {
  const started = Date.now();
  const {
    mode = 'generate-site',
    prompt,
    category = 'landing',
    stack = 'html-css-js',
    siteLang = 'en',
    designStyle = 'modern-clean',
    preserveManualEdits = true,
    manualEditedPaths = [],
    lockedPaths = [],
    files = [],
    uiLang = 'en',
    provider: rawProvider,
  } = req.body as {
    mode?: 'generate-site' | 'visual-improve' | 'modify-site' | 'translate-rtl';
    prompt?: string;
    category?: string;
    stack?: string;
    siteLang?: string;
    designStyle?: string;
    preserveManualEdits?: boolean;
    manualEditedPaths?: unknown;
    lockedPaths?: unknown;
    files?: unknown;
    uiLang?: string;
    provider?: string;
  };

  const cleanPrompt = String(prompt || '').trim().slice(0, 4000);
  if (!cleanPrompt) {
    res.status(400).json({ error: 'Describe the website or visual changes you want to create.' });
    return;
  }

  const allowedSet = new Set<string>(['auto', ...PROVIDER_PRIORITY]);
  const requestedProvider: ProviderSelectId =
    rawProvider && allowedSet.has(rawProvider) ? (rawProvider as ProviderSelectId) : 'auto';

  const safeFiles = sanitizeWebsiteFiles(files);
  const safeManual = new Set(sanitizePathList(manualEditedPaths));
  const safeLocked = new Set(sanitizePathList(lockedPaths));

  const snapshot = safeFiles
    .slice(0, 16)
    .map((f) => {
      const tag = safeLocked.has(f.path)
        ? ' [LOCKED BY USER — DO NOT MODIFY]'
        : safeManual.has(f.path) && preserveManualEdits
          ? ' [MANUALLY EDITED BY USER — PRESERVE USER COPY/SECTIONS]'
          : '';
      return `--- FILE: ${f.path}${tag} ---\n${f.content.slice(0, 12000)}`;
    })
    .join('\n\n')
    .slice(0, 45000);

  const rtlRule =
    siteLang === 'ur' || siteLang === 'ar'
      ? `Set <html lang="${siteLang}" dir="rtl"> and craft authentic typography/copy in ${
          siteLang === 'ur' ? 'Urdu (اردو)' : 'Arabic (العربية)'
        } with proper RTL spacing.`
      : 'Use clean English website copy with proper <html lang="en" dir="ltr"> semantics.';

  const stackRule =
    stack === 'react-ts'
      ? 'Build as clean React + TypeScript using index.html (<div id="root"></div>), src/styles.css, src/main.tsx, and modular src/App.tsx.'
      : 'Build as crisp semantic HTML/CSS/JS using index.html linking ./styles.css and ./app.js with real interactive client scripts (nav toggle, form validation, filters/tabs as suited).';

  const systemInstruction = `You are NEXORA AI Senior Website Designer & Frontend Architect.
You design complete responsive websites across Landing Pages, Business Sites, Dashboards, Forms, and Educational Websites.
CRITICAL RULES:
1. ${stackRule}
2. ${rtlRule}
3. Target aesthetic: ${designStyle}. Use clean responsive CSS grids, mobile breakpoints, accessible contrast, working buttons/forms, and crisp hierarchy.
4. PRESERVE MANUAL USER CHANGES: ${
    preserveManualEdits
      ? 'Preserve existing custom text copy, prices, phone numbers, headings, form fields, and CSS variables in files tagged [MANUALLY EDITED BY USER]. Never rewrite locked files ([LOCKED BY USER]).'
      : 'Update files cleanly to match the instruction while respecting locked files.'
  }
5. NEVER claim a site is hosted or published on a live public URL. Never include secrets or server code.
6. Return COMPLETE file contents in "filesToUpsert" (never truncate). Write "summary" and "designNotes" in ${
    uiLang === 'ur' ? 'Urdu' : uiLang === 'ar' ? 'Arabic' : 'English'
  }.`;

  const userPayload = [
    `Action Mode: ${mode}`,
    `Website Category: ${category}`,
    `Stack: ${stack}`,
    `Website Language: ${siteLang}`,
    `User Prompt: ${cleanPrompt}`,
    safeFiles.length > 0 ? `\nCurrent Website Files:\n${snapshot}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      summary: { type: Type.STRING },
      designNotes: { type: Type.STRING },
      deploymentChecklist: {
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
    required: ['summary', 'designNotes', 'filesToUpsert', 'filesToDelete'],
  };

  let usedProvider: ProviderId = requestedProvider === 'auto' ? 'gemini' : requestedProvider;
  let activeModel = getActiveGeminiModel();
  let failoverUsed = false;
  let failoverFrom: ProviderId | undefined;
  let parsed: {
    summary?: string;
    designNotes?: string;
    deploymentChecklist?: string[];
    filesToUpsert?: unknown;
    filesToDelete?: unknown;
  } = {};

  try {
    const ai = getGeminiClient();
    const shouldTryGeminiFirst = Boolean(ai) && (requestedProvider === 'auto' || requestedProvider === 'gemini');

    if (shouldTryGeminiFirst && ai) {
      try {
        const invoke = async (model: string) =>
          withTimeout(
            ai.models.generateContent({
              model,
              contents: userPayload,
              config: {
                ...buildModelConfig(model, systemInstruction),
                responseMimeType: 'application/json',
                responseSchema,
              },
            }),
            45000,
            'Website Builder AI'
          );

        let resp;
        try {
          resp = await invoke(activeModel);
        } catch (err) {
          if (isTransientModelError(err)) {
            markModelCooldown(activeModel);
            activeModel = getAlternateGeminiModel(activeModel);
            resp = await invoke(activeModel);
          } else {
            throw err;
          }
        }
        parsed = parseWebsiteJson(resp.text || '{}');
        usedProvider = 'gemini';
      } catch (geminiErr) {
        const fallback = await generateProviderReply({
          provider: 'auto',
          systemInstruction: `${systemInstruction}\nOutput strictly valid JSON matching { "summary": string, "designNotes": string, "deploymentChecklist": string[], "filesToUpsert": [{"path": string, "content": string}], "filesToDelete": string[] } without extra prose outside JSON.`,
          turns: [{ role: 'user', text: userPayload }],
        }).catch(() => {
          throw geminiErr;
        });
        parsed = parseWebsiteJson(fallback.text);
        usedProvider = fallback.provider;
        activeModel = fallback.model;
        failoverUsed = fallback.provider !== 'gemini';
        failoverFrom = failoverUsed ? 'gemini' : undefined;
      }
    } else {
      const reply = await generateProviderReply({
        provider: requestedProvider,
        systemInstruction: `${systemInstruction}\nOutput strictly valid JSON matching { "summary": string, "designNotes": string, "deploymentChecklist": string[], "filesToUpsert": [{"path": string, "content": string}], "filesToDelete": string[] } without extra prose outside JSON.`,
        turns: [{ role: 'user', text: userPayload }],
      });
      parsed = parseWebsiteJson(reply.text);
      usedProvider = reply.provider;
      activeModel = reply.model;
      failoverUsed = reply.failoverUsed;
      failoverFrom = reply.failoverFrom;
    }

    const skippedLocked: string[] = [];
    const upserts = sanitizeWebsiteFiles(parsed.filesToUpsert).filter((f) => {
      if (safeLocked.has(f.path)) {
        skippedLocked.push(f.path);
        return false;
      }
      return true;
    });

    const deletes = sanitizePathList(parsed.filesToDelete).filter((p) => !safeLocked.has(p));

    const latencyMs = Date.now() - started;
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: '/api/website/ai',
      provider: usedProvider,
      model: activeModel,
      status: 200,
      latencyMs,
    });

    res.json({
      summary: parsed.summary || 'Website updated.',
      designNotes: parsed.designNotes || '',
      deploymentChecklist: Array.isArray(parsed.deploymentChecklist) ? parsed.deploymentChecklist : [],
      filesToUpsert: upserts,
      filesToDelete: deletes,
      skippedLocked,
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
      route: '/api/website/ai',
      provider: usedProvider,
      model: PRIMARY_GEMINI_MODEL,
      status: formatted.status,
      latencyMs: Date.now() - started,
    });
    res.status(formatted.status).json({ error: sanitizeProviderError(formatted.message) });
  }
});
