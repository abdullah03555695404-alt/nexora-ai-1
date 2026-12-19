import { env } from '../config/env.ts';
import {
  buildModelConfig,
  formatGeminiError,
  getActiveGeminiModel,
  getAlternateGeminiModel,
  getGeminiClient,
  isQuotaOrRateError,
  isTransientModelError,
  markModelCooldown,
  withTimeout,
  PRIMARY_GEMINI_MODEL,
  FALLBACK_GEMINI_MODEL,
} from './geminiClient.ts';

export type ProviderId = 'gemini' | 'groq' | 'openrouter' | 'openai' | 'anthropic' | 'ollama';
export type ProviderSelectId = ProviderId | 'auto';

export type ProviderStatusState =
  | 'configured'
  | 'connected'
  | 'available'
  | 'temporarily_limited'
  | 'invalid_credentials'
  | 'not_configured';

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  configured: boolean;
  status: ProviderStatusState;
  statusLabel: string;
  cooldownRemainingSec: number;
  lastLatencyMs: number | null;
  lastError: string | null;
  models: string[];
  defaultModel: string;
  supportsVision: boolean;
  freeTierFriendly: boolean;
  note: string;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
  imageBase64?: string;
  imageMimeType?: string;
}

export const MAX_CHAT_IMAGE_BYTES = 8 * 1024 * 1024;

export function validateChatImages(turns: unknown[]): { status: 400 | 413; message: string } | null {
  for (const item of turns) {
    if (!item || typeof item !== 'object') {
      return { status: 400, message: 'Each message must be a valid object.' };
    }
    const turn = item as ChatTurn;
    if (turn.imageBase64 === undefined || turn.imageBase64 === '') continue;
    if (typeof turn.imageBase64 !== 'string') {
      return { status: 400, message: 'Image data must be a base64 string.' };
    }
    const mimeType = (turn.imageMimeType || '').toLowerCase();
    if (!/^image\/(png|jpeg|webp|gif)$/.test(mimeType)) {
      return { status: 400, message: 'Unsupported or missing image MIME type.' };
    }
    const encoded = turn.imageBase64;
    if (encoded.length > Math.ceil(MAX_CHAT_IMAGE_BYTES / 3) * 4) {
      return { status: 413, message: 'Image exceeds the 8 MB limit.' };
    }
    if (encoded.length % 4 !== 0) {
      return { status: 400, message: 'Image data must be valid base64.' };
    }
    const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
    const decodedBytes = (encoded.length / 4) * 3 - padding;
    if (decodedBytes > MAX_CHAT_IMAGE_BYTES) {
      return { status: 413, message: 'Image exceeds the 8 MB limit.' };
    }
    // Validate in a bounded, linear scan. Large regex matches can overflow
    // the JavaScript regexp engine's stack on multi-megabyte image payloads.
    const dataEnd = encoded.length - padding;
    for (let i = 0; i < dataEnd; i += 1) {
      const code = encoded.charCodeAt(i);
      const valid =
        (code >= 65 && code <= 90) ||
        (code >= 97 && code <= 122) ||
        (code >= 48 && code <= 57) ||
        code === 43 ||
        code === 47;
      if (!valid) {
        return { status: 400, message: 'Image data must be valid base64.' };
      }
    }
    if (padding > 0 && encoded.slice(dataEnd).length !== padding) {
      return { status: 400, message: 'Image data must be valid base64.' };
    }
    if (padding === 2 && encoded.charCodeAt(dataEnd - 1) % 4 !== 0) {
      return { status: 400, message: 'Image data must be valid base64.' };
    }
    if (padding === 1 && encoded.charCodeAt(dataEnd - 1) % 16 !== 0) {
      return { status: 400, message: 'Image data must be valid base64.' };
    }
  }
  return null;
}

export interface FailoverMeta {
  requestedProvider: ProviderSelectId;
  failoverUsed: boolean;
  failoverFrom?: ProviderId;
  failoverReason?: string;
}

interface ProviderRuntimeState {
  status: ProviderStatusState;
  cooldownUntil: number;
  lastCheckedAt: number | null;
  lastLatencyMs: number | null;
  lastError: string | null;
}

const providerStates = new Map<ProviderId, ProviderRuntimeState>();

export const PROVIDER_PRIORITY: ProviderId[] = [
  'gemini',
  'groq',
  'openrouter',
  'openai',
  'anthropic',
  'ollama',
];

