import { Type } from '@google/genai';
import { Router, type Response } from 'express';
import {
  buildModelConfig,
  FALLBACK_GEMINI_MODEL,
  formatGeminiError,
  getActiveGeminiModel,
  getAlternateGeminiModel,
  getGeminiClient,
  IMAGE_GEN_GEMINI_MODEL,
  isQuotaOrRateError,
  isTransientModelError,
  markModelCooldown,
  PRIMARY_GEMINI_MODEL,
  VIDEO_GEN_GEMINI_MODEL,
  withTimeout,
} from '../ai/geminiClient.ts';
import {
  generateProviderReply,
  PROVIDER_PRIORITY,
  sanitizeProviderError,
  streamProviderReply,
  validateChatImages,
  type ChatTurn,
  type ProviderId,
  type ProviderSelectId,
} from '../ai/providerRegistry.ts';
import { env } from '../config/env.ts';
import { db } from '../db/sqlite.ts';
import { rateLimitAi, recordUsageLog, type AuthedRequest } from '../middleware/auth.ts';
import { sanitizeBuilderFilePath, type BuilderFileEntry } from './builderRoutes.ts';
import crypto from 'node:crypto';

export const unifiedChatRoutes = Router();

type UnifiedIntent = 'chat' | 'app' | 'website' | 'image' | 'video';

interface IntentClassification {
  intent: UnifiedIntent;
  title: string;
  refinedPrompt: string;
  framework: 'html-js' | 'react-ts';
}

const LANG_GUIDANCE: Record<string, string> = {
  en: 'Respond in clear, natural English.',
  ur: 'Respond in natural, clear Urdu (اردو) unless code/identifiers require English.',
  ar: 'Respond in clear, modern standard Arabic (العربية) unless code/identifiers require English.',
};

function sanitizeFiles(raw: unknown): BuilderFileEntry[] {
  if (!Array.isArray(raw)) return [];
  const map = new Map<string, string>();
  let total = 0;
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { path?: unknown; content?: unknown };
    const clean = sanitizeBuilderFilePath(String(rec.path || ''));
    if (!clean) continue;
    const text = typeof rec.content === 'string' ? rec.content : String(rec.content || '');
    if (map.size >= 40 || total + text.length > 900_000) break;
    total += text.length;
    map.set(clean, text);
  }
  return Array.from(map.entries()).map(([p, content]) => ({ path: p, content }));
}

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

function heuristicIntentFallback(text: string): UnifiedIntent {
  const lower = text.toLowerCase();
  const hasBuildVerb =
    /\b(build|create|make|generate|design|develop|code)\b|بناؤ|بنائیں|بنا|تیار\s*کر|تخلیق|انشئ|اصنع|صمم/.test(
      lower
    );

  if (
    (/\b(video|animation|clip|reel|movie|footage)\b|ویڈیو|اینیمیشن|کلپ|فلم/.test(lower) &&
      hasBuildVerb) ||
    /^(generate|create|make)\s+(a\s+)?video\b/i.test(lower)
  ) {
    return 'video';
  }
  if (
    (/\b(image|picture|photo|illustration|artwork|portrait|wallpaper|logo|poster)\b|تصویر|امیج|فوٹو|پوسٹر|لوگو|ڈرائنگ/.test(
      lower
    ) &&
      hasBuildVerb) ||
    /^(draw|paint|generate\s+an?\s+image)\b/i.test(lower)
  ) {
    return 'image';
  }
  if (
    /\b(website|landing page|web page|webpage|homepage|portfolio site|business site|ecommerce site)\b|ویب\s*سائٹ|ویب\s*پیج|لینڈنگ\s*پیج|موقع\s*إلكتروني/.test(
      lower
    ) &&
    hasBuildVerb
  ) {
    return 'website';
  }
  if (
    /\b(app|application|web app|dashboard|calculator|timer|todo app|game|tracker|tool|crm|pos)\b|ایپ|ایپلیکیشن|کیلکولیٹر|گیم|ٹائمر|ڈیش\s*بورڈ|تطبيق/.test(
      lower
    ) &&
    hasBuildVerb
  ) {
    return 'app';
  }
  return 'chat';
}

