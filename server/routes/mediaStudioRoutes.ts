import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import {
  buildModelConfig,
  formatGeminiError,
  getActiveGeminiModel,
  getGeminiClient,
  IMAGE_GEN_GEMINI_MODEL,
  IMAGE_PRO_GEMINI_MODEL,
  PRIMARY_GEMINI_MODEL,
  VIDEO_GEN_GEMINI_MODEL,
  withTimeout,
} from '../ai/geminiClient.ts';
import {
  generateProviderReply,
  listProviders,
  sanitizeProviderError,
} from '../ai/providerRegistry.ts';
import { env } from '../config/env.ts';
import { db } from '../db/sqlite.ts';
import { rateLimitAi, recordUsageLog, requireAuth, type AuthedRequest } from '../middleware/auth.ts';

export const mediaStudioRoutes = Router();

const SAFE_JOB_ID_REGEX = /^[a-zA-Z0-9._-]{3,128}$/;
const MAX_MEDIA_BASE64_BYTES = 12 * 1024 * 1024;
const MAX_HISTORY_URL_LEN = 380 * 1024;

function isSafeExternalApiUrl(raw: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function safeHistoryUrl(raw: string): string {
  return raw.length <= MAX_HISTORY_URL_LEN
    ? raw
    : raw.startsWith('data:')
      ? ''
      : raw.slice(0, 2048);
}

function recordMediaHistory(params: {
  userId?: string;
  kind: 'image' | 'video';
  prompt: string;
  provider: string;
  model: string;
  aspectRatio: string;
  status: string;
  resultUrl: string;
  error?: string;
  jobId?: string;
}) {
  if (!params.userId) return;
  try {
    const safeUrl = safeHistoryUrl(params.resultUrl);
    db.prepare(
      `INSERT INTO media_generations (id, user_id, kind, prompt, provider, model, aspect_ratio, status, result_url, error, job_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      params.userId,
      params.kind,
      params.prompt.slice(0, 1200),
      params.provider.slice(0, 40),
      params.model.slice(0, 80),
      params.aspectRatio.slice(0, 16),
      params.status.slice(0, 24),
      safeUrl,
      (params.error || '').slice(0, 400),
      (params.jobId || '').slice(0, 128),
      Date.now()
    );

    db.prepare(
      `DELETE FROM media_generations
       WHERE user_id = ? AND kind = ? AND id NOT IN (
         SELECT id FROM media_generations WHERE user_id = ? AND kind = ? ORDER BY created_at DESC LIMIT 40
       )`
    ).run(params.userId, params.kind, params.userId, params.kind);
  } catch {
    // Non-blocking SQLite history logging
  }
}

function updateMediaHistoryByJob(params: {
  userId?: string;
  provider: string;
  jobId: string;
  status: 'completed' | 'failed';
  resultUrl?: string;
  error?: string;
}) {
  if (!params.userId || !params.jobId) return;
  try {
    db.prepare(
      `UPDATE media_generations
       SET status = ?, result_url = ?, error = ?
       WHERE user_id = ? AND provider = ? AND job_id = ?`
    ).run(
      params.status,
      safeHistoryUrl(params.resultUrl || ''),
      (params.error || '').slice(0, 400),
      params.userId,
      params.provider.slice(0, 40),
      params.jobId.slice(0, 128)
    );
  } catch {
    // Non-blocking SQLite history update
  }
}

function cleanBase64Payload(raw: string): string {
  return raw.replace(/^data:[^;]+;base64,/, '');
}

function exceedsMediaLimit(raw: string): boolean {
  const clean = cleanBase64Payload(raw);
  return Buffer.byteLength(clean, 'base64') > MAX_MEDIA_BASE64_BYTES;
}

function sanitizeImageMime(mime?: string): string {
  return mime && /^image\/(png|jpeg|jpg|webp|gif)$/i.test(mime) ? mime : 'image/png';
}

function sanitizeAspectRatio(ratio?: string, allowExtended = false): string {
  const standard = ['1:1', '3:4', '4:3', '9:16', '16:9'];
  const extended = [...standard, '1:4', '1:8', '4:1', '8:1'];
  const list = allowExtended ? extended : standard;
  return ratio && list.includes(ratio) ? ratio : '1:1';
}

mediaStudioRoutes.get('/studio/capabilities', (_req: AuthedRequest, res: Response) => {
  const anyTextReady = listProviders().some((p) => p.configured);
  const geminiVisionReady = Boolean(env.geminiApiKey || env.openRouterApiKey || env.openAiApiKey);
  const geminiPaidMediaReady = Boolean(env.geminiApiKey && env.enablePaidGeminiMedia);

  res.status(200).json({
    local: {
      imageCanvasEditor: true,
      imageChromaBgRemoval: true,
      imageAutoEnhance: true,
      videoFfmpegWasm: true,
      videoCanvasFallback: true,
    },
    ai: {
      promptEnhancer: {
        ready: anyTextReady,
        free: true,
        provider: env.geminiApiKey ? 'gemini' : 'multi-ai',
        model: PRIMARY_GEMINI_MODEL,
      },
      visionOcr: {
        ready: geminiVisionReady,
        free: true,
        provider: env.geminiApiKey ? 'gemini' : 'multi-ai',
        model: PRIMARY_GEMINI_MODEL,
      },
      imageGeneration: {
        gemini: {
          ready: geminiPaidMediaReady,
          requiresPaidKey: true,
          models: [IMAGE_GEN_GEMINI_MODEL, IMAGE_PRO_GEMINI_MODEL],
          envRequired: 'GEMINI_API_KEY + ENABLE_PAID_GEMINI_MEDIA=true',
        },
        openai: {
          ready: Boolean(env.openAiApiKey),
          requiresPaidKey: true,
          models: ['gpt-image-1'],
          envRequired: 'OPENAI_API_KEY',
        },
        custom: {
          ready: Boolean(isSafeExternalApiUrl(env.imageApiUrl) && env.imageApiKey),
          requiresPaidKey: true,
          models: [env.imageModel || 'gpt-image-1'],
          envRequired: 'IMAGE_API_URL + IMAGE_API_KEY',
        },
      },
      backgroundRemovalApi: {
        removebg: {
          ready: Boolean(env.removeBgApiKey),
          requiresPaidKey: true,
          envRequired: 'REMOVEBG_API_KEY',
        },
      },
      videoGeneration: {
        gemini: {
          ready: geminiPaidMediaReady,
          requiresPaidKey: true,
          models: [VIDEO_GEN_GEMINI_MODEL],
          envRequired: 'GEMINI_API_KEY + ENABLE_PAID_GEMINI_MEDIA=true',
        },
        runway: {
          ready: Boolean(env.runwayApiKey),
          requiresPaidKey: true,
          models: ['gen4_turbo'],
          envRequired: 'RUNWAY_API_KEY',
        },
        replicate: {
          ready: Boolean(env.replicateApiToken),
          requiresPaidKey: true,
          models: ['wan-2.1 / minivid'],
          envRequired: 'REPLICATE_API_TOKEN',
        },
        custom: {
          ready: Boolean(isSafeExternalApiUrl(env.videoCreateUrl) && env.videoApiKey),
          requiresPaidKey: true,
          models: ['custom-rest-video'],
          envRequired: 'VIDEO_CREATE_URL + VIDEO_API_KEY',
        },
      },
    },
  });
});

mediaStudioRoutes.get('/studio/history', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.auth!.user!.id;
  const kind = req.query.kind === 'video' ? 'video' : req.query.kind === 'image' ? 'image' : null;
  const rows = kind
    ? db
        .prepare(
          'SELECT id, kind, prompt, provider, model, aspect_ratio, status, result_url, error, created_at FROM media_generations WHERE user_id = ? AND kind = ? ORDER BY created_at DESC LIMIT 40'
        )
        .all(userId, kind)
    : db
        .prepare(
          'SELECT id, kind, prompt, provider, model, aspect_ratio, status, result_url, error, created_at FROM media_generations WHERE user_id = ? ORDER BY created_at DESC LIMIT 40'
        )
        .all(userId);
  res.json({ items: rows });
});

mediaStudioRoutes.delete('/studio/history/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.auth!.user!.id;
  const id = String(req.params.id || '');
  const existing = db
    .prepare('SELECT user_id FROM media_generations WHERE id = ?')
    .get(id) as { user_id: string } | undefined;
  if (existing && existing.user_id !== userId) {
    res.status(403).json({ error: 'Forbidden: media record belongs to another user.' });
    return;
  }
  db.prepare('DELETE FROM media_generations WHERE id = ? AND user_id = ?').run(id, userId);
  res.json({ ok: true });
});

mediaStudioRoutes.post('/studio/prompt-enhance', rateLimitAi, async (req: AuthedRequest, res: Response) => {
  const started = Date.now();
  const { prompt, medium = 'image', lang = 'en' } = req.body as {
    prompt?: string;
    medium?: 'image' | 'video';
    lang?: string;
  };
  const cleanPrompt = (prompt || '').trim().slice(0, 1500);
  if (!cleanPrompt) {
    res.status(400).json({ error: 'Prompt text is required.' });
    return;
  }

  try {
    const systemInstruction =
      medium === 'video'
        ? 'You are a cinematography and AI video prompt director. Rewrite the user idea into a single crisp, visual video prompt specifying subject, camera motion, lighting, framing, and mood. Output ONLY the enhanced prompt.'
        : 'You are an art director for AI image generation. Rewrite the user idea into a single detailed, photorealistic or stylized visual prompt covering subject, composition, lighting, color palette, and texture. Output ONLY the enhanced prompt.';

    const reply = await generateProviderReply({
      provider: 'auto',
      systemInstruction,
      turns: [{ role: 'user', text: `Language context: ${lang}. Original idea: ${cleanPrompt}` }],
    });

    const latencyMs = Date.now() - started;
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: '/api/studio/prompt-enhance',
      provider: reply.provider,
      model: reply.model,
      status: 200,
      latencyMs,
    });
    res.json({
      enhancedPrompt: (reply.text || cleanPrompt).trim(),
      provider: reply.provider,
      model: reply.model,
      failoverUsed: reply.failoverUsed,
      latencyMs,
    });
  } catch (err) {
    const formatted = formatGeminiError(err);
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: '/api/studio/prompt-enhance',
      provider: 'auto',
      model: PRIMARY_GEMINI_MODEL,
      status: formatted.status,
      latencyMs: Date.now() - started,
    });
    res.status(formatted.status).json({ error: sanitizeProviderError(formatted.message) });
  }
});

mediaStudioRoutes.post('/studio/image/generate', rateLimitAi, async (req: AuthedRequest, res: Response) => {
  const started = Date.now();
  const {
    prompt,
    provider = 'gemini',
    model,
    aspectRatio = '1:1',
    imageSize = '1K',
  } = req.body as {
    prompt?: string;
    provider?: 'gemini' | 'openai' | 'custom';
    model?: string;
    aspectRatio?: string;
    imageSize?: '1K' | '2K' | '4K';
  };

  const cleanPrompt = (prompt || '').trim().slice(0, 3000);
  if (!cleanPrompt) {
    res.status(400).json({ error: 'Image prompt is required.' });
    return;
  }

  if (provider === 'custom') {
    if (!isSafeExternalApiUrl(env.imageApiUrl) || !env.imageApiKey) {
      res.status(503).json({
        error: 'Custom Image API is not configured. Set valid public IMAGE_API_URL and IMAGE_API_KEY in server environment variables.',
      });
      return;
    }

    try {
      const sizeMap: Record<string, string> = {
        '1:1': '1024x1024',
        '16:9': '1536x1024',
        '9:16': '1024x1536',
        '4:3': '1536x1024',
        '3:4': '1024x1536',
      };
      const chosenCustomModel = (model || env.imageModel || 'gpt-image-1').slice(0, 80);
      const resp = await fetch(env.imageApiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.imageApiKey}`,
        },
        body: JSON.stringify({
          model: chosenCustomModel,
          prompt: cleanPrompt,
          n: 1,
          size: sizeMap[aspectRatio] || '1024x1024',
          response_format: 'b64_json',
        }),
        signal: AbortSignal.timeout(90000),
      });
      const json = (await resp.json()) as {
        data?: Array<{ b64_json?: string; url?: string }>;
        url?: string;
        image_url?: string;
        error?: { message?: string } | string;
      };
      if (!resp.ok) {
        const msg = typeof json.error === 'string' ? json.error : json.error?.message;
        res.status(resp.status).json({ error: msg || `Custom Image API HTTP ${resp.status}` });
        return;
      }
      const item = json.data?.[0];
      const imageDataUrl = item?.b64_json
        ? `data:image/png;base64,${item.b64_json}`
        : item?.url || json.url || json.image_url || '';
      if (!imageDataUrl) {
        res.status(502).json({ error: 'Custom Image API did not return image output.' });
        return;
      }
      const latencyMs = Date.now() - started;
      recordUsageLog({
        actorKey: req.auth?.actorKey || 'ip:local',
        userId: req.auth?.user?.id,
        route: '/api/studio/image/generate',
        provider: 'custom',
        model: chosenCustomModel,
        status: 200,
        latencyMs,
      });
      recordMediaHistory({
        userId: req.auth?.user?.id,
        kind: 'image',
        prompt: cleanPrompt,
        provider: 'custom',
        model: chosenCustomModel,
        aspectRatio: sanitizeAspectRatio(aspectRatio),
        status: 'completed',
        resultUrl: imageDataUrl,
      });
      res.json({ imageDataUrl, mimeType: 'image/png', provider: 'custom', model: chosenCustomModel, latencyMs });
      return;
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Custom image API failed.' });
      return;
    }
  }

  if (provider === 'openai') {
    if (!env.openAiApiKey) {
      res.status(503).json({
        error: 'OPENAI_API_KEY is not configured on the server. Add it in server secrets to use OpenAI image generation.',
      });
      return;
    }

    try {
      const sizeMap: Record<string, string> = {
        '1:1': '1024x1024',
        '16:9': '1536x1024',
        '9:16': '1024x1536',
        '4:3': '1536x1024',
        '3:4': '1024x1536',
      };
      const resp = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.openAiApiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-image-1',
          prompt: cleanPrompt,
          size: sizeMap[aspectRatio] || '1024x1024',
        }),
        signal: AbortSignal.timeout(90000),
      });
      const json = (await resp.json()) as {
        data?: Array<{ b64_json?: string; url?: string }>;
        error?: { message?: string };
      };
      if (!resp.ok) {
        res.status(resp.status).json({ error: json.error?.message || `OpenAI HTTP ${resp.status}` });
        return;
      }
      const item = json.data?.[0];
      const imageDataUrl = item?.b64_json
        ? `data:image/png;base64,${item.b64_json}`
        : item?.url || '';
      if (!imageDataUrl) {
        res.status(502).json({ error: 'OpenAI did not return image output.' });
        return;
      }
      const latencyMs = Date.now() - started;
      recordUsageLog({
        actorKey: req.auth?.actorKey || 'ip:local',
        userId: req.auth?.user?.id,
        route: '/api/studio/image/generate',
        provider: 'openai',
        model: 'gpt-image-1',
        status: 200,
        latencyMs,
      });
      recordMediaHistory({
        userId: req.auth?.user?.id,
        kind: 'image',
        prompt: cleanPrompt,
        provider: 'openai',
        model: 'gpt-image-1',
        aspectRatio: sanitizeAspectRatio(aspectRatio),
        status: 'completed',
        resultUrl: imageDataUrl,
      });
      res.json({ imageDataUrl, mimeType: 'image/png', provider: 'openai', model: 'gpt-image-1', latencyMs });
      return;
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'OpenAI image generation failed.' });
      return;
    }
  }

  // Gemini Image Generation
  if (!env.geminiApiKey) {
    res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    return;
  }
  if (!env.enablePaidGeminiMedia) {
    res.status(402).json({
      requiresPaidKey: true,
      error:
        'AI image generation with Gemini image models requires a billing-enabled API key and ENABLE_PAID_GEMINI_MEDIA=true in server environment variables. Local Canvas Editor, Chroma Background Removal, Auto Enhance, and Vision OCR remain active and free.',
    });
    return;
  }

  const ai = getGeminiClient()!;
  const chosenModel = model === IMAGE_PRO_GEMINI_MODEL ? IMAGE_PRO_GEMINI_MODEL : IMAGE_GEN_GEMINI_MODEL;
  const safeRatio = sanitizeAspectRatio(aspectRatio, chosenModel === IMAGE_PRO_GEMINI_MODEL);

  try {
    const config: Record<string, unknown> = {
      imageConfig:
        chosenModel === IMAGE_PRO_GEMINI_MODEL
          ? {
              aspectRatio: safeRatio,
              imageSize: imageSize === '2K' || imageSize === '4K' ? imageSize : '1K',
            }
          : { aspectRatio: safeRatio },
    };

    const response = await withTimeout(
      ai.models.generateContent({
        model: chosenModel,
        contents: { parts: [{ text: cleanPrompt }] },
        config,
      }),
      90000,
      'Gemini image generation'
    );

    let imageDataUrl = '';
    let mimeType = 'image/png';
    let noteText = '';
    for (const part of response.candidates?.[0]?.content?.parts ?? []) {
      if (part.inlineData?.data) {
        mimeType = part.inlineData.mimeType || 'image/png';
        imageDataUrl = `data:${mimeType};base64,${part.inlineData.data}`;
      } else if (part.text) {
        noteText += part.text;
      }
    }

    if (!imageDataUrl) {
      res.status(502).json({ error: noteText || 'Gemini did not return generated image bytes.' });
      return;
    }

    const latencyMs = Date.now() - started;
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: '/api/studio/image/generate',
      provider: 'gemini',
      model: chosenModel,
      status: 200,
      latencyMs,
    });
    recordMediaHistory({
      userId: req.auth?.user?.id,
      kind: 'image',
      prompt: cleanPrompt,
      provider: 'gemini',
      model: chosenModel,
      aspectRatio: safeRatio,
      status: 'completed',
      resultUrl: imageDataUrl,
    });
    res.json({ imageDataUrl, mimeType, text: noteText, provider: 'gemini', model: chosenModel, latencyMs });
  } catch (err) {
    const formatted = formatGeminiError(err);
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: '/api/studio/image/generate',
      provider: 'gemini',
      model: chosenModel,
      status: formatted.status,
      latencyMs: Date.now() - started,
    });
    res.status(formatted.status).json({ error: formatted.message });
  }
});

