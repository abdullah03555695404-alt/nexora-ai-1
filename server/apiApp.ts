import express from 'express';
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

app.use('/api/auth', authRoutes);
app.use('/api', aiRoutes);
app.use('/api', unifiedChatRoutes);
app.use('/api', mediaStudioRoutes);
app.use('/api', builderRoutes);
app.use('/api', websiteRoutes);
app.use('/api', workspaceRoutes);
app.use('/api', autonomousRoutes);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

app.use((err: { status?: number; type?: string; message?: string }, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err?.type === 'entity.too.large' || err?.status === 413) {
    res.status(413).json({ error: 'Request payload exceeds the server size limit.' });
    return;
  }
  if (req.path.startsWith('/api')) {
    res.status(err?.status || 400).json({ error: err?.message || 'Malformed API request.' });
    return;
  }
  next(err);
});

export default app;