export function sanitizeProviderError(raw: unknown): string {
  const msg = raw instanceof Error ? raw.message : String(raw || 'Provider error');
  return msg
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_KEY]')
    .replace(/sk-[0-9A-Za-z\-_]{16,}/g, '[REDACTED_KEY]')
    .replace(/gsk_[0-9A-Za-z\-_]{16,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[^\s"']+/gi, 'Bearer [REDACTED]')
    .slice(0, 240);
}

export function isSafeOllamaUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    if (isLoopback) {
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    }
    if (parsed.protocol !== 'https:') return false;
    if (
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

export function isProviderConfigured(id: ProviderId): boolean {
  switch (id) {
    case 'gemini':
      return Boolean(env.geminiApiKey);
    case 'groq':
      return Boolean(env.groqApiKey);
    case 'openrouter':
      return Boolean(env.openRouterApiKey);
    case 'openai':
      return Boolean(env.openAiApiKey);
    case 'anthropic':
      return Boolean(env.anthropicApiKey);
    case 'ollama':
      return isSafeOllamaUrl(env.ollamaBaseUrl);
    default:
      return false;
  }
}

function getOrInitState(id: ProviderId): ProviderRuntimeState {
  const existing = providerStates.get(id);
  if (existing) {
    if (existing.cooldownUntil > 0 && existing.cooldownUntil <= Date.now()) {
      existing.cooldownUntil = 0;
      if (existing.status === 'temporarily_limited') {
        existing.status = isProviderConfigured(id) ? 'available' : 'not_configured';
      }
    }
    return existing;
  }
  const initial: ProviderRuntimeState = {
    status: isProviderConfigured(id) ? 'configured' : 'not_configured',
    cooldownUntil: 0,
    lastCheckedAt: null,
    lastLatencyMs: null,
    lastError: null,
  };
  providerStates.set(id, initial);
  return initial;
}

function recordProviderSuccess(id: ProviderId, latencyMs: number): void {
  const st = getOrInitState(id);
  st.status = 'connected';
  st.cooldownUntil = 0;
  st.lastCheckedAt = Date.now();
  st.lastLatencyMs = Math.max(0, Math.round(latencyMs));
  st.lastError = null;
}

function isAuthCredentialError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('api_key_invalid') ||
    msg.includes('permission_denied') ||
    msg.includes('invalid api key') ||
    msg.includes('invalid_api_key') ||
    msg.includes('http 401') ||
    msg.includes('http 403') ||
    msg.includes('unauthorized')
  );
}

export class ProviderHttpError extends Error {
  status: number;
  retryAfterMs?: number;

  constructor(message: string, status: number, retryAfterMs?: number) {
    super(message);
    this.name = 'ProviderHttpError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export function parseRetryAfterMs(headerVal: string | null | undefined): number | undefined {
  if (!headerVal) return undefined;
  const trimmed = headerVal.trim();
  if (!trimmed) return undefined;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const ms = Math.round(Number(trimmed) * 1000);
    return Math.max(5_000, Math.min(1_800_000, ms));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) {
      return Math.max(5_000, Math.min(1_800_000, delta));
    }
  }
  return undefined;
}

const PROVIDER_DEFS: Array<{
  id: ProviderId;
  label: string;
  models: string[];
  defaultModel: string;
  supportsVision: boolean;
  freeTierFriendly: boolean;
  configuredNote: string;
  missingNote: string;
}> = [
  {
    id: 'gemini',
    label: 'Google Gemini',
    models: [PRIMARY_GEMINI_MODEL, FALLBACK_GEMINI_MODEL],
    defaultModel: PRIMARY_GEMINI_MODEL,
    supportsVision: true,
    freeTierFriendly: true,
    configuredNote: 'Active via server secret GEMINI_API_KEY',
    missingNote: 'Set GEMINI_API_KEY in Secrets',
  },
  {
    id: 'groq',
    label: 'Groq Cloud',
    models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
    defaultModel: 'llama-3.3-70b-versatile',
    supportsVision: false,
    freeTierFriendly: true,
    configuredNote: 'Active via server secret GROQ_API_KEY',
    missingNote: 'Add GROQ_API_KEY in Secrets to enable fast free-tier failover',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    models: ['meta-llama/llama-3.3-70b-instruct:free', 'google/gemma-3-27b-it:free'],
    defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
    supportsVision: true,
    freeTierFriendly: true,
    configuredNote: 'Active via server secret OPENROUTER_API_KEY',
    missingNote: 'Add OPENROUTER_API_KEY in Secrets to enable',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    models: ['gpt-4o-mini', 'gpt-4.1-mini'],
    defaultModel: 'gpt-4o-mini',
    supportsVision: true,
    freeTierFriendly: false,
    configuredNote: 'Active via server secret OPENAI_API_KEY',
    missingNote: 'Add OPENAI_API_KEY in Secrets to enable',
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    models: ['claude-3-5-haiku-latest', 'claude-sonnet-4-0'],
    defaultModel: 'claude-3-5-haiku-latest',
    supportsVision: false,
    freeTierFriendly: false,
    configuredNote: 'Active via server secret ANTHROPIC_API_KEY',
    missingNote: 'Add ANTHROPIC_API_KEY in Secrets to enable',
  },
  {
    id: 'ollama',
    label: 'Ollama Local',
    models: ['llama3.2', 'qwen2.5'],
    defaultModel: 'llama3.2',
    supportsVision: false,
    freeTierFriendly: true,
    configuredNote: 'Active via OLLAMA_BASE_URL',
    missingNote: 'Set OLLAMA_BASE_URL in environment to enable',
  },
];

