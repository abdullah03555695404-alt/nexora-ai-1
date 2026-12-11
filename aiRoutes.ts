import crypto from 'node:crypto';
import { Type } from '@google/genai';
import { Router, type Response } from 'express';
import {
  buildModelConfig,
  FALLBACK_GEMINI_MODEL,
  formatGeminiError,
  getActiveGeminiModel,
  getAlternateGeminiModel,
  getGeminiClient,
  getGeminiTtsClient,
  isQuotaOrRateError,
  isTransientModelError,
  markModelCooldown,
  withTimeout,
  PRIMARY_GEMINI_MODEL,
  TRANSCRIBE_GEMINI_MODEL,
  TTS_GEMINI_MODEL,
} from '../ai/geminiClient.ts';
import {
  generateProviderReply,
  PROVIDER_PRIORITY,
  sanitizeProviderError,
  streamProviderReply,
  type ChatTurn,
  type ProviderId,
  type ProviderSelectId,
} from '../ai/providerRegistry.ts';
import { env } from '../config/env.ts';
import {
  rateLimitAi,
  recordUsageLog,
  type AuthedRequest,
} from '../middleware/auth.ts';
import { extractDocxText, extractXlsxText } from '../utils/documentParser.ts';

export const aiRoutes = Router();

const MAX_MEDIA_BASE64_BYTES = 12 * 1024 * 1024;
const ALLOWED_PROVIDER_SELECTS = new Set<string>(['auto', ...PROVIDER_PRIORITY]);
const inFlightRequests = new Map<string, number>();

function parseRequestedProvider(raw: unknown): ProviderSelectId {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : 'auto';
  return ALLOWED_PROVIDER_SELECTS.has(s) ? (s as ProviderSelectId) : 'auto';
}

function acquireInFlightLock(actorKey: string, route: string, payloadSeed: string): string | null {
  const now = Date.now();
  if (inFlightRequests.size > 400) {
    for (const [k, expiresAt] of inFlightRequests.entries()) {
      if (expiresAt <= now) inFlightRequests.delete(k);
    }
  }
  const digest = crypto
    .createHash('sha256')
    .update(`${actorKey}:${route}:${payloadSeed.slice(0, 500)}`)
    .digest('hex')
    .slice(0, 24);
  const existingExpiry = inFlightRequests.get(digest);
  if (existingExpiry && existingExpiry > now) {
    return null;
  }
  inFlightRequests.set(digest, now + 30_000);
  return digest;
}

function releaseInFlightLock(key: string | null): void {
  if (key) inFlightRequests.delete(key);
}

const ALLOWED_DOC_EXTENSIONS = new Set([
  '.txt',
  '.md',
  '.csv',
  '.json',
  '.docx',
  '.xlsx',
  '.log',
  '.xml',
  '.html',
  '.css',
  '.js',
  '.ts',
  '.tsx',
  '.py',
]);

const LANG_GUIDANCE: Record<string, string> = {
  en: 'Respond in clear, natural English.',
  ur: 'Respond in natural, clear Urdu (اردو) unless code/identifiers require English.',
  ar: 'Respond in clear, modern standard Arabic (العربية) unless code/identifiers require English.',
};

function getSystemPrompt(lang: string, extra?: string): string {
  const base =
    'You are NEXORA AI, an accurate, helpful multilingual assistant. Be concise, well-structured, and never fabricate external tool output or URLs.';
  const langLine = LANG_GUIDANCE[lang] || LANG_GUIDANCE.en;
  return extra ? `${base} ${langLine}\n${extra}` : `${base} ${langLine}`;
}

