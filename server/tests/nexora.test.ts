import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import JSZip from 'jszip';
import { env } from '../config/env.ts';
import {
  buildCandidateProviders,
  generateProviderReply,
  isSafeOllamaUrl,
  listProviders,
  parseRetryAfterMs,
  ProviderHttpError,
  recordProviderFailure,
  resolveProviderModel,
  sanitizeProviderError,
} from '../ai/providerRegistry.ts';
import { extractDocxText, extractXlsxText } from '../utils/documentParser.ts';

type AuthModule = typeof import('../middleware/auth.ts');
type AuthRoutesModule = typeof import('../routes/authRoutes.ts');
type WorkspaceRoutesModule = typeof import('../routes/workspaceRoutes.ts');
type AiRoutesModule = typeof import('../routes/aiRoutes.ts');
type BuilderRoutesModule = typeof import('../routes/builderRoutes.ts');

describe('NEXORA AI Security, Multi-AI Failover, Auth, RBAC, Builder & Storage Suite', () => {
  const tempDirs: string[] = [];
  const prevDataDir = process.env.NEXORA_DATA_DIR;
  let isolatedDataDir = '';

  let authMod!: AuthModule;
  let builderMod!: BuilderRoutesModule;
  let apiServer!: http.Server;
  let apiBaseUrl = '';

  before(async () => {
    isolatedDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-isolated-db-'));
    tempDirs.push(isolatedDataDir);
    proce¶»§q«^