export function resolveProviderModel(id: ProviderId, requested?: string): string {
  const def = PROVIDER_DEFS.find((d) => d.id === id);
  if (!def) return PRIMARY_GEMINI_MODEL;
  const trimmed = typeof requested === 'string' ? requested.trim() : '';
  if (!trimmed || trimmed === 'auto') return def.defaultModel;
  if (def.models.includes(trimmed)) return trimmed;
  if (
    id === 'ollama' &&
    !/^(gemini-|gpt-|claude-|llama-3\.|meta-llama\/|google\/)/i.test(trimmed)
  ) {
    return trimmed.slice(0, 64);
  }
  return def.defaultModel;
}

export function recordProviderFailure(id: ProviderId, err: unknown, retryAfterMs?: number): void {
  const st = getOrInitState(id);
  st.lastCheckedAt = Date.now();
  st.lastError = sanitizeProviderError(err);
  const extractedRetryAfter =
    typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs)
      ? retryAfterMs
      : err instanceof ProviderHttpError
        ? err.retryAfterMs
        : undefined;
  if (isAuthCredentialError(err)) {
    st.status = 'invalid_credentials';
    st.cooldownUntil = Date.now() + 10 * 60_000;
  } else if (isQuotaOrRateError(err) || isTransientModelError(err) || extractedRetryAfter) {
    st.status = 'temporarily_limited';
    const fallbackMs = isQuotaOrRateError(err) ? 180_000 : 45_000;
    st.cooldownUntil = Date.now() + (extractedRetryAfter || fallbackMs);
  }
}

const STATUS_LABELS: Record<ProviderStatusState, string> = {
  configured: 'Configured',
  connected: 'Connected',
  available: 'Available',
  temporarily_limited: 'Temporarily limited',
  invalid_credentials: 'Invalid credentials',
  not_configured: 'Not configured',
};

export function listProviders(): ProviderInfo[] {
  const now = Date.now();
  return PROVIDER_DEFS.map((def) => {
    const configured = isProviderConfigured(def.id);
    const st = getOrInitState(def.id);
    const effectiveStatus: ProviderStatusState = !configured
      ? 'not_configured'
      : st.cooldownUntil > now && st.status === 'temporarily_limited'
        ? 'temporarily_limited'
        : st.status === 'not_configured'
          ? 'configured'
          : st.status;
    const cooldownRemainingSec =
      st.cooldownUntil > now ? Math.ceil((st.cooldownUntil - now) / 1000) : 0;

    return {
      id: def.id,
      label: def.label,
      configured,
      status: effectiveStatus,
      statusLabel: STATUS_LABELS[effectiveStatus],
      cooldownRemainingSec,
      lastLatencyMs: st.lastLatencyMs,
      lastError: st.lastError,
      models: def.models,
      defaultModel: def.defaultModel,
      supportsVision: def.supportsVision,
      freeTierFriendly: def.freeTierFriendly,
      note: configured ? def.configuredNote : def.missingNote,
    };
  });
}

function toGeminiContents(turns: ChatTurn[]) {
  return turns.map((turn) => {
    const parts: Array<Record<string, unknown>> = [];
    if (turn.imageBase64 && turn.imageMimeType) {
      parts.push({
        inlineData: {
          mimeType: turn.imageMimeType,
          data: turn.imageBase64,
        },
      });
    }
    parts.push({ text: turn.text || ' ' });
    return {
      role: turn.role === 'assistant' ? 'model' : 'user',
      parts,
    };
  });
}

