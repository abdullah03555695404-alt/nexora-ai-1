import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { env } from './server/config/env.ts';
import './server/db/sqlite.ts';
import { attachAuth, verifyCsrfForCookieAuth } from './server/middleware/auth.ts';
import { aiRoutes } from './server/routes/aiRoutes.ts';
import { authRoutes } from './server/routes/authRoutes.ts';
import { builderRoutes } from './server/routes/builderRoutes.ts';
import { mediaStudioRoutes } from './server/routes/mediaStudioRoutes.ts';
import { unifiedChatRoutes } from './server/routes/unifiedChatRoutes.ts';
import { websiteRoutes } from './server/routes/websiteRoutes.ts';
import { workspaceRoutes } from './server/routes/workspaceRoutes.ts';
import { autonomousRoutes } from './server/routes/autonomousRoutes.ts';
import { attachLiveVoiceWebSocket } from './server/liveVoiceWs.ts';

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'microphone=(self), camera=(self)');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    next();
  });
  app.use(express.json({ limit: '18mb' }));
  app.use(attachAuth);
  app.use('/api', verifyCsrfForCookieAuth);

  const ffmpegWorkerDir = path.resolve(process.cwd(),¶»§q«^