async function classifyUserIntent(
  prompt: string,
  lang: string,
  hasImage: boolean
): Promise<IntentClassification> {
  if (hasImage) {
    return {
      intent: 'chat',
      title: 'Vision Chat',
      refinedPrompt: prompt,
      framework: 'html-js',
    };
  }

  const fallbackIntent = heuristicIntentFallback(prompt);
  const ai = getGeminiClient();
  if (!ai) {
    return {
      intent: fallbackIntent,
      title: prompt.slice(0, 48),
      refinedPrompt: prompt,
      framework: 'html-js',
    };
  }

  const classifierPrompt = `Classify the user's request into the single most appropriate intent:
- "app": User asks to build/create an interactive software app, utility, game, dashboard, calculator, timer, tracker, or tool.
- "website": User asks to build/create a website, landing page, portfolio, company/business site, or web page.
- "image": User asks to generate/create/draw an image, photo, poster, logo, artwork, or illustration.
- "video": User asks to generate/create an AI video, animation clip, reel, or motion scene.
- "chat": Questions, explanations, translations, writing, code snippets/help, math, summarization, or general conversation.

Rules:
1. If user is merely asking HOW something works or asking a question about apps/websites/images/videos without asking to generate/build one, return "chat".
2. Also decide "framework": use "html-js" for websites or lightweight single-purpose apps, and "react-ts" only if user explicitly mentions React/TSX or complex stateful multi-view app.
3. Provide a concise clean "title" (max 6 words) and crisp "refinedPrompt" in the appropriate language (${lang}).

User Request:
${prompt.slice(0, 1800)}`;

  try {
    const model = getActiveGeminiModel();
    const resp = await withTimeout(
      ai.models.generateContent({
        model,
        contents: classifierPrompt,
        config: {
          ...buildModelConfig(model, 'You are an accurate multilingual intent router.'),
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              intent: { type: Type.STRING },
              title: { type: Type.STRING },
              refinedPrompt: { type: Type.STRING },
              framework: { type: Type.STRING },
            },
            required: ['intent', 'title', 'refinedPrompt', 'framework'],
          },
        },
      }),
      8000,
      'Intent router'
    );
    const parsed = JSON.parse((resp.text || '{}').trim()) as Partial<IntentClassification>;
    const validIntents = new Set<UnifiedIntent>(['chat', 'app', 'website', 'image', 'video']);
    const intent = parsed.intent && validIntents.has(parsed.intent) ? parsed.intent : fallbackIntent;
    return {
      intent,
      title: String(parsed.title || prompt.slice(0, 48)).slice(0, 80),
      refinedPrompt: String(parsed.refinedPrompt || prompt).slice(0, 2500),
      framework: parsed.framework === 'react-ts' ? 'react-ts' : 'html-js',
    };
  } catch {
    return {
      intent: fallbackIntent,
      title: prompt.slice(0, 48),
      refinedPrompt: prompt,
      framework: 'html-js',
    };
  }
}

function parseArtifactJson(raw: string): {
  summary?: string;
  projectName?: string;
  files?: unknown;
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
    const s = cleaned.indexOf('{');
    const e = cleaned.lastIndexOf('}');
    if (s >= 0 && e > s) {
      return JSON.parse(cleaned.slice(s, e + 1));
    }
    throw new Error('Could not parse generated project JSON.');
  }
}