function safeParseJsonPayload<T>(raw: string | undefined, fallback: T): T {
  const cleaned = (raw || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) return fallback;
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

async function fetchWikipediaFallback(
  query: string,
  lang: string
): Promise<Array<{ title: string; url: string; snippet: string }>> {
  const wikiLang = lang === 'ur' ? 'ur' : lang === 'ar' ? 'ar' : 'en';
  const apiUrl = `https://${wikiLang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query.slice(0, 140)
  )}&srlimit=4&format=json&origin=*`;
  try {
    const resp = await fetch(apiUrl, {
      headers: { 'User-Agent': 'NEXORA-AI/1.0' },
      signal: AbortSignal.timeout(3500),
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      query?: { search?: Array<{ title: string; snippet: string }> };
    };
    return (data.query?.search || []).map((item) => ({
      title: item.title,
      url: `https://${wikiLang}.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/\s+/g, '_'))}`,
      snippet: item.snippet.replace(/<[^>]+>/g, ''),
    }));
  } catch {
    return [];
  }
}

aiRoutes.post('/chat', rateLimitAi, async (req: AuthedRequest, res: Response) => {
  const started = Date.now();
  const {
    messages,
    provider: rawProvider = 'auto',
    model,
    lang = 'en',
    allowFailover = true,
  } = req.body as {
    messages?: ChatTurn[];
    provider?: ProviderSelectId;
    model?: string;
    lang?: string;
    allowFailover?: boolean;
  };
  const provider = parseRequestedProvider(rawProvider);

  if (!Array.isArray(messages) || messages.length === 0) {
    res.status(400).json({ error: 'At least one message is required.' });
    return;
  }

  const sanitizedTurns: ChatTurn[] = messages.slice(-16).map((m) => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    text: String(m.text || '').slice(0, 16000),
    imageBase64: typeof m.imageBase64 === 'string' ? m.imageBase64 : undefined,
    imageMimeType: typeof m.imageMimeType === 'string' ? m.imageMimeType : undefined,
  }));

  const actorKey = req.auth?.actorKey || 'ip:local';
  const lockKey = acquireInFlightLock(
    actorKey,
    '/api/chat',
    `${provider}:${model || ''}:${sanitizedTurns[sanitizedTurns.length - 1]?.text || ''}`
  );
  if (!lockKey) {
    res.status(409).json({ error: 'A duplicate request is already in progress. Please wait a moment.' });
    return;
  }

  try {
    const result = await generateProviderReply({
      provider,
      model,
      systemInstruction: getSystemPrompt(lang),
      turns: sanitizedTurns,
      allowFailover: allowFailover !== false,
    });
    const latencyMs = Date.now() - started;
    recordUsageLog({
      actorKey,
      userId: req.auth?.user?.id,
      route: '/api/chat',
      provider: result.provider,
      model: result.model,
      status: 200,
      latencyMs,
    });
    res.json({
      text: result.text,
      provider: result.provider,
      model: result.model,
      latencyMs,
      requestedProvider: result.requestedProvider,
      failoverUsed: result.failoverUsed,
      failoverFrom: result.failoverFrom,
      failoverReason: result.failoverReason,
    });
  } catch (err) {
    const formatted = formatGeminiError(err);
    const safeMsg = sanitizeProviderError(formatted.message);
    recordUsageLog({
      actorKey,
      userId: req.auth?.user?.id,
      route: '/api/chat',
      provider,
      model: model || PRIMARY_GEMINI_MODEL,
      status: formatted.status,
      latencyMs: Date.now() - started,
    });
    res.status(formatted.status).json({ error: safeMsg });
  } finally {
    releaseInFlightLock(lockKey);
  }
});

aiRoutes.post('/chat/stream', rateLimitAi, async (req: AuthedRequest, res: Response) => {
  const started = Date.now();
  const {
    messages,
    provider: rawProvider = 'auto',
    model,
    lang = 'en',
    allowFailover = true,
  } = req.body as {
    messages?: ChatTurn[];
    provider?: ProviderSelectId;
    model?: string;
    lang?: string;
    allowFailover?: boolean;
  };
  const provider = parseRequestedProvider(rawProvider);

  if (!Array.isArray(messages) || messages.length === 0) {
    res.status(400).json({ error: 'At least one message is required.' });
    return;
  }

  const sanitizedTurns: ChatTurn[] = messages.slice(-16).map((m) => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    text: String(m.text || '').slice(0, 16000),
    imageBase64: typeof m.imageBase64 === 'string' ? m.imageBase64 : undefined,
    imageMimeType: typeof m.imageMimeType === 'string' ? m.imageMimeType : undefined,
  }));

  const actorKey = req.auth?.actorKey || 'ip:local';
  const lockKey = acquireInFlightLock(
    actorKey,
    '/api/chat/stream',
    `${provider}:${model || ''}:${sanitizedTurns[sanitizedTurns.length - 1]?.text || ''}`
  );
  if (!lockKey) {
    res.status(409).json({ error: 'A duplicate request is already in progress. Please wait a moment.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const sendEvent = (payload: Record<string, unknown>) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  try {
    const result = await streamProviderReply({
      provider,
      model,
      systemInstruction: getSystemPrompt(lang),
      turns: sanitizedTurns,
      allowFailover: allowFailover !== false,
      onChunk: (chunk) => {
        sendEvent({ type: 'chunk', text: chunk });
      },
    });
    const latencyMs = Date.now() - started;
    recordUsageLog({
      actorKey,
      userId: req.auth?.user?.id,
      route: '/api/chat/stream',
      provider: result.provider,
      model: result.model,
      status: 200,
      latencyMs,
    });
    sendEvent({
      type: 'done',
      provider: result.provider,
      model: result.model,
      latencyMs,
      requestedProvider: result.requestedProvider,
      failoverUsed: result.failoverUsed,
      failoverFrom: result.failoverFrom,
      failoverReason: result.failoverReason,
    });
    res.end();
  } catch (err) {
    const formatted = formatGeminiError(err);
    const safeMsg = sanitizeProviderError(formatted.message);
    recordUsageLog({
      actorKey,
      userId: req.auth?.user?.id,
      route: '/api/chat/stream',
      provider,
      model: model || PRIMARY_GEMINI_MODEL,
      status: formatted.status,
      latencyMs: Date.now() - started,
    });
    sendEvent({ type: 'error', error: safeMsg });
    res.end();
  } finally {
    releaseInFlightLock(lockKey);
  }
});

