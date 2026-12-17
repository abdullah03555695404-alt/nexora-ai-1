import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import JSZip from 'jszip';
import { Router, type Response } from 'express';
import { getCooldownStatus } from '../ai/geminiClient.ts';
import { listProviders, testProviderConnection, type ProviderId } from '../ai/providerRegistry.ts';
import { env } from '../config/env.ts';
import { backupsDir, db, dbPath } from '../db/sqlite.ts';
import {
  getActorDailyUsage,
  getRateLimits,
  rateLimitAi,
  recordUsageLog,
  requireAdmin,
  requireAuth,
  type AuthedRequest,
} from '../middleware/auth.ts';

export const workspaceRoutes = Router();

const PROJECT_ARCHITECTURE = [
  { path: 'server.ts', role: 'Express + Vite middleware/static entry point (port 3000) with security headers & dev manifest' },
  { path: 'server/config/env.ts', role: 'Server-side environment variables loader' },
  { path: 'server/db/sqlite.ts', role: 'node:sqlite WAL schema for users, sessions, settings, threads, items, projects, logs' },
  { path: 'server/middleware/auth.ts', role: 'scrypt hashing, HMAC sessions, single-use WS tickets, RBAC, quota rate limiting' },
  { path: 'server/ai/geminiClient.ts', role: 'GoogleGenAI client + smart 429 cooldown routing' },
  { path: 'server/ai/providerRegistry.ts', role: 'Multi-provider adapter (Gemini/Groq/OpenRouter/OpenAI/Claude/Ollama) with failover' },
  { path: 'server/routes/authRoutes.ts', role: 'Auth, sessions, WS tickets, and protected first-run admin setup' },
  {¶»§q«^