async function generateAppOrWebsiteArtifact(params: {
  kind: 'app' | 'website';
  prompt: string;
  title: string;
  framework: 'html-js' | 'react-ts';
  lang: string;
  provider?: ProviderSelectId;
}) {
  const isWebsite = params.kind === 'website';
  const useRtl = /urdu|arabic|اردو|عربی|[\u0600-\u06FF]/i.test(params.prompt) || params.lang === 'ur' || params.lang === 'ar';
  const targetFramework = isWebsite ? 'html-js' : params.framework;

  const systemInstruction = isWebsite
    ? `You are NEXORA AI Senior Website Architect. Generate a complete, responsive, production-clean website using HTML, CSS (./styles.css), and interactive JavaScript (./app.js) with index.html as the entry point.
RULES:
1. Make every button, navigation menu, form, filter, and interactive widget actually work in browser preview.
2. ${useRtl ? `Set <html lang="${params.lang === 'ar' ? 'ar' : 'ur'}" dir="rtl"> and craft authentic copy in ${params.lang === 'ar' ? 'Arabic' : 'Urdu'} with clean RTL alignment and readable typography.` : 'Use <html lang="en" dir="ltr"> and clean modern typography.'}
3. Ensure crisp mobile responsiveness down to 360px screen width with zero horizontal overflow.
4. NEVER embed API keys or secrets. Return COMPLETE files (index.html, styles.css, app.js).
5. Write "summary" in ${params.lang === 'ur' ? 'Urdu' : params.lang === 'ar' ? 'Arabic' : 'English'} summarizing what was built.`
    : `You are NEXORA AI Senior App Architect. Generate a complete, interactive web application runnable directly in a browser sandbox.
RULES:
1. ${
        targetFramework === 'react-ts'
          ? 'Use index.html (<div id="root"></div> + <link rel="stylesheet" href="./src/styles.css" /> + <script type="module" src="./src/main.tsx"></script>), src/styles.css, src/App.tsx, and src/main.tsx.'
          : 'Use index.html linking ./styles.css and ./app.js with rich responsive styling and real interactive JavaScript logic.'
      }
2. ${useRtl ? 'Support RTL cleanly (dir="rtl") if Urdu/Arabic text is used.' : 'Ensure responsive layout down to 360px mobile portrait width.'}
3. Implement real interactive logic (state, local calculations, CRUD, filtering, timers, etc.) — never stub buttons.
4. NEVER embed API keys or secrets. Return COMPLETE file contents without truncation.
5. Write "summary" in ${params.lang === 'ur' ? 'Urdu' : params.lang === 'ar' ? 'Arabic' : 'English'} summarizing what was built.`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      summary: { type: Type.STRING },
      projectName: { type: Type.STRING },
      files: {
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
    },
    required: ['summary', 'projectName', 'files'],
  };

  const requested = params.provider || 'auto';
  const ai = getGeminiClient();
  let usedProvider: ProviderId = requested === 'auto' ? 'gemini' : requested;
  let activeModel = getActiveGeminiModel();
  let parsed: { summary?: string; projectName?: string; files?: unknown } = {};

  if (ai && (requested === 'auto' || requested === 'gemini')) {
    try {
      const invoke = (mdl: string) =>
        withTimeout(
          ai.models.generateContent({
            model: mdl,
            contents: `Project Title Hint: ${params.title}\nUser Request: ${params.prompt}`,
            config: {
              ...buildModelConfig(mdl, systemInstruction),
              responseMimeType: 'application/json',
              responseSchema,
            },
          }),
          45000,
          'Unified Builder AI'
        );

      let resp;
      try {
        resp = await invoke(activeModel);
      } catch (err) {
        if (isTransientModelError(err)) {
          markModelCooldown(activeModel, isQuotaOrRateError(err) ? 5 * 60_000 : 60_000);
          activeModel = getAlternateGeminiModel(activeModel);
          resp = await invoke(activeModel);
        } else {
          throw err;
        }
      }
      parsed = parseArtifactJson(resp.text || '{}');
      usedProvider = 'gemini';
    } catch (geminiErr) {
      const fb = await generateProviderReply({
        provider: 'auto',
        systemInstruction: `${systemInstruction}\nOutput strictly valid JSON object matching { "summary": string, "projectName": string, "files": [{"path": string, "content": string}] }.`,
        turns: [{ role: 'user', text: `Project Title Hint: ${params.title}\nUser Request: ${params.prompt}` }],
      }).catch(() => {
        throw geminiErr;
      });
      parsed = parseArtifactJson(fb.text);
      usedProvider = fb.provider;
      activeModel = fb.model;
    }
  } else {
    const fb = await generateProviderReply({
      provider: requested,
      systemInstruction: `${systemInstruction}\nOutput strictly valid JSON object matching { "summary": string, "projectName": string, "files": [{"path": string, "content": string}] }.`,
      turns: [{ role: 'user', text: `Project Title Hint: ${params.title}\nUser Request: ${params.prompt}` }],
    });
    parsed = parseArtifactJson(fb.text);
    usedProvider = fb.provider;
    activeModel = fb.model;
  }

  const files = sanitizeFiles(parsed.files);
  if (files.length === 0) {
    throw new Error('Could not assemble runnable project files. Please rephrase your request.');
  }

  return {
    summary: parsed.summary || (params.lang === 'ur' ? 'آپ کا پروجیکٹ تیار ہے۔' : 'Project generated cleanly.'),
    projectName: String(parsed.projectName || params.title).slice(0, 80),
    framework: targetFramework,
    entryFile: files.some((f) => f.path === 'index.html') ? 'index.html' : files[0].path,
    files,
    provider: usedProvider,
    model: activeModel,
  };
}