aiRoutes.post('/ai/module', rateLimitAi, async (req: AuthedRequest, res: Response) => {
  const started = Date.now();
  const {
    module: moduleName,
    prompt,
    contextText,
    languageTarget,
    tone,
    codeLanguage,
    action,
    useWebSearch = true,
    lang = 'en',
    provider: rawProvider = 'auto',
    model,
  } = req.body as {
    module?: string;
    prompt?: string;
    contextText?: string;
    languageTarget?: string;
    tone?: string;
    codeLanguage?: string;
    action?: string;
    useWebSearch?: boolean;
    lang?: string;
    provider?: ProviderSelectId;
    model?: string;
  };
  const requestedProvider = parseRequestedProvider(rawProvider);

  const cleanPrompt = (prompt || '').trim();
  const cleanContext = (contextText || '').trim();
  if (!cleanPrompt && !cleanContext) {
    res.status(400).json({ error: 'Prompt or input text is required.' });
    return;
  }

  const ai = getGeminiClient();

  try {
    // Research module with Google Search Grounding + Wikipedia & Multi-AI Failover
    if (moduleName === 'research') {
      let usedModel = getActiveGeminiModel(model);
      let usedProvider: ProviderId = 'gemini';
      let failoverUsed = false;
      let failoverFrom: ProviderId | undefined;
      let sources: Array<{ title: string; url: string; snippet?: string }> = [];
      let searchDegraded = false;
      let text = '';

      if (useWebSearch && ai && (requestedProvider === 'auto' || requestedProvider === 'gemini')) {
        try {
          const searchResp = await withTimeout(
            ai.models.generateContent({
              model: usedModel,
              contents: `Provide a thorough, structured research briefing with clear sections and verified facts on:\n\n${cleanPrompt}`,
              config: {
                ...buildModelConfig(usedModel, getSystemPrompt(lang)),
                tools: [{ googleSearch: {} }],
              },
            }),
            22000,
            'Research grounding'
          );
          text = searchResp.text || '';
          const chunks = searchResp.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
          sources = chunks
            .filter((c) => c.web?.uri && /^https?:\/\//i.test(c.web.uri))
            .map((c) => ({
              title: c.web?.title || c.web?.uri || 'Source',
              url: c.web?.uri || '',
            }));
        } catch (searchErr) {
          searchDegraded = true;
          if (isTransientModelError(searchErr)) {
            markModelCooldown(usedModel, isQuotaOrRateError(searchErr) ? 5 * 60_000 : 60_000);
          }
          const wikiRefs = await fetchWikipediaFallback(cleanPrompt, lang);
          sources = wikiRefs;
          const wikiContext = wikiRefs.length
            ? `\n\nReference summaries from Wikipedia:\n${wikiRefs
                .map((w) => `- ${w.title} (${w.url}): ${w.snippet}`)
                .join('\n')}`
            : '';
          const fallbackReply = await generateProviderReply({
            provider: requestedProvider,
            model,
            systemInstruction: getSystemPrompt(lang),
            turns: [
              {
                role: 'user',
                text: `Provide a structured, honest research briefing on: ${cleanPrompt}${wikiContext}`,
              },
            ],
          });
          text = fallbackReply.text;
          usedModel = fallbackReply.model;
          usedProvider = fallbackReply.provider;
          failoverUsed = fallbackReply.failoverUsed;
          failoverFrom = fallbackReply.failoverFrom;
        }
      } else {
        let wikiContext = '';
        if (useWebSearch) {
          searchDegraded = true;
          const wikiRefs = await fetchWikipediaFallback(cleanPrompt, lang);
          sources = wikiRefs;
          wikiContext = wikiRefs.length
            ? `\n\nReference summaries from Wikipedia:\n${wikiRefs
                .map((w) => `- ${w.title} (${w.url}): ${w.snippet}`)
                .join('\n')}`
            : '';
        }
        const resNoSearch = await generateProviderReply({
          provider: requestedProvider,
          model,
          systemInstruction: getSystemPrompt(lang),
          turns: [{ role: 'user', text: `Structured analytical briefing on:\n${cleanPrompt}${wikiContext}` }],
        });
        text = resNoSearch.text;
        usedModel = resNoSearch.model;
        usedProvider = resNoSearch.provider;
        failoverUsed = resNoSearch.failoverUsed;
        failoverFrom = resNoSearch.failoverFrom;
      }

      const latencyMs = Date.now() - started;
      recordUsageLog({
        actorKey: req.auth?.actorKey || 'ip:local',
        userId: req.auth?.user?.id,
        route: '/api/ai/module:research',
        provider: usedProvider,
        model: usedModel,
        status: 200,
        latencyMs,
      });
      res.json({
        text,
        sources,
        searchDegraded,
        provider: usedProvider,
        model: usedModel,
        failoverUsed,
        failoverFrom,
        latencyMs,
      });
      return;
    }

    // Education quiz generator (structured JSON with Multi-AI failover)
    if (moduleName === 'education' && action === 'quiz') {
      let activeModel = getActiveGeminiModel(model);
      let activeProvider: ProviderId = 'gemini';
      let failoverUsed = false;
      const quizPrompt = `Create a 4-question multiple-choice quiz with 4 options each and brief explanations. Return strictly valid JSON matching {"topic": string, "questions": [{"question": string, "options": string[], "correctIndex": number, "explanation": string}]}. Keep "topic" concise (under 10 words). Topic: ${cleanPrompt}`;
      let rawJsonText = '';

      if (ai && (requestedProvider === 'auto' || requestedProvider === 'gemini')) {
        const quizConfig = (mdl: string) => ({
          ...buildModelConfig(mdl, getSystemPrompt(lang)),
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            required: ['topic', 'questions'],
            properties: {
              topic: { type: Type.STRING },
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  required: ['question', 'options', 'correctIndex', 'explanation'],
                  properties: {
                    question: { type: Type.STRING },
                    options: { type: Type.ARRAY, items: { type: Type.STRING } },
                    correctIndex: { type: Type.INTEGER },
                    explanation: { type: Type.STRING },
                  },
                },
              },
            },
          },
        });
        try {
          const quizResp = await withTimeout(
            ai.models.generateContent({
              model: activeModel,
              contents: quizPrompt,
              config: quizConfig(activeModel),
            }),
            22000,
            'Education quiz'
          );
          rawJsonText = quizResp.text || '';
        } catch (err) {
          if (isTransientModelError(err)) {
            markModelCooldown(activeModel, isQuotaOrRateError(err) ? 5 * 60_000 : 60_000);
          }
          const altReply = await generateProviderReply({
            provider: requestedProvider === 'gemini' ? 'auto' : requestedProvider,
            model,
            systemInstruction: getSystemPrompt(lang, 'Return strictly valid JSON only.'),
            turns: [{ role: 'user', text: quizPrompt }],
          });
          rawJsonText = altReply.text;
          activeModel = altReply.model;
          activeProvider = altReply.provider;
          failoverUsed = altReply.provider !== 'gemini' || altReply.failoverUsed;
        }
      } else {
        const altReply = await generateProviderReply({
          provider: requestedProvider,
          model,
          systemInstruction: getSystemPrompt(lang, 'Return strictly valid JSON only.'),
          turns: [{ role: 'user', text: quizPrompt }],
        });
        rawJsonText = altReply.text;
        activeModel = altReply.model;
        activeProvider = altReply.provider;
        failoverUsed = altReply.failoverUsed;
      }

      const parsedQuiz = safeParseJsonPayload<{
        topic?: string;
        questions?: Array<{
          question?: string;
          options?: string[];
          correctIndex?: number;
          explanation?: string;
        }>;
      }>(rawJsonText, { topic: cleanPrompt, questions: [] });
      const rawQuestions = Array.isArray(parsedQuiz.questions) ? parsedQuiz.questions : [];
      const sanitizedQuestions = rawQuestions
        .filter((q) => q && typeof q.question === 'string' && Array.isArray(q.options) && q.options.length > 0)
        .map((q) => ({
          question: String(q.question),
          options: q.options!.map((o) => String(o)),
          correctIndex:
            typeof q.correctIndex === 'number' && q.correctIndex >= 0 && q.correctIndex < q.options!.length
              ? q.correctIndex
              : 0,
          explanation: typeof q.explanation === 'string' ? q.explanation : '',
        }));
      const quizData = {
        topic:
          typeof parsedQuiz.topic === 'string' && parsedQuiz.topic.trim()
            ? parsedQuiz.topic.trim().slice(0, 120)
            : cleanPrompt,
        questions: sanitizedQuestions,
      };
      const latencyMs = Date.now() - started;
      recordUsageLog({
        actorKey: req.auth?.actorKey || 'ip:local',
        userId: req.auth?.user?.id,
        route: '/api/ai/module:education-quiz',
        provider: activeProvider,
        model: activeModel,
        status: 200,
        latencyMs,
      });
      res.json({ quiz: quizData, provider: activeProvider, model: activeModel, failoverUsed, latencyMs });
      return;
    }

    // Notes -> Action Tasks JSON extractor (with Multi-AI failover)
    if (moduleName === 'notes' && action === 'extract-tasks') {
      let activeModel = getActiveGeminiModel(model);
      let activeProvider: ProviderId = 'gemini';
      let failoverUsed = false;
      const taskPrompt = `Extract concise, actionable tasks from this note. Return strictly valid JSON: {"tasks": [{"title": string, "priority": "low"|"medium"|"high"}]}.\n\n${cleanContext || cleanPrompt}`;
      let rawJson = '';

      if (ai && (requestedProvider === 'auto' || requestedProvider === 'gemini')) {
        const tasksConfig = (mdl: string) => ({
          ...buildModelConfig(mdl, getSystemPrompt(lang)),
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              tasks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    priority: { type: Type.STRING },
                  },
                },
              },
            },
          },
        });
        try {
          const tasksResp = await withTimeout(
            ai.models.generateContent({
              model: activeModel,
              contents: `Extract concise, actionable tasks from this note:\n\n${cleanContext || cleanPrompt}`,
              config: tasksConfig(activeModel),
            }),
            22000,
            'Extract tasks'
          );
          rawJson = tasksResp.text || '';
        } catch (err) {
          if (isTransientModelError(err)) {
            markModelCooldown(activeModel, isQuotaOrRateError(err) ? 5 * 60_000 : 60_000);
          }
          const alt = await generateProviderReply({
            provider: requestedProvider === 'gemini' ? 'auto' : requestedProvider,
            model,
            systemInstruction: getSystemPrompt(lang, 'Return strictly valid JSON only.'),
            turns: [{ role: 'user', text: taskPrompt }],
          });
          rawJson = alt.text;
          activeModel = alt.model;
          activeProvider = alt.provider;
          failoverUsed = alt.provider !== 'gemini' || alt.failoverUsed;
        }
      } else {
        const alt = await generateProviderReply({
          provider: requestedProvider,
          model,
          systemInstruction: getSystemPrompt(lang, 'Return strictly valid JSON only.'),
          turns: [{ role: 'user', text: taskPrompt }],
        });
        rawJson = alt.text;
        activeModel = alt.model;
        activeProvider = alt.provider;
        failoverUsed = alt.failoverUsed;
      }

      const parsed = safeParseJsonPayload<{
        tasks?: Array<{ title: string; priority?: string }>;
      }>(rawJson, { tasks: [] });
      const tasksList = Array.isArray(parsed.tasks) ? parsed.tasks : [];
      const latencyMs = Date.now() - started;
      recordUsageLog({
        actorKey: req.auth?.actorKey || 'ip:local',
        userId: req.auth?.user?.id,
        route: '/api/ai/module:notes-tasks',
        provider: activeProvider,
        model: activeModel,
        status: 200,
        latencyMs,
      });
      res.json({ tasks: tasksList, provider: activeProvider, model: activeModel, failoverUsed, latencyMs });
      return;
    }

    // General specialized modules: coding, document, education, writing, translation, business
    let specializedInstruction = '';
    let userPayload = cleanPrompt;

    if (moduleName === 'coding') {
      specializedInstruction = `You are a senior software engineer. Target language/stack: ${
        codeLanguage || 'TypeScript'
      }. Action: ${action || 'generate'}. Provide clean, complete, production-ready code with brief architectural notes.`;
      userPayload = cleanContext
        ? `Task: ${cleanPrompt}\n\nExisting Code:\n${cleanContext}`
        : cleanPrompt;
    } else if (moduleName === 'document') {
      specializedInstruction = `You are a Document Intelligence analyst. Action: ${
        action || 'summarize'
      }. Extract accurate facts strictly from the supplied document.`;
      userPayload = `Instruction: ${cleanPrompt || 'Summarize and extract key points.'}\n\nDocument Content:\n${cleanContext}`;
    } else if (moduleName === 'writing') {
      specializedInstruction = `You are a multilingual writer & translator. Target language: ${
        languageTarget || lang
      }. Tone/style: ${tone || 'professional'}. Mode: ${action || 'rewrite'}.`;
      userPayload = cleanContext
        ? `Instruction: ${cleanPrompt || 'Transform the following text.'}\n\nSource Text:\n${cleanContext}`
        : cleanPrompt;
    } else if (moduleName === 'education') {
      specializedInstruction =
        'You are an encouraging, structured tutor. Break concepts down clearly with examples and check-for-understanding questions.';
    } else if (moduleName === 'business') {
      specializedInstruction = `You are an executive business strategist and operations advisor. Focus area: ${
        action || 'strategy'
      }. Deliver structured, practical business analysis, actionable steps, risks, and measurable KPIs without inventing fake market numbers.`;
      userPayload = cleanContext
        ? `Objective: ${cleanPrompt || 'Analyze business context.'}\n\nContext / Brief:\n${cleanContext}`
        : cleanPrompt;
    }

    const reply = await generateProviderReply({
      provider: requestedProvider,
      model,
      systemInstruction: getSystemPrompt(lang, specializedInstruction),
      turns: [{ role: 'user', text: userPayload }],
    });

    const latencyMs = Date.now() - started;
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: `/api/ai/module:${moduleName || 'general'}`,
      provider: reply.provider,
      model: reply.model,
      status: 200,
      latencyMs,
    });
    res.json({
      text: reply.text,
      provider: reply.provider,
      model: reply.model,
      failoverUsed: reply.failoverUsed,
      failoverFrom: reply.failoverFrom,
      latencyMs,
    });
  } catch (err) {
    const formatted = formatGeminiError(err);
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: `/api/ai/module:${moduleName || 'general'}`,
      provider: requestedProvider,
      model: PRIMARY_GEMINI_MODEL,
      status: formatted.status,
      latencyMs: Date.now() - started,
    });
    res.status(formatted.status).json({ error: sanitizeProviderError(formatted.message) });
  }
});