mediaStudioRoutes.post('/studio/image/edit', rateLimitAi, async (req: AuthedRequest, res: Response) => {
  const started = Date.now();
  const {
    imageBase64,
    mimeType = 'image/png',
    instruction,
    model,
    aspectRatio,
  } = req.body as {
    imageBase64?: string;
    mimeType?: string;
    instruction?: string;
    model?: string;
    aspectRatio?: string;
  };

  if (!imageBase64 || typeof imageBase64 !== 'string') {
    res.status(400).json({ error: 'Source image data is required.' });
    return;
  }
  if (exceedsMediaLimit(imageBase64)) {
    res.status(413).json({ error: 'Source image exceeds the 12 MB limit.' });
    return;
  }
  const cleanInstruction = (instruction || '').trim().slice(0, 2000);
  if (!cleanInstruction) {
    res.status(400).json({ error: 'Edit instruction is required.' });
    return;
  }
  if (!env.geminiApiKey) {
    res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    return;
  }
  if (!env.enablePaidGeminiMedia) {
    res.status(402).json({
      requiresPaidKey: true,
      error:
        'AI instruction-based image editing requires a billing-enabled GEMINI_API_KEY and ENABLE_PAID_GEMINI_MEDIA=true in server environment variables. Client-side crop, filters, chroma background removal, auto-enhance, and text overlays work free locally.',
    });
    return;
  }

  const ai = getGeminiClient()!;
  const chosenModel = model === IMAGE_PRO_GEMINI_MODEL ? IMAGE_PRO_GEMINI_MODEL : IMAGE_GEN_GEMINI_MODEL;
  const safeMime = sanitizeImageMime(mimeType);
  const cleanData = cleanBase64Payload(imageBase64);

  try {
    const config: Record<string, unknown> = {};
    if (aspectRatio) {
      config.imageConfig = { aspectRatio: sanitizeAspectRatio(aspectRatio, chosenModel === IMAGE_PRO_GEMINI_MODEL) };
    }

    const response = await withTimeout(
      ai.models.generateContent({
        model: chosenModel,
        contents: {
          parts: [
            { inlineData: { data: cleanData, mimeType: safeMime } },
            { text: cleanInstruction },
          ],
        },
        config,
      }),
      90000,
      'Gemini image edit'
    );

    let imageDataUrl = '';
    let outMime = 'image/png';
    let noteText = '';
    for (const part of response.candidates?.[0]?.content?.parts ?? []) {
      if (part.inlineData?.data) {
        outMime = part.inlineData.mimeType || 'image/png';
        imageDataUrl = `data:${outMime};base64,${part.inlineData.data}`;
      } else if (part.text) {
        noteText += part.text;
      }
    }

    if (!imageDataUrl) {
      res.status(502).json({ error: noteText || 'Model did not return an edited image.' });
      return;
    }

    const latencyMs = Date.now() - started;
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: '/api/studio/image/edit',
      provider: 'gemini',
      model: chosenModel,
      status: 200,
      latencyMs,
    });
    recordMediaHistory({
      userId: req.auth?.user?.id,
      kind: 'image',
      prompt: `[Edit] ${cleanInstruction}`,
      provider: 'gemini',
      model: chosenModel,
      aspectRatio: aspectRatio || 'custom',
      status: 'completed',
      resultUrl: imageDataUrl,
    });
    res.json({ imageDataUrl, mimeType: outMime, text: noteText, model: chosenModel, latencyMs });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

mediaStudioRoutes.post('/studio/image/remove-bg', rateLimitAi, async (req: AuthedRequest, res: Response) => {
  const started = Date.now();
  const { imageBase64 } = req.body as { imageBase64?: string };
  if (!imageBase64 || typeof imageBase64 !== 'string') {
    res.status(400).json({ error: 'Image data is required.' });
    return;
  }
  if (exceedsMediaLimit(imageBase64)) {
    res.status(413).json({ error: 'Image payload exceeds the 12 MB limit.' });
    return;
  }

  if (!env.removeBgApiKey) {
    res.status(503).json({
      error:
        'REMOVEBG_API_KEY is not configured on the server. Use the free Local Smart Chroma Background Remover tab directly in Image Studio, or add REMOVEBG_API_KEY in server secrets for neural cutout.',
    });
    return;
  }

  try {
    const buf = Buffer.from(cleanBase64Payload(imageBase64), 'base64');
    const form = new FormData();
    form.append('image_file', new Blob([buf], { type: 'image/png' }), 'input.png');
    form.append('size', 'auto');

    const resp = await fetch('https://api.remove.bg/v1.0/removebg', {
      method: 'POST',
      headers: { 'X-Api-Key': env.removeBgApiKey },
      body: form,
      signal: AbortSignal.timeout(45000),
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      res.status(resp.status).json({ error: errText.slice(0, 220) || `Remove.bg HTTP ${resp.status}` });
      return;
    }

    const outBuf = Buffer.from(await resp.arrayBuffer());
    const imageDataUrl = `data:image/png;base64,${outBuf.toString('base64')}`;
    const latencyMs = Date.now() - started;
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: '/api/studio/image/remove-bg',
      provider: 'removebg',
      model: 'removebg-v1',
      status: 200,
      latencyMs,
    });
    res.json({ imageDataUrl, provider: 'removebg', latencyMs });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Background removal API error.' });
  }
});