async function generateImageArtifact(params: {
  prompt: string;
  lang: string;
  userId?: string;
}) {
  // 1. Custom REST image endpoint if configured
  if (isSafeExternalApiUrl(env.imageApiUrl) && env.imageApiKey) {
    const resp = await fetch(env.imageApiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.imageApiKey}`,
      },
      body: JSON.stringify({
        model: env.imageModel || 'gpt-image-1',
        prompt: params.prompt,
        n: 1,
        size: '1024x1024',
      }),
      signal: AbortSignal.timeout(60000),
    });
    const json = (await resp.json()) as {
      data?: Array<{ b64_json?: string; url?: string }>;
      imageDataUrl?: string;
      url?: string;
      error?: { message?: string } | string;
    };
    const item = json.data?.[0];
    const imageDataUrl =
      json.imageDataUrl ||
      (item?.b64_json ? `data:image/png;base64,${item.b64_json}` : '') ||
      item?.url ||
      json.url ||
      '';
    if (resp.ok && imageDataUrl) {
      return {
        ready: true as const,
        imageDataUrl,
        provider: 'custom',
        model: env.imageModel || 'custom-image',
      };
    }
  }

  // 2. OpenAI Image if configured
  if (env.openAiApiKey) {
    const resp = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.openAiApiKey}`,
      },
      body: JSON.stringify({
        model: 'gpt-image-1',
        prompt: params.prompt,
        size: '1024x1024',
      }),
      signal: AbortSignal.timeout(60000),
    });
    const json = (await resp.json()) as {
      data?: Array<{ b64_json?: string; url?: string }>;
      error?: { message?: string };
    };
    const b64 = json.data?.[0]?.b64_json;
    const outUrl = json.data?.[0]?.url;
    if (resp.ok && (b64 || outUrl)) {
      return {
        ready: true as const,
        imageDataUrl: b64 ? `data:image/png;base64,${b64}` : outUrl!,
        provider: 'openai',
        model: 'gpt-image-1',
      };
    }
  }

  // 3. Gemini Paid Image if enabled
  const ai = getGeminiClient();
  if (ai && env.enablePaidGeminiMedia) {
    const response = await withTimeout(
      ai.models.generateContent({
        model: IMAGE_GEN_GEMINI_MODEL,
        contents: { parts: [{ text: params.prompt }] },
        config: { imageConfig: { aspectRatio: '1:1' } },
      }),
      60000,
      'Gemini image generation'
    );
    for (const part of response.candidates?.[0]?.content?.parts ?? []) {
      if (part.inlineData?.data) {
        const mimeType = part.inlineData.mimeType || 'image/png';
        const imageDataUrl = `data:${mimeType};base64,${part.inlineData.data}`;
        if (params.userId) {
          try {
            db.prepare(
              `INSERT INTO media_generations (id, user_id, kind, prompt, provider, model, aspect_ratio, status, result_url, error, job_id, created_at)
               VALUES (?, ?, 'image', ?, 'gemini', ?, '1:1', 'completed', ?, '', '', ?)`
            ).run(
              crypto.randomUUID(),
              params.userId,
              params.prompt.slice(0, 1000),
              IMAGE_GEN_GEMINI_MODEL,
              imageDataUrl.length < 380000 ? imageDataUrl : '',
              Date.now()
            );
          } catch {
            // Non-blocking
          }
        }
        return {
          ready: true as const,
          imageDataUrl,
          provider: 'gemini',
          model: IMAGE_GEN_GEMINI_MODEL,
        };
      }
    }
  }

  // 4. Honest free-tier fallback: craft crisp visual art prompt without fabricating pixels
  let enhancedPrompt = params.prompt;
  if (ai) {
    try {
      const mdl = getActiveGeminiModel();
      const resp = await withTimeout(
        ai.models.generateContent({
          model: mdl,
          contents: `Turn this request into a detailed AI image generation prompt (subject, composition, lighting, colors, style). Output ONLY the prompt:\n\n${params.prompt}`,
          config: buildModelConfig(mdl, LANG_GUIDANCE[params.lang] || LANG_GUIDANCE.en),
        }),
        12000,
        'Image prompt helper'
      );
      if (resp.text?.trim()) enhancedPrompt = resp.text.trim();
    } catch {
      // Keep original prompt
    }
  }

  return {
    ready: false as const,
    enhancedPrompt,
    reason:
      params.lang === 'ur'
        ? 'AI تصویر (پکسل) بنانے کے لیے سرور پر بلنگ والی Gemini کلید (ENABLE_PAID_GEMINI_MEDIA=true) یا OpenAI/کسٹم امیج کلید درکار ہے۔ فی الحال میں نے آپ کے لیے تفصیلی امیج پرامپٹ تیار کر دیا ہے:'
        : params.lang === 'ar'
          ? 'يتطلب إنشاء الصور تفعيل مفتاح Gemini المدفوع أو مفتاح صور مخصص على الخادم. إليك وصفًا احترافيًا جاهزًا للاستخدام:'
          : 'Live AI pixel image generation requires ENABLE_PAID_GEMINI_MEDIA=true with a billed key (or OPENAI_API_KEY / IMAGE_API_URL). Here is your detailed image prompt ready to use:',
  };
}