aiRoutes.post('/ai/vision', rateLimitAi, async (req: AuthedRequest, res: Response) => {
  const started = Date.now();
  const {
    imageBase64,
    mimeType = 'image/png',
    prompt,
    mode = 'analyze',
    lang = 'en',
  } = req.body as {
    imageBase64?: string;
    mimeType?: string;
    prompt?: string;
    mode?: 'ocr' | 'analyze' | 'frame';
    lang?: string;
  };

  if (!imageBase64) {
    res.status(400).json({ error: 'Image or PDF data is required.' });
    return;
  }

  const safeMime =
    /^image\/(png|jpeg|jpg|webp|gif)$/i.test(mimeType) || mimeType === 'application/pdf'
      ? mimeType
      : 'image/png';

  const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, '');
  if (Buffer.byteLength(cleanBase64, 'base64') > MAX_MEDIA_BASE64_BYTES) {
    res.status(413).json({ error: 'Image or PDF payload exceeds the 12 MB limit.' });
    return;
  }
  const defaultPrompts: Record<string, string> = {
    ocr: 'Extract all visible text accurately preserving reading order, headings, and key numbers, then briefly summarize.',
    frame: 'Inspect this video frame in detail: describe subjects, composition, lighting, visible text, and suggested edits.',
    analyze: 'Analyze this image or document thoroughly: describe key objects, text, layout, and actionable insights.',
  };

  try {
    const reply = await generateProviderReply({
      provider: 'auto',
      systemInstruction: getSystemPrompt(lang),
      turns: [
        {
          role: 'user',
          text: (prompt || '').trim() || defaultPrompts[mode] || defaultPrompts.analyze,
          imageBase64: cleanBase64,
          imageMimeType: safeMime,
        },
      ],
    });
    const latencyMs = Date.now() - started;
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: '/api/ai/vision',
      provider: reply.provider,
      model: reply.model,
      status: 200,
      latencyMs,
    });
    res.json({
      text: reply.text,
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
      route: '/api/ai/vision',
      provider: 'gemini',
      model: PRIMARY_GEMINI_MODEL,
      status: formatted.status,
      latencyMs: Date.now() - started,
    });
    res.status(formatted.status).json({ error: sanitizeProviderError(formatted.message) });
  }
});