async function runOpenAiCompatible(params: {
  url: string;
  headers: Record<string, string>;
  model: string;
  systemInstruction: string;
  turns: ChatTurn[];
  onChunk?: (chunk: string) => void;
}): Promise<{ text: string; model: string }> {
  const messages = [
    { role: 'system', content: params.systemInstruction },
    ...params.turns.map((turn) => {
      if (!turn.imageBase64) {
        return { role: turn.role, content: turn.text };
      }

      const mimeType = (turn.imageMimeType || '').toLowerCase();
      if (!/^image\/(png|jpeg|webp|gif)$/.test(mimeType)) {
        throw new Error('Unsupported image MIME type for external provider.');
      }

      return {
        role: turn.role,
        content: [
          { type: 'text', text: turn.text || ' ' },
          {
            type: 'image_url',
            image_url: {
              url: `data:${mimeType};base64,${turn.imageBase64}`,
            },
          },
        ],
      };
    }),
  ];

  const useStream = Boolean(params.onChunk);
  const resp = await fetch(params.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...params.headers,
    },
    body: JSON.stringify({
      model: params.model,
      messages,
      stream: useStream,
    }),
    signal: AbortSignal.timeout(25000),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    const retryAfterMs = parseRetryAfterMs(resp.headers.get('retry-after'));
    throw new ProviderHttpError(
      `Provider HTTP ${resp.status}: ${sanitizeProviderError(errText)}`,
      resp.status,
      retryAfterMs
    );
  }

  if (useStream && resp.body) {
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
          };
          const piece = parsed.choices?.[0]?.delta?.content || parsed.choices?.[0]?.message?.content || '';
          if (piece) {
            fullText += piece;
            params.onChunk?.(piece);
          }
        } catch {
          // Ignore malformed SSE chunk
        }
      }
    }
    if (!fullText.trim()) throw new Error('Empty streaming response from external provider.');
    return { text: fullText, model: params.model };
  }

  const data = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content?.trim() || '';
  if (!text) throw new Error('Empty response from external provider.');
  return { text, model: params.model };
}