async function generateVideoArtifact(params: { prompt: string; lang: string }) {
  // 1. Custom REST Video
  if (isSafeExternalApiUrl(env.videoCreateUrl) && env.videoApiKey) {
    const resp = await fetch(env.videoCreateUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.videoApiKey}`,
      },
      body: JSON.stringify({ prompt: params.prompt, aspect_ratio: '16:9', duration: '5s' }),
      signal: AbortSignal.timeout(30000),
    });
    const json = (await resp.json()) as { id?: string; job_id?: string; video_url?: string; url?: string };
    const directUrl = json.video_url || json.url;
    const jobId = json.id || json.job_id;
    if (resp.ok && directUrl) {
      return { ready: true as const, status: 'completed' as const, provider: 'custom', videoUrl: directUrl };
    }
    if (resp.ok && jobId) {
      return { ready: true as const, status: 'processing' as const, provider: 'custom', jobId };
    }
  }

  // 2. Runway
  if (env.runwayApiKey) {
    const resp = await fetch('https://api.dev.runwayml.com/v1/image_to_video', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.runwayApiKey}`,
        'X-Runway-Version': '2024-11-06',
      },
      body: JSON.stringify({
        model: 'gen4_turbo',
        promptText: params.prompt.slice(0, 1000),
        ratio: '1280:720',
        duration: 5,
      }),
      signal: AbortSignal.timeout(30000),
    });
    const json = (await resp.json()) as { id?: string };
    if (resp.ok && json.id) {
      return { ready: true as const, status: 'processing' as const, provider: 'runway', jobId: json.id };
    }
  }

  // 3. Replicate
  if (env.replicateApiToken) {
    const resp = await fetch('https://api.replicate.com/v1/models/wavespeedai/wan-2.1-t2v-480p/predictions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.replicateApiToken}`,
      },
      body: JSON.stringify({ input: { prompt: params.prompt, aspect_ratio: '16:9' } }),
      signal: AbortSignal.timeout(30000),
    });
    const json = (await resp.json()) as { id?: string };
    if (resp.ok && json.id) {
      return { ready: true as const, status: 'processing' as const, provider: 'replicate', jobId: json.id };
    }
  }

  // 4. Gemini Omni Paid Video
  const ai = getGeminiClient();
  if (ai && env.enablePaidGeminiMedia) {
    const interaction = await ai.interactions.create({
      model: VIDEO_GEN_GEMINI_MODEL,
      input: params.prompt,
      background: true,
      store: true,
      stream: false,
      response_format: {
        type: 'video',
        aspect_ratio: '16:9',
        duration: '5s',
        resolution: '720p',
      },
    });
    const videoPart = interaction.output_video;
    if (videoPart?.data) {
      return {
        ready: true as const,
        status: 'completed' as const,
        provider: 'gemini',
        videoDataUrl: `data:${videoPart.mime_type || 'video/mp4'};base64,${videoPart.data}`,
      };
    }
    if (interaction.id) {
      return {
        ready: true as const,
        status: 'processing' as const,
        provider: 'gemini',
        jobId: interaction.id,
      };
    }
  }

  // 5. Honest free-tier fallback: storyboard & scene script
  let storyboardPrompt = params.prompt;
  if (ai) {
    try {
      const mdl = getActiveGeminiModel();
      const resp = await withTimeout(
        ai.models.generateContent({
          model: mdl,
          contents: `Create a concise 3-shot AI video storyboard and camera motion prompt for:\n\n${params.prompt}`,
          config: buildModelConfig(mdl, LANG_GUIDANCE[params.lang] || LANG_GUIDANCE.en),
        }),
        14000,
        'Video storyboard helper'
      );
      if (resp.text?.trim()) storyboardPrompt = resp.text.trim();
    } catch {
      // Keep original
    }
  }

  return {
    ready: false as const,
    storyboardPrompt,
    reason:
      params.lang === 'ur'
        ? 'AI ویڈیو رینڈرنگ کے لیے سرور پر بلنگ والی Gemini کلید (ENABLE_PAID_GEMINI_MEDIA=true) یا Runway / Replicate / کسٹم ویڈیو API کلید درکار ہے۔ فی الحال میں نے آپ کے لیے مکمل ویڈیو اسکرپٹ اور پرامپٹ تیار کر دیا ہے:'
        : params.lang === 'ar'
          ? 'يتطلب إنشاء الفيديو تفعيل مفتاح Gemini المدفوع أو مفتاح Runway/Replicate على الخادم. إليك سيناريو ومشهد فيديو جاهز:'
          : 'Live MP4 AI video rendering requires ENABLE_PAID_GEMINI_MEDIA=true (or RUNWAY_API_KEY / REPLICATE_API_TOKEN / VIDEO_CREATE_URL). Here is your scene-by-scene video storyboard:',
  };
}

