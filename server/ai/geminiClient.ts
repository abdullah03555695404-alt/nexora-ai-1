import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { env } from '../config/env.ts';

export const PRIMARY_GEMINI_MODEL = 'gemini-4-hydrogen';
export const FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const TTS_GEMINI_MODEL = 'gemini-3.8-flash-lite-tts';
export const TRANSCRIBE_GEMINI_MODEL = 'gemini-3.5-transcribe';
export const LIVE_GEMINI_MODEL = 'gemini-4-live';
export const IMAGE_GEN_GEMINI_MODEL = 'gemini-3.1-flash-lite-image';
export const IMAGE_PRO_GEMINI_MODEL = 'gemini-nano-banana-3';
export const VIDEO_GEN_GEMINI_MODEL = 'gemini-omni-1.2-flash';

const COOLDOWN_MS = 5 * 60 * 1000;
const modelCooldownUntil = new Map<string, number>();

let cachedLiveClient: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI | null {
  if (!env.geminiApiKey) return null;
  return new GoogleGenAI({
    apiKey: env.geminiApiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function getGeminiLiveClient(): GoogleGenAI | null {
  if (!env.geminiApiKey) return null;
  if (!cachedLiveClient) {
    cachedLiveClient = new GoogleGenAI({
      apiKey: env.geminiApiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedLiveClient;
}

export function getGeminiTtsClient(): GoogleGenAI | null {
  if (!env.geminiApiKey) return null;
  return new GoogleGenAI({
    apiKey: env.geminiApiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function isModelInCooldown(model: string): boolean {
  const until = modelCooldownUntil.get(model) || 0;
  if (until > Date.now()) return true;
  if (until > 0) modelCooldownUntil.delete(model);
  return false;
}

export function markModelCooldown(model: string, ms = COOLDOWN_MS): void {
  modelCooldownUntil.set(model, Date.now() + ms);
}

export function getActiveGeminiModel(preferred?: string): string {
  const requested = preferred && isFreeGeminiTextModel(preferred) ? preferred : PRIMARY_GEMINI_MODEL;
  if (requested === PRIMARY_GEMINI_MODEL && isModelInCooldown(PRIMARY_GEMINI_MODEL)) {
    return FALLBACK_GEMINI_MODEL;
  }
  return requested;
}

export function getAlternateGeminiModel(current: string): string {
  return current === PRIMARY_GEMINI_MODEL ? FALLBACK_GEMINI_MODEL : PRIMARY_GEMINI_MODEL;
}

export function isFreeGeminiTextModel(model: string): boolean {
  return model === PRIMARY_GEMINI_MODEL || model === FALLBACK_GEMINI_MODEL;
}

export function getCooldownStatus(): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [model, until] of modelCooldownUntil.entries()) {
    if (until > Date.now()) {
      result[model] = Math.ceil((until - Date.now()) / 1000);
    }
  }
  return result;
}

export function isQuotaOrRateError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.toLowerCase().includes('quota') ||
    msg.toLowerCase().includes('rate limit')
  );
}

export function isTransientModelError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  return (
    isQuotaOrRateError(err) ||
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    msg.includes('500')
  );
}

export async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label = 'AI request'
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s.`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function extractReadableErrorMessage(raw: string, depth = 0): string {
  if (depth > 3) return raw;
  const trimmed = raw.trim();
  const jsonStart = trimmed.indexOf('{');
  const candidate = jsonStart >= 0 ? trimmed.slice(jsonStart) : trimmed;
  try {
    const parsed = JSON.parse(candidate) as { error?: { message?: string } | string; message?: string };
    if (typeof parsed.error === 'object' && parsed.error?.message) {
      return extractReadableErrorMessage(parsed.error.message, depth + 1);
    }
    if (typeof parsed.error === 'string') {
      return extractReadableErrorMessage(parsed.error, depth + 1);
    }
    if (typeof parsed.message === 'string') {
      return extractReadableErrorMessage(parsed.message, depth + 1);
    }
  } catch {
    // Plain text error
  }
  return raw;
}

export function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const clean = extractReadableErrorMessage(raw);
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED')) {
    return {
      status: 400,
      message: 'Gemini API key is missing or invalid. Check Settings > Secrets.',
    };
  }
  if (isQuotaOrRateError(err)) {
    return {
      status: 429,
      message: 'Free Gemini quota reached right now. Please retry shortly.',
    };
  }
  if (raw.toLowerCase().includes('timed out') || raw.toLowerCase().includes('timeout')) {
    return {
      status: 504,
      message: 'AI upstream timed out under load. Please retry shortly.',
    };
  }
  if (raw.includes('503') || raw.includes('UNAVAILABLE')) {
    return {
      status: 503,
      message: clean.slice(0, 220) || 'Gemini service is temporarily busy. Please retry shortly.',
    };
  }
  return {
    status: 502,
    message: clean.slice(0, 240) || 'AI service error.',
  };
}

export function buildModelConfig(model: string, systemInstruction?: string) {
  const config: Record<string, unknown> = {};
  if (systemInstruction) {
    config.systemInstruction = systemInstruction;
  }
  if (model === PRIMARY_GEMINI_MODEL) {
    config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
  }
  return config;
}
