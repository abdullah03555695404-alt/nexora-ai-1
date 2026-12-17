import path from 'node:path';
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

export const builderRoutes = Router();

export interface BuilderFileEntry {
  path: string;
  content: string;
}

const VALID_FRAMEWORKS = new Set(['html-js', 'typescript', 'react-ts']);
const MAX_FILES_PER_PROJECT = 80;
const MAX_TOTAL_CHARS = 1_200_000;

let cachedReactRuntimeBundle: string | null = null;

async function getReactRuntimeBundle(): Promise<string> {
  if (cachedReactRuntimeBundle) return cachedReactRuntimeBundle;
  try {
    const esbuild = await import('esbuild');
    const entrySource = `
      import * as React from 'react';
      import * as ReactDOM from 'react-dom';
      import * as ReactDOMClient from 'react-dom/client';
      import * as ReactJSXRuntime from 'react/jsx-runtime';
      window.__NEXORA_MODULES__ = {
        'react': React,
        'react-dom': ReactDOM,
     ¶»§q«^