unifiedChatRoutes.post('/unified-chat', rateLimitAi, async (req: AuthedRequest, res: Response) => {
  const started = Date.now();
  const { messages, lang = 'en', provider: rawProvider, model: requestedModel } = req.body as {
    messages?: ChatTurn[];
    lang?: string;
    provider?: string;
    model?: string;
  };

  if (!Array.isArray(messages) || messages.length === 0) {
    res.status(400).json({ error: 'Message content is required.' });
    return;
  }

  const imageValidation = validateChatImages(messages.slice(-16));
  if (imageValidation) {
    res.status(imageValidation.status).json({ error: imageValidation.message });
    return;
  }

  const allowedSet = new Set<string>(['auto', ...PROVIDER_PRIORITY]);
  const requestedProvider: ProviderSelectId =
    rawProvider && allowedSet.has(rawProvider) ? (rawProvider as ProviderSelectId) : 'auto';

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const sendEvent = (payload: Record<string, unknown>) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  const sanitizedTurns: ChatTurn[] = messages.slice(-16).map((m) => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    text: String(m.text || '').slice(0, 16000),
    imageBase64: typeof m.imageBase64 === 'string' ? m.imageBase64 : undefined,
    imageMimeType: typeof m.imageMimeType === 'string' ? m.imageMimeType : undefined,
  }));

  const lastTurn = sanitizedTurns[sanitizedTurns.length - 1];
  const hasImage = Boolean(lastTurn?.imageBase64);

  try {
    const classified = await classifyUserIntent(lastTurn?.text || '', lang, hasImage);

    if (classified.intent === 'app' || classified.intent === 'website') {
      sendEvent({
        type: 'status',
        intent: classified.intent,
        label:
          lang === 'ur'
            ? classified.intent === 'website'
              ? 'ویب سائٹ تیار کی جا رہی ہے...'
              : 'ایپ تیار کی جا رہی ہے...'
            : classified.intent === 'website'
              ? 'Designing website...'
              : 'Building interactive app...',
      });

      const artifact = await generateAppOrWebsiteArtifact({
        kind: classified.intent,
        prompt: classified.refinedPrompt,
        title: classified.title,
        framework: classified.framework,
        lang,
        provider: requestedProvider,
      });

      const latencyMs = Date.now() - started;
      recordUsageLog({
        actorKey: req.auth?.actorKey || 'ip:local',
        userId: req.auth?.user?.id,
        route: `/api/unified-chat:${classified.intent}`,
        provider: artifact.provider,
        model: artifact.model,
        status: 200,
        latencyMs,
      });

      sendEvent({
        type: 'artifact',
        artifact: {
          kind: classified.intent,
          projectName: artifact.projectName,
          framework: artifact.framework,
          entryFile: artifact.entryFile,
          files: artifact.files,
        },
        text: artifact.summary,
        provider: artifact.provider,
        model: artifact.model,
        latencyMs,
      });
      sendEvent({ type: 'done', provider: artifact.provider, model: artifact.model, latencyMs });
      res.end();
      return;
    }

    if (classified.intent === 'image') {
      sendEvent({
        type: 'status',
        intent: 'image',
        label: lang === 'ur' ? 'تصویر تیار کی جا رہی ہے...' : 'Creating image...',
      });

      const img = await generateImageArtifact({
        prompt: classified.refinedPrompt,
        lang,
        userId: req.auth?.user?.id,
      });
      const latencyMs = Date.now() - started;
      recordUsageLog({
        actorKey: req.auth?.actorKey || 'ip:local',
        userId: req.auth?.user?.id,
        route: '/api/unified-chat:image',
        provider: img.ready ? img.provider : 'gemini',
        model: img.ready ? img.model : PRIMARY_GEMINI_MODEL,
        status: img.ready ? 200 : 402,
        latencyMs,
      });

      sendEvent({
        type: 'artifact',
        artifact: img.ready
          ? {
              kind: 'image',
              prompt: classified.refinedPrompt,
              imageDataUrl: img.imageDataUrl,
            }
          : {
              kind: 'image',
              prompt: classified.refinedPrompt,
              enhancedPrompt: img.enhancedPrompt,
              requiresPaidKey: true,
            },
        text: img.ready
          ? lang === 'ur'
            ? 'آپ کی تصویر تیار ہے:'
            : 'Here is your generated image:'
          : img.reason,
        model: img.ready ? img.model : PRIMARY_GEMINI_MODEL,
        latencyMs,
      });
      sendEvent({ type: 'done', model: img.ready ? img.model : PRIMARY_GEMINI_MODEL, latencyMs });
      res.end();
      return;
    }

    if (classified.intent === 'video') {
      sendEvent({
        type: 'status',
        intent: 'video',
        label: lang === 'ur' ? 'ویڈیو تیار کی جا رہی ہے...' : 'Generating video...',
      });

      const vid = await generateVideoArtifact({
        prompt: classified.refinedPrompt,
        lang,
      });
      const latencyMs = Date.now() - started;
      recordUsageLog({
        actorKey: req.auth?.actorKey || 'ip:local',
        userId: req.auth?.user?.id,
        route: '/api/unified-chat:video',
        provider: vid.ready ? vid.provider : 'gemini',
        model: PRIMARY_GEMINI_MODEL,
        status: vid.ready ? 200 : 402,
        latencyMs,
      });

      sendEvent({
        type: 'artifact',
        artifact: vid.ready
          ? {
              kind: 'video',
              prompt: classified.refinedPrompt,
              videoProvider: vid.provider,
              videoJobId: 'jobId' in vid ? vid.jobId : undefined,
              videoStatus: vid.status,
              videoUrl: 'videoDataUrl' in vid ? vid.videoDataUrl : 'videoUrl' in vid ? vid.videoUrl : undefined,
            }
          : {
              kind: 'video',
              prompt: classified.refinedPrompt,
              enhancedPrompt: vid.storyboardPrompt,
              requiresPaidKey: true,
            },
        text: vid.ready
          ? vid.status === 'completed'
            ? lang === 'ur'
              ? 'آپ کی ویڈیو تیار ہے:'
              : 'Here is your generated video:'
            : lang === 'ur'
              ? 'ویڈیو رینڈر ہو رہی ہے، براہِ کرم انتظار کریں...'
              : 'Your video is rendering now...'
          : vid.reason,
        model: PRIMARY_GEMINI_MODEL,
        latencyMs,
      });
      sendEvent({ type: 'done', model: PRIMARY_GEMINI_MODEL, latencyMs });
      res.end();
      return;
    }

    // Standard Streaming Chat with Multi-AI failover
    const systemInstruction = `You are NEXORA AI, an intelligent, concise multilingual assistant. ${
      LANG_GUIDANCE[lang] || LANG_GUIDANCE.en
    }`;

    const result = await streamProviderReply({
      provider: requestedProvider,
      model: requestedModel,
      systemInstruction,
      turns: sanitizedTurns,
      onChunk: (chunk) => {
        sendEvent({ type: 'chunk', text: chunk });
      },
    });

    const latencyMs = Date.now() - started;
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: '/api/unified-chat:chat',
      provider: result.provider,
      model: result.model,
      status: 200,
      latencyMs,
    });
    sendEvent({
      type: 'done',
      provider: result.provider,
      model: result.model,
      failoverUsed: result.failoverUsed,
      failoverFrom: result.failoverFrom,
      failoverReason: result.failoverReason,
      latencyMs,
    });
    res.end();
  } catch (err) {
    const formatted = formatGeminiError(err);
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: '/api/unified-chat:error',
      provider: requestedProvider,
      model: FALLBACK_GEMINI_MODEL,
      status: formatted.status,
      latencyMs: Date.now() - started,
    });
    sendEvent({ type: 'error', error: sanitizeProviderError(formatted.message) });
    res.end();
  }
});