aiRoutes.post('/voice/tts', rateLimitAi, async (req: AuthedRequest, res: Response) => {
  const started = Date.now();
  const {
    text,
    voice = 'Kore',
    style,
  } = req.body as {
    text?: string;
    voice?: string;
    style?: string;
  };

  const cleanText = (text || '').trim().slice(0, 2500);
  if (!cleanText) {
    res.status(400).json({ error: 'Text is required for speech generation.' });
    return;
  }

  const ai = getGeminiTtsClient();
  if (!ai) {
    res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    return;
  }

  const allowedVoices = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr'];
  const chosenVoice = allowedVoices.includes(voice) ? voice : 'Kore';

  try {
    const part: { text: string; speechMetadata?: { style: string } } = { text: cleanText };
    if (style && style.trim()) {
      part.speechMetadata = { style: style.trim().slice(0, 120) };
    }

    const response = await ai.models.generateContent({
      model: TTS_GEMINI_MODEL,
      contents: [{ role: 'user', parts: [part] }],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: chosenVoice },
          },
        },
      },
    });

    const audioBase64 = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!audioBase64) {
      res.status(502).json({ error: 'TTS model did not return audio data.' });
      return;
    }

    const latencyMs = Date.now() - started;
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: '/api/voice/tts',
      provider: 'gemini',
      model: TTS_GEMINI_MODEL,
      status: 200,
      latencyMs,
    });
    res.json({
      audioBase64,
      mimeType: 'audio/wav',
      voice: chosenVoice,
      model: TTS_GEMINI_MODEL,
      latencyMs,
    });
  } catch (err) {
    const formatted = formatGeminiError(err);
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: '/api/voice/tts',
      provider: 'gemini',
      model: TTS_GEMINI_MODEL,
      status: formatted.status,
      latencyMs: Date.now() - started,
    });
    res.status(formatted.status).json({ error: formatted.message });
  }
});

