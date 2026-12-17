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
    for (¶»§q«^