mediaStudioRoutes.post('/studio/video/generate', rateLimitAi, async (req: AuthedRequest, res: Response) => {
  const started = Date.now();
  const {
    prompt,
    provider = 'gemini',
    aspectRatio = '16:9',
    duration = '5s',
    resolution = '720p',
    imageBase64,
    imageMimeType,
  } = req.body as {
    prompt?: string;
    provider?: 'gemini' | 'runway' | 'replicate' | 'custom';
    aspectRatio?: '16:9' | '9:16';
    duration?: string;
    resolution?: '360p' | '720p' | '1080p';
    imageBase64?: string;
    imageMimeType?: string;
  };

  const cleanPrompt = (prompt || '').trim().slice(0, 2000);
  if (!cleanPrompt) {
    res.status(400).json({ error: 'Video prompt is required.' });
    return;
  }
  if (imageBase64 && typeof imageBase64 === 'string' && exceedsMediaLimit(imageBase64)) {
    res.status(413).json({ error: 'Reference image exceeds the 12 MB limit.' });
    return;
  }

  if (provider === 'custom') {
    if (!isSafeExternalApiUrl(env.videoCreateUrl) || !env.videoApiKey) {
      res.status(503).json({
        error: 'Custom Video REST API is not configured. Set valid public VIDEO_CREATE_URL and VIDEO_API_KEY in server environment variables.',
      });
      return;
    }
    try {
      const resp = await fetch(env.videoCreateUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.videoApiKey}`,
        },
        body: JSON.stringify({
          prompt: cleanPrompt,
          aspect_ratio: aspectRatio === '9:16' ? '9:16' : '16:9',
          duration_seconds: duration === '10s' ? 10 : duration === '8s' ? 8 : 5,
          resolution,
        }),
        signal: AbortSignal.timeout(30000),
      });
      const json = (await resp.json()) as {
        id?: string;
        job_id?: string;
        status?: string;
        video_url?: string;
        url?: string;
        error?: string;
      };
      if (!resp.ok) {
        res.status(resp.status || 502).json({ error: json.error || `Custom Video API HTTP ${resp.status}` });
        return;
      }
      const directUrl = json.video_url || json.url;
      if (directUrl) {
        recordMediaHistory({
          userId: req.auth?.user?.id,
          kind: 'video',
          prompt: cleanPrompt,
          provider: 'custom',
          model: 'custom-rest-video',
          aspectRatio,
          status: 'completed',
          resultUrl: directUrl,
        });
        res.json({
          status: 'completed',
          provider: 'custom',
          jobId: json.id || json.job_id || crypto.randomUUID(),
          videoUrl: directUrl,
          model: 'custom-rest-video',
        });
        return;
      }
      const jobId = json.id || json.job_id;
      if (!jobId) {
        res.status(502).json({ error: 'Custom Video API returned neither a job ID nor video URL.' });
        return;
      }
      recordMediaHistory({
        userId: req.auth?.user?.id,
        kind: 'video',
        prompt: cleanPrompt,
        provider: 'custom',
        model: 'custom-rest-video',
        aspectRatio,
        status: json.status || 'processing',
        resultUrl: '',
        jobId,
      });
      res.json({ status: 'processing', provider: 'custom', jobId, model: 'custom-rest-video' });
      return;
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Custom video request failed.' });
      return;
    }
  }

  if (provider === 'runway') {
    if (!env.runwayApiKey) {
      res.status(503).json({
        error: 'RUNWAY_API_KEY is not configured on the server. Add RUNWAY_API_KEY in server secrets to generate videos with Runway.',
      });
      return;
    }
    try {
      const payload: Record<string, unknown> = {
        model: 'gen4_turbo',
        promptText: cleanPrompt,
        ratio: aspectRatio === '9:16' ? '720:1280' : '1280:720',
        duration: duration === '10s' ? 10 : 5,
      };
      if (imageBase64) {
        payload.promptImage = imageBase64.startsWith('data:')
          ? imageBase64
          : `data:${sanitizeImageMime(imageMimeType)};base64,${imageBase64}`;
      }
      const resp = await fetch('https://api.dev.runwayml.com/v1/image_to_video', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.runwayApiKey}`,
          'X-Runway-Version': '2024-11-06',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30000),
      });
      const json = (await resp.json()) as { id?: string; error?: string };
      if (!resp.ok || !json.id) {
        res.status(resp.status || 502).json({ error: json.error || `Runway HTTP ${resp.status}` });
        return;
      }
      recordMediaHistory({
        userId: req.auth?.user?.id,
        kind: 'video',
        prompt: cleanPrompt,
        provider: 'runway',
        model: 'gen4_turbo',
        aspectRatio,
        status: 'processing',
        resultUrl: '',
        jobId: json.id,
      });
      res.json({ status: 'processing', provider: 'runway', jobId: json.id, model: 'gen4_turbo' });
      return;
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Runway video request failed.' });
      return;
    }
  }

  if (provider === 'replicate') {
    if (!env.replicateApiToken) {
      res.status(503).json({
        error: 'REPLICATE_API_TOKEN is not configured on the server.',
      });
      return;
    }
    try {
      const resp = await fetch('https://api.replicate.com/v1/models/wavespeedai/wan-2.1-t2v-480p/predictions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.replicateApiToken}`,
        },
        body: JSON.stringify({
          input: {
            prompt: cleanPrompt,
            aspect_ratio: aspectRatio === '9:16' ? '9:16' : '16:9',
          },
        }),
        signal: AbortSignal.timeout(30000),
      });
      const json = (await resp.json()) as { id?: string; detail?: string };
      if (!resp.ok || !json.id) {
        res.status(resp.status || 502).json({ error: json.detail || `Replicate HTTP ${resp.status}` });
        return;
      }
      recordMediaHistory({
        userId: req.auth?.user?.id,
        kind: 'video',
        prompt: cleanPrompt,
        provider: 'replicate',
        model: 'wan-2.1-t2v-480p',
        aspectRatio,
        status: 'processing',
        resultUrl: '',
        jobId: json.id,
      });
      res.json({ status: 'processing', provider: 'replicate', jobId: json.id, model: 'wan-2.1-t2v-480p' });
      return;
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Replicate request failed.' });
      return;
    }
  }

  // Gemini Omni Flash (gemini-omni-1.2-flash) via Interactions API
  if (!env.geminiApiKey) {
    res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    return;
  }
  if (!env.enablePaidGeminiMedia) {
    res.status(402).json({
      requiresPaidKey: true,
      error:
        'AI video generation (gemini-omni-1.2-flash) requires a billing-enabled GEMINI_API_KEY and ENABLE_PAID_GEMINI_MEDIA=true in server environment variables. All local FFmpeg.wasm video editing, merging, subtitles, audio mixing/extraction, and export features are active and free.',
    });
    return;
  }

  const ai = getGeminiClient()!;
  try {
    const safeDuration = ['3s', '5s', '8s', '10s'].includes(duration) ? duration : '5s';
    const safeRes = resolution === '360p' || resolution === '1080p' ? resolution : '720p';
    const inputPayload = imageBase64
      ? [
          {
            type: 'image' as const,
            mime_type: sanitizeImageMime(imageMimeType),
            data: cleanBase64Payload(imageBase64),
          },
          { type: 'text' as const, text: cleanPrompt },
        ]
      : cleanPrompt;

    const interaction = await ai.interactions.create({
      model: VIDEO_GEN_GEMINI_MODEL,
      input: inputPayload,
      background: true,
      store: true,
      stream: false,
      response_format: {
        type: 'video',
        aspect_ratio: aspectRatio === '9:16' ? '9:16' : '16:9',
        duration: safeDuration,
        resolution: safeRes,
      },
    });

    const videoPart = interaction.output_video;
    if (videoPart?.data) {
      const mimeType = videoPart.mime_type || 'video/mp4';
      const latencyMs = Date.now() - started;
      const videoDataUrl = `data:${mimeType};base64,${videoPart.data}`;
      recordUsageLog({
        actorKey: req.auth?.actorKey || 'ip:local',
        userId: req.auth?.user?.id,
        route: '/api/studio/video/generate',
        provider: 'gemini',
        model: VIDEO_GEN_GEMINI_MODEL,
        status: 200,
        latencyMs,
      });
      recordMediaHistory({
        userId: req.auth?.user?.id,
        kind: 'video',
        prompt: cleanPrompt,
        provider: 'gemini',
        model: VIDEO_GEN_GEMINI_MODEL,
        aspectRatio,
        status: 'completed',
        resultUrl: videoDataUrl,
      });
      res.json({
        status: 'completed',
        provider: 'gemini',
        jobId: interaction.id,
        videoDataUrl,
        mimeType,
        model: VIDEO_GEN_GEMINI_MODEL,
        latencyMs,
      });
      return;
    }

    if (interaction.id) {
      recordMediaHistory({
        userId: req.auth?.user?.id,
        kind: 'video',
        prompt: cleanPrompt,
        provider: 'gemini',
        model: VIDEO_GEN_GEMINI_MODEL,
        aspectRatio,
        status: interaction.status || 'processing',
        resultUrl: '',
        jobId: interaction.id,
      });
    }
    res.json({
      status: interaction.status || 'in_progress',
      provider: 'gemini',
      jobId: interaction.id,
      model: VIDEO_GEN_GEMINI_MODEL,
    });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

mediaStudioRoutes.get('/studio/video/status/:provider/:jobId', rateLimitAi, async (req: AuthedRequest, res: Response) => {
  const provider = String(req.params.provider || '');
  const jobId = String(req.params.jobId || '');
  if (!SAFE_JOB_ID_REGEX.test(jobId)) {
    res.status(400).json({ error: 'Invalid job identifier.' });
    return;
  }

  const jobOwnerRow = db
    .prepare('SELECT user_id FROM media_generations WHERE provider = ? AND job_id = ? LIMIT 1')
    .get(provider, jobId) as { user_id: string } | undefined;
  if (jobOwnerRow && jobOwnerRow.user_id !== req.auth?.user?.id && req.auth?.role !== 'admin') {
    res.status(403).json({ error: 'Forbidden: video job belongs to another user.' });
    return;
  }

  if (provider === 'runway') {
    if (!env.runwayApiKey) {
      res.status(503).json({ error: 'RUNWAY_API_KEY is not configured.' });
      return;
    }
    try {
      const resp = await fetch(`https://api.dev.runwayml.com/v1/tasks/${encodeURIComponent(jobId)}`, {
        headers: {
          Authorization: `Bearer ${env.runwayApiKey}`,
          'X-Runway-Version': '2024-11-06',
        },
        signal: AbortSignal.timeout(15000),
      });
      const json = (await resp.json()) as { status?: string; output?: string[]; failure?: string };
      if (json.status === 'SUCCEEDED' && json.output?.[0]) {
        updateMediaHistoryByJob({
          userId: req.auth?.user?.id,
          provider: 'runway',
          jobId,
          status: 'completed',
          resultUrl: json.output[0],
        });
        res.json({ status: 'completed', videoUrl: json.output[0] });
        return;
      }
      if (json.status === 'FAILED') {
        updateMediaHistoryByJob({
          userId: req.auth?.user?.id,
          provider: 'runway',
          jobId,
          status: 'failed',
          error: json.failure || 'Runway generation failed.',
        });
        res.json({ status: 'failed', error: json.failure || 'Runway generation failed.' });
        return;
      }
      res.json({ status: 'processing', rawStatus: json.status });
      return;
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Runway status check failed.' });
      return;
    }
  }

  if (provider === 'replicate') {
    if (!env.replicateApiToken) {
      res.status(503).json({ error: 'REPLICATE_API_TOKEN is not configured.' });
      return;
    }
    try {
      const resp = await fetch(`https://api.replicate.com/v1/predictions/${encodeURIComponent(jobId)}`, {
        headers: { Authorization: `Bearer ${env.replicateApiToken}` },
        signal: AbortSignal.timeout(15000),
      });
      const json = (await resp.json()) as { status?: string; output?: string | string[]; error?: string };
      const outUrl = Array.isArray(json.output) ? json.output[0] : json.output;
      if (json.status === 'succeeded' && outUrl) {
        updateMediaHistoryByJob({
          userId: req.auth?.user?.id,
          provider: 'replicate',
          jobId,
          status: 'completed',
          resultUrl: outUrl,
        });
        res.json({ status: 'completed', videoUrl: outUrl });
        return;
      }
      if (json.status === 'failed' || json.status === 'canceled') {
        updateMediaHistoryByJob({
          userId: req.auth?.user?.id,
          provider: 'replicate',
          jobId,
          status: 'failed',
          error: json.error || 'Replicate generation failed.',
        });
        res.json({ status: 'failed', error: json.error || 'Replicate generation failed.' });
        return;
      }
      res.json({ status: 'processing', rawStatus: json.status });
      return;
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Replicate status check failed.' });
      return;
    }
  }

  if (provider === 'gemini') {
    if (!env.geminiApiKey || !env.enablePaidGeminiMedia) {
      res.status(402).json({ error: 'Paid Gemini media is not enabled.' });
      return;
    }
    try {
      const ai = getGeminiClient()!;
      const interaction = await ai.interactions.get(jobId);
      if (interaction.status === 'completed' && interaction.output_video?.data) {
        const mimeType = interaction.output_video.mime_type || 'video/mp4';
        const videoDataUrl = `data:${mimeType};base64,${interaction.output_video.data}`;
        updateMediaHistoryByJob({
          userId: req.auth?.user?.id,
          provider: 'gemini',
          jobId,
          status: 'completed',
          resultUrl: videoDataUrl,
        });
        res.json({
          status: 'completed',
          videoDataUrl,
          mimeType,
        });
        return;
      }
      if (interaction.status === 'failed' || interaction.status === 'cancelled') {
        updateMediaHistoryByJob({
          userId: req.auth?.user?.id,
          provider: 'gemini',
          jobId,
          status: 'failed',
          error: 'Gemini video generation failed or was cancelled.',
        });
        res.json({ status: 'failed', error: 'Gemini video generation failed or was cancelled.' });
        return;
      }
      res.json({ status: 'processing', rawStatus: interaction.status });
      return;
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
      return;
    }
  }

  if (provider === 'custom') {
    const statusUrl = env.videoStatusUrlTemplate
      ? env.videoStatusUrlTemplate.replace('{job_id}', encodeURIComponent(jobId))
      : env.videoCreateUrl
        ? `${env.videoCreateUrl.replace(/\/$/, '')}/${encodeURIComponent(jobId)}`
        : '';
    if (!isSafeExternalApiUrl(statusUrl) || !env.videoApiKey) {
      res.status(503).json({ error: 'Custom Video status endpoint or VIDEO_API_KEY is not configured.' });
      return;
    }
    try {
      const resp = await fetch(statusUrl, {
        headers: { Authorization: `Bearer ${env.videoApiKey}` },
        signal: AbortSignal.timeout(15000),
      });
      const json = (await resp.json()) as {
        status?: string;
        video_url?: string;
        url?: string;
        output?: string | string[];
        error?: string;
      };
      const outUrl = json.video_url || json.url || (Array.isArray(json.output) ? json.output[0] : json.output);
      const st = String(json.status || '').toLowerCase();
      if ((st === 'completed' || st === 'succeeded' || st === 'done') && outUrl) {
        updateMediaHistoryByJob({
          userId: req.auth?.user?.id,
          provider: 'custom',
          jobId,
          status: 'completed',
          resultUrl: outUrl,
        });
        res.json({ status: 'completed', videoUrl: outUrl });
        return;
      }
      if (st === 'failed' || st === 'error' || st === 'canceled') {
        updateMediaHistoryByJob({
          userId: req.auth?.user?.id,
          provider: 'custom',
          jobId,
          status: 'failed',
          error: json.error || 'Custom video generation failed.',
        });
        res.json({ status: 'failed', error: json.error || 'Custom video generation failed.' });
        return;
      }
      res.json({ status: 'processing', rawStatus: json.status });
      return;
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Custom video status check failed.' });
      return;
    }
  }

  res.status(400).json({ error: 'Unsupported video provider.' });
});