async function generateSingleProviderReply(params: {
  provider: ProviderId;
  model?: string;
  systemInstruction: string;
  turns: ChatTurn[];
}): Promise<{ text: string; provider: ProviderId; model: string }> {
  const started = Date.now();
  try {
    if (params.provider === 'groq') {
      if (!env.groqApiKey) throw new Error('GROQ_API_KEY is not configured on the server.');
      const chosen = resolveProviderModel('groq', params.model);
      const res = await runOpenAiCompatible({
        url: 'https://api.groq.com/openai/v1/chat/completions',
        headers: { Authorization: `Bearer ${env.groqApiKey}` },
        model: chosen,
        systemInstruction: params.systemInstruction,
        turns: params.turns,
      });
      recordProviderSuccess('groq', Date.now() - started);
      return { ...res, provider: 'groq' };
    }

    if (params.provider === 'openrouter') {
      if (!env.openRouterApiKey) throw new Error('OPENROUTER_API_KEY is not configured on the server.');
      const hasImageInput = params.turns.some((turn) => Boolean(turn.imageBase64));
      const chosen = hasImageInput
        ? 'google/gemma-3-27b-it:free'
        : resolveProviderModel('openrouter', params.model);
      const res = await runOpenAiCompatible({
        url: 'https://openrouter.ai/api/v1/chat/completions',
        headers: { Authorization: `Bearer ${env.openRouterApiKey}` },
        model: chosen,
        systemInstruction: params.systemInstruction,
        turns: params.turns,
      });
      recordProviderSuccess('openrouter', Date.now() - started);
      return { ...res, provider: 'openrouter' };
    }

    if (params.provider === 'openai') {
      if (!env.openAiApiKey) throw new Error('OPENAI_API_KEY is not configured on the server.');
      const chosen = resolveProviderModel('openai', params.model);
      const res = await runOpenAiCompatible({
        url: 'https://api.openai.com/v1/chat/completions',
        headers: { Authorization: `Bearer ${env.openAiApiKey}` },
        model: chosen,
        systemInstruction: params.systemInstruction,
        turns: params.turns,
      });
      recordProviderSuccess('openai', Date.now() - started);
      return { ...res, provider: 'openai' };
    }

    if (params.provider === 'anthropic') {
      if (!env.anthropicApiKey) throw new Error('ANTHROPIC_API_KEY is not configured on the server.');
      const chosen = resolveProviderModel('anthropic', params.model);
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': env.anthropicApiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: chosen,
          max_tokens: 2048,
          system: params.systemInstruction,
          messages: params.turns.map((t) => ({ role: t.role, content: t.text })),
        }),
        signal: AbortSignal.timeout(25000),
      });
      if (!resp.ok) {
        const retryAfterMs = parseRetryAfterMs(resp.headers.get('retry-after'));
        throw new ProviderHttpError(
          `Anthropic HTTP ${resp.status}: ${sanitizeProviderError(await resp.text())}`,
          resp.status,
          retryAfterMs
        );
      }
      const data = (await resp.json()) as { content?: Array<{ text?: string }> };
      recordProviderSuccess('anthropic', Date.now() - started);
      return {
        text: data.content?.[0]?.text || '',
        provider: 'anthropic',
        model: chosen,
      };
    }

    if (params.provider === 'ollama') {
      if (!isSafeOllamaUrl(env.ollamaBaseUrl)) {
        throw new Error('OLLAMA_BASE_URL is not configured or invalid.');
      }
      const chosen = resolveProviderModel('ollama', params.model);
      const base = env.ollamaBaseUrl.replace(/\/$/, '');
      const res = await runOpenAiCompatible({
        url: `${base}/v1/chat/completions`,
        headers: {},
        model: chosen,
        systemInstruction: params.systemInstruction,
        turns: params.turns,
      });
      recordProviderSuccess('ollama', Date.now() - started);
      return { ...res, provider: 'ollama' };
    }

    // Gemini
    const ai = getGeminiClient();
    if (!ai) throw new Error('GEMINI_API_KEY is not configured on the server.');

    const activeModel = getActiveGeminiModel(params.model);
    const contents = toGeminiContents(params.turns);

    const runAltWithRetry = async (altModel: string) => {
      try {
        return await withTimeout(
          ai.models.generateContent({
            model: altModel,
            contents,
            config: buildModelConfig(altModel, params.systemInstruction),
          }),
          22000,
          altModel
        );
      } catch (altErr) {
        if (isTransientModelError(altErr)) {
          await new Promise((r) => setTimeout(r, 700));
          return await withTimeout(
            ai.models.generateContent({
              model: altModel,
              contents,
              config: buildModelConfig(altModel, params.systemInstruction),
            }),
            22000,
            altModel
          );
        }
        throw altErr;
      }
    };

    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model: activeModel,
          contents,
          config: buildModelConfig(activeModel, params.systemInstruction),
        }),
        22000,
        activeModel
      );
      recordProviderSuccess('gemini', Date.now() - started);
      return {
        text: response.text || '',
        provider: 'gemini',
        model: activeModel,
      };
    } catch (err) {
      if (isTransientModelError(err)) {
        markModelCooldown(activeModel, isQuotaOrRateError(err) ? 5 * 60_000 : 60_000);
        const altModel = getAlternateGeminiModel(activeModel);
        const fallback = await runAltWithRetry(altModel);
        recordProviderSuccess('gemini', Date.now() - started);
        return {
          text: fallback.text || '',
          provider: 'gemini',
          model: altModel,
        };
      }
      throw err;
    }
  } catch (err) {
    recordProviderFailure(params.provider, err);
    throw err;
  }
}

export function buildCandidateProviders(params: {
  requested: ProviderSelectId;
  hasBinaryMedia?: boolean;
  allowFailover?: boolean;
}): ProviderId[] {
  const configuredList = listProviders().filter((p) => p.configured);
  const eligible = params.hasBinaryMedia
    ? configuredList.filter((p) => p.supportsVision)
    : configuredList;

  const isHealthy = (p: ProviderInfo) =>
    p.status !== 'invalid_credentials' && p.cooldownRemainingSec === 0;

  if (params.requested !== 'auto') {
    const chosen = eligible.find((p) => p.id === params.requested);
    const ordered: ProviderId[] = [params.requested];
    if (params.allowFailover !== false) {
      for (const cand of eligible) {
        if (cand.id !== params.requested && isHealthy(cand)) {
          ordered.push(cand.id);
        }
      }
    }
    if (!chosen && ordered.length === 1) return ordered;
    return ordered;
  }

  const healthyFirst = eligible.filter(isHealthy).map((p) => p.id);
  const fallbackLimited = eligible.filter((p) => !isHealthy(p) && p.status !== 'invalid_credentials').map((p) => p.id);
  const combined = [...healthyFirst, ...fallbackLimited];
  return combined.length > 0 ? combined : ['gemini'];
}

