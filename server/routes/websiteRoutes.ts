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
    if (map.size >=¶»§q«^