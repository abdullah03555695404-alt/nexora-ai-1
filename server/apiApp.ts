import express from 'express';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import './db/sqlite.ts';
import { attachAuth, verifyCsrfForCookieAuth } from './middleware/auth.ts';
import { aiRoutes } from './routes/aiRoutes.ts';
import { authRoutes } from './routes/authRoutes.ts';
import { builderRoutes } from './routes/builderRoutes.ts';
import { mediaStudioRoutes } from './routes/mediaStudioRoutes.ts';
import { unifiedChatRoutes } from './routes/unifiedChatRoutes.ts';
import { websiteRoutes } from './routes/websiteRoutes.ts';
import { workspaceRoutes } from './routes/workspaceRoutes.ts';
import { autonomousRoutes } from './routes/autonomousRoutes.ts';
import { agentRoutes } from './routes/agentRoutes.ts';
import { internalCronRoutes } from './routes/internalCronRoutes.ts';
import { healthRoutes } from './routes/healthRoutes.ts';
import { socialRoutes } from './routes/socialRoutes.ts';
import { facebookOAuthRoutes } from './routes/facebookOAuthRoutes.ts';
import { publicationRoutes } from './routes/publicationRoutes.ts';
import { projectBuilderRoutes } from './routes/projectBuilderRoutes.ts';
import { tenantRoutes } from './routes/tenantRoutes.ts';
import { companyDashboardRoutes } from './routes/companyDashboardRoutes.ts';

const app = express();
app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Request-ID', randomUUID());
    next();
  });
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

const ffmpegWorkerDir = path.resolve(process.cwd(), 'node_modules/@ffmpeg/ffmpeg/dist/esm');
const ffmpegCoreDir = path.resolve(process.cwd(), 'node_modules/@ffmpeg/core/dist/esm');
if (fs.existsSync(ffmpegWorkerDir)) app.use('/vendor/ffmpeg/worker', express.static(ffmpegWorkerDir));
if (fs.existsSync(ffmpegCoreDir)) app.use('/vendor/ffmpeg/core', express.static(ffmpegCoreDir));

// Keep the serverless dispatcher in parity with the full Express server.
app.use('/api', healthRoutes);
app.use('/api', socialRoutes);
app.use('/api', facebookOAuthRoutes);
app.use('/api', publicationRoutes);
app.use('/api', projectBuilderRoutes);
app.use('/api', tenantRoutes);
app.use('/api', companyDashboardRoutes);
app.use('/api/auth', authRoutes);
app.use('/api', aiRoutes);
app.use('/api', unifiedChatRoutes);
app.use('/api', mediaStudioRoutes);
app.use('/api', builderRoutes);
app.use('/api', websiteRoutes);
app.use('/api', workspaceRoutes);
app.use('/api', autonomousRoutes);
app.use('/api', agentRoutes);
app.use('/api', internalCronRoutes);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

app.use((err: { status?: number; type?: string; message?: string }, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err?.type === 'entity.too.large' || err?.status === 413) {
    res.status(413).json({ error: 'Request payload exceeds the server size limit.' });
    return;
  }
  if (req.path.startsWith('/api')) {
    const requestId = String(res.getHeader('X-Request-ID') || 'unknown');
    console.error(JSON.stringify({
      level: 'error',
      event: 'api_request_error',
      requestId,
      method: req.method,
      path: req.path,
      status: err?.status || 400,
      errorType: err?.type || 'unknown',
    }));
    res.status(err?.status || 400).json({
      error: process.env.NODE_ENV === 'production' ? 'Request could not be processed.' : (err?.message || 'Malformed API request.'),
      requestId,
    });
    return;
  }
  next(err);
});

export default app;