export async function generateProviderReply(params: {
  provider: ProviderSelectId;
  model?: string;
  systemInstruction: string;
  turns: ChatTurn[];
  allowFailover?: boolean;
}): Promise<{ text: string; provider: ProviderId; model: string } & FailoverMeta> {
  const hasBinaryMedia = params.turns.some((t) => Boolean(t.imageBase64));
  const candidates = buildCandidateProviders({
    requested: params.provider,
    hasBinaryMedia,
    allowFailover: params.allowFailover,
  });

  let firstFailedProvider: ProviderId | undefined;
  let firstErrorMsg = '';
  let lastErr: unknown = new Error('No configured AI provider available.');

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const modelForCandidate = candidate === params.provider || params.provider === 'auto' ? params.model : undefined;
    try {
      const res = await generateSingleProviderReply({
        provider: candidate,
        model: modelForCandidate,
        systemInstruction: params.systemInstruction,
        turns: params.turns,
      });
      return {
        ...res,
        requestedProvider: params.provider,
        failoverUsed: Boolean(firstFailedProvider),
        ...(firstFailedProvider
          ? {
              failoverFrom: firstFailedProvider,
              failoverReason: firstErrorMsg,
            }
          : {}),
      };
    } catch (err) {
      lastErr = err;
      if (!firstFailedProvider) {
        firstFailedProvider = candidate;
        firstErrorMsg = formatGeminiError(err).message;
      }
      const isLast = i === candidates.length - 1;
      if (isLast) throw err;
    }
  }

  throw lastErr;
}

async function streamSingleProviderReply(params: {
  provider: ProviderId;
  model?: string;
  systemInstruction: string;
  turns: ChatTurn[];
  onChunk: (chunk: string) => void;
}): Promise<{ provider: ProviderId; model: string; fullText: string }> {
  const started = Date.now();
  try {
    if (params.provider === 'groq') {
      if (!env.groqApiKey) throw new Error('GROQ_API_KEY is not configured on the server.');
      const chosen = resolveProviderModel('groq', params.model);
      const res = await runOpenAiCompatible({
        url: 'https://api.groq.com/openai/v1/chat/completions',
        headers: { Authorization: `Bearer ${env.groqApiKey}` },
        model: chosen,
        systemInstruction: params.systemInstruction,
        turns: params.turns,
        onChunk: params.onChunk,
      });
      recordProviderSuccess('groq', Date.now() - started);
      return { provider: 'groq', model: res.model, fullText: res.text };
    }

    if (params.provider === 'openrouter') {
      if (!env.openRouterApiKey) throw new Error('OPENROUTER_API_KEY is not configured on the server.');
      const hasImageInput = params.turns.some((turn) => Boolean(turn.imageBase64));
      const chosen = hasImageInput
        ? 'google/gemma-3-27b-it:free'
        : resolveProviderModel('openrouter', params.model);
      const res = await runOpenAiCompatible({
        url: 'https://openrouter.ai/api/v1/chat/completions',
        headers: { Authorization: `Bearer ${env.openRouterApiKey}` },
        model: chosen,
        systemInstruction: params.systemInstruction,
        turns: params.turns,
        onChunk: params.onChunk,
      });
      recordProviderSuccess('openrouter', Date.now() - started);
      return { provider: 'openrouter', model: res.model, fullText: res.text };
    }

    if (params.provider === 'openai') {
      if (!env.openAiApiKey) throw new Error('OPENAI_API_KEY is not configured on the server.');
      const chosen = resolveProviderModel('openai', params.model);
      const res = await runOpenAiCompatible({
        url: 'https://api.openai.com/v1/chat/completions',
        headers: { Authorization: `Bearer ${env.openAiApiKey}` },
        model: chosen,
        systemInstruction: params.systemInstruction,
        turns: params.turns,
        onChunk: params.onChunk,
      });
      recordProviderSuccess('openai', Date.now() - started);
      return { provider: 'openai', model: res.model, fullText: res.text };
    }

    if (params.provider !== 'gemini') {
      const res = await generateSingleProviderReply({
        provider: params.provider,
        model: params.model,
        systemInstruction: params.systemInstruction,
        turns: params.turns,
      });
      params.onChunk(res.text);
      return { provider: res.provider, model: res.model, fullText: res.text };
    }

    const ai = getGeminiClient();
    if (!ai) throw new Error('GEMINI_API_KEY is not configured on the server.');

    const activeModel = getActiveGeminiModel(params.model);
    const contents = toGeminiContents(params.turns);

    const consumeStream = async (mdl: string) => {
      const stream = await ai.models.generateContentStream({
        model: mdl,
        contents,
        config: buildModelConfig(mdl, params.systemInstruction),
      });
      let fullText = '';
      for await (const chunk of stream) {
        const piece = chunk.text || '';
        if (piece) {
          fullText += piece;
          params.onChunk(piece);
        }
      }
      return fullText;
    };

    try {
      const fullText = await consumeStream(activeModel);
      recordProviderSuccess('gemini', Date.now() - started);
      return { provider: 'gemini', model: activeModel, fullText };
    } catch (err) {
      if (isTransientModelError(err)) {
        markModelCooldown(activeModel, isQuotaOrRateError(err) ? 5 * 60_000 : 60_000);
        const altModel = getAlternateGeminiModel(activeModel);
        try {
          const fullText = await consumeStream(altModel);
          recordProviderSuccess('gemini', Date.now() - started);
          return { provider: 'gemini', model: altModel, fullText };
        } catch (altErr) {
          if (isTransientModelError(altErr)) {
            await new Promise((r) => setTimeout(r, 700));
            const fullText = await consumeStream(altModel);
            recordProviderSuccess('gemini', Date.now() - started);
            return { provider: 'gemini', model: altModel, fullText };
          }
          throw altErr;
        }
      }
      throw err;
    }
  } catch (err) {
    recordProviderFailure(params.provider, err);
    throw err;
  }
}

