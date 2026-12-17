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

function sanitizeFiles(raw: unknown): Bu���q�^