aiRoutes.post('/voice/transcribe', rateLimitAi, async (req: AuthedRequest, res: Response) => {
  const started = Date.now();
  const {
    audioBase64,
    mimeType = 'audio/webm',
    lang = 'en',
  } = req.body as {
    audioBase64?: string;
    mimeType?: string;
    lang?: string;
  };

  if (!audioBase64) {
    res.status(400).json({ error: 'Audio data is required for transcription.' });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    return;
  }

  const safeAudioMime = /^audio\/[a-z0-9.+-]+$/i.test(mimeType) ? mimeType : 'audio/webm';
  const cleanAudio = audioBase64.replace(/^data:[^;]+;base64,/, '');
  if (Buffer.byteLength(cleanAudio, 'base64') > MAX_MEDIA_BASE64_BYTES) {
    res.status(413).json({ error: 'Audio payload exceeds the 12 MB limit.' });
    return;
  }

  try {
    const response = await ai.models.generateContent({
      model: TRANSCRIBE_GEMINI_MODEL,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: safeAudioMime,
              data: cleanAudio,
            },
          },
          {
            text: `Transcribe this audio accurately in its spoken language. Preferred output context: ${
              LANG_GUIDANCE[lang] || LANG_GUIDANCE.en
            }`,
          },
        ],
      },
    });

    const latencyMs = Date.now() - started;
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: '/api/voice/transcribe',
      provider: 'gemini',
      model: TRANSCRIBE_GEMINI_MODEL,
      status: 200,
      latencyMs,
    });
    res.json({
      text: response.text || '',
      model: TRANSCRIBE_GEMINI_MODEL,
      latencyMs,
    });
  } catch (err) {
    const formatted = formatGeminiError(err);
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: '/api/voice/transcribe',
      provider: 'gemini',
      model: TRANSCRIBE_GEMINI_MODEL,
      status: formatted.status,
      latencyMs: Date.now() - started,
    });
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// Two-way continuous voice conversation turn (audio STT -> Multi-AI dialogue -> optional neural TTS)
aiRoutes.post('/voice/converse', rateLimitAi, async (req: AuthedRequest, res: Response) => {
  const started = Date.now();
  const {
    audioBase64,
    mimeType = 'audio/webm',
    transcriptText,
    history = [],
    lang = 'en',
    voice = 'Zephyr',
    includeAudio = true,
    provider: rawProvider,
  } = req.body as {
    audioBase64?: string;
    mimeType?: string;
    transcriptText?: string;
    history?: Array<{ role: 'user' | 'assistant'; text: string }>;
    lang?: string;
    voice?: string;
    includeAudio?: boolean;
    provider?: string;
  };

  const requestedProvider = parseRequestedProvider(rawProvider);
  let userTranscript = String(transcriptText || '').trim().slice(0, 4000);

  if (!userTranscript && audioBase64) {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Audio transcription requires GEMINI_API_KEY on the server, or enable browser voice/text transcript.',
      });
      return;
    }
    const safeAudioMime = /^audio\/[a-z0-9.+-]+$/i.test(mimeType) ? mimeType : 'audio/webm';
    const cleanAudio = audioBase64.replace(/^data:[^;]+;base64,/, '');
    if (Buffer.byteLength(cleanAudio, 'base64') > MAX_MEDIA_BASE64_BYTES) {
      res.status(413).json({ error: 'Voice audio payload exceeds the 12 MB limit.' });
      return;
    }
    try {
      const sttResp = await withTimeout(
        ai.models.generateContent({
          model: TRANSCRIBE_GEMINI_MODEL,
          contents: {
            parts: [
              { inlineData: { mimeType: safeAudioMime, data: cleanAudio } },
              {
                text: `Transcribe the spoken utterance verbatim in ${
                  lang === 'ur' ? 'Urdu' : lang === 'ar' ? 'Arabic' : 'English'
                }. If it is only silence/noise with no speech, return an empty string.`,
              },
            ],
          },
        }),
        18000,
        'Voice call transcription'
      );
      userTranscript = (sttResp.text || '').trim();
    } catch (sttErr) {
      const formatted = formatGeminiError(sttErr);
      res.status(formatted.status).json({ error: sanitizeProviderError(formatted.message) });
      return;
    }
  }

  if (!userTranscript) {
    res.json({ emptySpeech: true, transcript: '', replyText: '' });
    return;
  }

  const sanitizedTurns: ChatTurn[] = [
    ...(Array.isArray(history)
      ? history.slice(-10).map((h) => ({
          role: (h.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
          text: String(h.text || '').slice(0, 2000),
        }))
      : []),
    { role: 'user' as const, text: userTranscript },
  ];

  const voiceSystemPrompt = getSystemPrompt(
    lang,
    'You are in a live voice phone-call conversation. Respond naturally in 1 to 3 concise spoken sentences without markdown bullets, code fences, or special symbols.'
  );

  try {
    const reply = await generateProviderReply({
      provider: requestedProvider,
      systemInstruction: voiceSystemPrompt,
      turns: sanitizedTurns,
    });

    let audioOutBase64: string | undefined;
    let ttsFallbackReason: string | undefined;

    if (includeAudio && reply.text.trim()) {
      const ttsAi = getGeminiTtsClient();
      if (ttsAi) {
        const allowedVoices = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr'];
        const chosenVoice = allowedVoices.includes(voice) ? voice : 'Zephyr';
        try {
          const ttsResp = await withTimeout(
            ttsAi.models.generateContent({
              model: TTS_GEMINI_MODEL,
              contents: [{ role: 'user', parts: [{ text: reply.text.slice(0, 900) }] }],
              config: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: { prebuiltVoiceConfig: { voiceName: chosenVoice } },
                },
              },
            }),
            15000,
            'Voice reply TTS'
          );
          audioOutBase64 = ttsResp.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        } catch (ttsErr) {
          ttsFallbackReason = sanitizeProviderError(formatGeminiError(ttsErr).message);
        }
      } else {
        ttsFallbackReason = 'Using browser speech synthesis.';
      }
    }

    const latencyMs = Date.now() - started;
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: '/api/voice/converse',
      provider: reply.provider,
      model: reply.model,
      status: 200,
      latencyMs,
    });

    res.json({
      emptySpeech: false,
      transcript: userTranscript,
      userTranscript,
      replyText: reply.text,
      audioBase64: audioOutBase64,
      mimeType: audioOutBase64 ? 'audio/wav' : undefined,
      ttsFallbackReason,
      provider: reply.provider,
      model: reply.model,
      failoverUsed: reply.failoverUsed,
      failoverFrom: reply.failoverFrom,
      latencyMs,
    });
  } catch (err) {
    const formatted = formatGeminiError(err);
    recordUsageLog({
      actorKey: req.auth?.actorKey || 'ip:local',
      userId: req.auth?.user?.id,
      route: '/api/voice/converse',
      provider: requestedProvider,
      model: PRIMARY_GEMINI_MODEL,
      status: formatted.status,
      latencyMs: Date.now() - started,
    });
    res.status(formatted.status).json({ error: sanitizeProviderError(formatted.message) });
  }
});