export async function streamProviderReply(params: {
  provider: ProviderSelectId;
  model?: string;
  systemInstruction: string;
  turns: ChatTurn[];
  onChunk: (chunk: string) => void;
  allowFailover?: boolean;
}): Promise<{ provider: ProviderId; model: string; fullText: string } & FailoverMeta> {
  const hasBinaryMedia = params.turns.some((t) => Boolean(t.imageBase64));
  const candidates = buildCandidateProviders({
    requested: params.provider,
    hasBinaryMedia,
    allowFailover: params.allowFailover,
  });

  let firstFailedProvider: ProviderId | undefined;
  let firstErrorMsg = '';
  let lastErr: unknown = new Error('No configured AI provider available.');

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const modelForCandidate = candidate === params.provider || params.provider === 'auto' ? params.model : undefined;
    let emitted = false;
    try {
      const res = await streamSingleProviderReply({
        provider: candidate,
        model: modelForCandidate,
        systemInstruction: params.systemInstruction,
        turns: params.turns,
        onChunk: (chunk) => {
          emitted = true;
          params.onChunk(chunk);
        },
      });
      return {
        ...res,
        requestedProvider: params.provider,
        failoverUsed: Boolean(firstFailedProvider),
        ...(firstFailedProvider
          ? {
              failoverFrom: firstFailedProvider,
              failoverReason: firstErrorMsg,
            }
          : {}),
      };
    } catch (err) {
      lastErr = err;
      if (emitted) {
        // Partial stream already reached client; do not splice two providers cleanly mid-sentence
        throw err;
      }
      if (!firstFailedProvider) {
        firstFailedProvider = candidate;
        firstErrorMsg = formatGeminiError(err).message;
      }
      if (i === candidates.length - 1) throw err;
    }
  }

  throw lastErr;
}

