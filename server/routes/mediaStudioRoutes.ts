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
 ¶»§q«^