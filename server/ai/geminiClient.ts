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
    apiKey: env.geminiAp¶»§q«^