export async function testProviderConnection(provider: ProviderId): Promise<{
  ok: boolean;
  provider: ProviderId;
  latencyMs: number;
  message: string;
}> {
  const started = Date.now();
  try {
    if (provider === 'gemini') {
      const ai = getGeminiClient();
      if (!ai) {
        return {
          ok: false,
          provider,
          latencyMs: Date.now() - started,
          message: 'GEMINI_API_KEY is not configured.',
        };
      }
      const activeModel = getActiveGeminiModel();
      const resp = await withTimeout(
        ai.models.generateContent({
          model: activeModel,
          contents: 'Reply with OK.',
          config: buildModelConfig(activeModel, 'Reply with OK only.'),
        }),
        12000,
        'Gemini health check'
      );
      const latencyMs = Date.now() - started;
      if (resp.text) recordProviderSuccess('gemini', latencyMs);
      return {
        ok: Boolean(resp.text),
        provider,
        latencyMs,
        message: resp.text ? `Connected (${activeModel})` : 'Empty Gemini response.',
      };
    }

    if (provider === 'groq') {
      if (!env.groqApiKey) {
        return { ok: false, provider, latencyMs: 0, message: 'GROQ_API_KEY is not configured.' };
      }
      const resp = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${env.groqApiKey}` },
        signal: AbortSignal.timeout(10000),
      });
      const latencyMs = Date.now() - started;
      if (resp.ok) recordProviderSuccess('groq', latencyMs);
      else recordProviderFailure('groq', new Error(`HTTP ${resp.status}`));
      return {
        ok: resp.ok,
        provider,
        latencyMs,
        message: resp.ok ? 'Connected to Groq API' : `Groq HTTP ${resp.status}`,
      };
    }

    if (provider === 'openrouter') {
      if (!env.openRouterApiKey) {
        return { ok: false, provider, latencyMs: 0, message: 'OPENROUTER_API_KEY is not configured.' };
      }
      const resp = await fetch('https://openrouter.ai/api/v1/models', {
        headers: { Authorization: `Bearer ${env.openRouterApiKey}` },
        signal: AbortSignal.timeout(10000),
      });
      const latencyMs = Date.now() - started;
      if (resp.ok) recordProviderSuccess('openrouter', latencyMs);
      else recordProviderFailure('openrouter', new Error(`HTTP ${resp.status}`));
      return {
        ok: resp.ok,
        provider,
        latencyMs,
        message: resp.ok ? 'Connected to OpenRouter models API' : `OpenRouter HTTP ${resp.status}`,
      };
    }

    if (provider === 'openai') {
      if (!env.openAiApiKey) {
        return { ok: false, provider, latencyMs: 0, message: 'OPENAI_API_KEY is not configured.' };
      }
      const resp = await fetch('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${env.openAiApiKey}` },
        signal: AbortSignal.timeout(10000),
      });
      const latencyMs = Date.now() - started;
      if (resp.ok) recordProviderSuccess('openai', latencyMs);
      else recordProviderFailure('openai', new Error(`HTTP ${resp.status}`));
      return {
        ok: resp.ok,
        provider,
        latencyMs,
        message: resp.ok ? 'Connected to OpenAI models API' : `OpenAI HTTP ${resp.status}`,
      };
    }

    if (provider === 'anthropic') {
      if (!env.anthropicApiKey) {
        return { ok: false, provider, latencyMs: 0, message: 'ANTHROPIC_API_KEY is not configured.' };
      }
      const resp = await fetch('https://api.anthropic.com/v1/models', {
        headers: {
          'x-api-key': env.anthropicApiKey,
          'anthropic-version': '2023-06-01',
        },
        signal: AbortSignal.timeout(10000),
      });
      const latencyMs = Date.now() - started;
      if (resp.ok) recordProviderSuccess('anthropic', latencyMs);
      else recordProviderFailure('anthropic', new Error(`HTTP ${resp.status}`));
      return {
        ok: resp.ok,
        provider,
        latencyMs,
        message: resp.ok ? 'Connected to Anthropic API' : `Anthropic HTTP ${resp.status}`,
      };
    }

    if (provider === 'ollama') {
      if (!isSafeOllamaUrl(env.ollamaBaseUrl)) {
        return { ok: false, provider, latencyMs: 0, message: 'OLLAMA_BASE_URL is not configured or unsafe.' };
      }
      const base = env.ollamaBaseUrl.replace(/\/$/, '');
      const resp = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(8000) });
      const latencyMs = Date.now() - started;
      if (resp.ok) recordProviderSuccess('ollama', latencyMs);
      else recordProviderFailure('ollama', new Error(`HTTP ${resp.status}`));
      return {
        ok: resp.ok,
        provider,
        latencyMs,
        message: resp.ok ? 'Connected to Ollama endpoint' : `Ollama HTTP ${resp.status}`,
      };
    }

    return { ok: false, provider, latencyMs: 0, message: 'Unsupported provider.' };
  } catch (err) {
    recordProviderFailure(provider, err);
    return {
      ok: false,
      provider,
      latencyMs: Date.now() - started,
      message: sanitizeProviderError(err),
    };
  }
}