aiRoutes.post('/documents/parse', rateLimitAi, async (req: AuthedRequest, res: Response) => {
  const { fileBase64, fileName = '' } = req.body as {
    fileBase64?: string;
    fileName?: string;
  };
  if (!fileBase64 || typeof fileBase64 !== 'string') {
    res.status(400).json({ error: 'Document file payload is required.' });
    return;
  }

  const cleanBase64 = fileBase64.replace(/^data:[^;]+;base64,/, '');
  if (Buffer.byteLength(cleanBase64, 'base64') > MAX_MEDIA_BASE64_BYTES) {
    res.status(413).json({ error: 'Document payload exceeds the 12 MB limit.' });
    return;
  }
  const lower = String(fileName || '').trim().toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  const ext = dotIdx >= 0 ? lower.slice(dotIdx) : '';
  if (!ALLOWED_DOC_EXTENSIONS.has(ext)) {
    res.status(400).json({
      error:
        'Unsupported document extension. Allowed: .txt, .md, .csv, .json, .docx, .xlsx, .log, .xml, .html, .css, .js, .ts, .tsx, .py',
    });
    return;
  }
  const buf = Buffer.from(cleanBase64, 'base64');

  try {
    let text = '';
    let format = 'text';
    if (lower.endsWith('.docx')) {
      text = await extractDocxText(buf);
      format = 'docx';
    } else if (lower.endsWith('.xlsx')) {
      text = await extractXlsxText(buf);
      format = 'xlsx';
    } else {
      text = buf.toString('utf8').slice(0, 80_000);
      format = lower.endsWith('.csv') ? 'csv' : 'text';
    }

    res.json({
      text,
      format,
      characters: text.length,
    });
  } catch (err) {
    res.status(400).json({
      error: sanitizeProviderError(err instanceof Error ? err.message : 'Unable to parse document file.'),
    });
  }
});

aiRoutes.get('/studio/media-check', (_req: AuthedRequest, res: Response) => {
  res.status(200).json({
    requiresPaidKey: !env.enablePaidGeminiMedia,
    billingEnabled: env.enablePaidGeminiMedia,
    models: ['gemini-3.1-flash-lite-image', 'gemini-omni-1.2-flash'],
    message: env.enablePaidGeminiMedia
      ? 'Paid Gemini image and video generation are enabled on the server.'
      : 'AI image and video generation require a billing-enabled API key. Local Canvas Image Editor, WebM Video Trimmer, and AI Vision/OCR are active and free.',
  });
});
