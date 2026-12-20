import { notifyOpsAlert } from './server/monitoring/alerts.ts';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { randomUUID } from 'node:crypto';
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
import { agentRoutes } from './server/routes/agentRoutes.ts';
import { internalCronRoutes } from './server/routes/internalCronRoutes.ts';
import { attachLiveVoiceWebSocket } from './server/liveVoiceWs.ts';
import { healthRoutes } from './server/routes/healthRoutes.ts';
import { socialRoutes } from './server/routes/socialRoutes.ts';
import { facebookOAuthRoutes } from './server/routes/facebookOAuthRoutes.ts';
import { publicationRoutes } from './server/routes/publicationRoutes.ts';
import { projectBuilderRoutes } from './server/routes/projectBuilderRoutes.ts';
import { tenantRoutes } from './server/routes/tenantRoutes.ts';
import { companyDashboardRoutes } from './server/routes/companyDashboardRoutes.ts';

async function startServer() {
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
  app.use(express.urlencoded({ extended: false, limit: '4kb' }));
  app.use(attachAuth);
  app.use('/api', verifyCsrfForCookieAuth);

  const ffmpegWorkerDir = path.resolve(process.cwd(), 'node_modules/@ffmpeg/ffmpeg/dist/esm');
  const ffmpegCoreDir = path.resolve(process.cwd(), 'node_modules/@ffmpeg/core/dist/esm');
  if (fs.existsSync(ffmpegWorkerDir)) {
    app.use('/vendor/ffmpeg/worker', express.static(ffmpegWorkerDir));
  }
  if (fs.existsSync(ffmpegCoreDir)) {
    app.use('/vendor/ffmpeg/core', express.static(ffmpegCoreDir));
  }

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
    void notifyOpsAlert('api_request_error', `status=${err?.status || 400}; type=${err?.type || 'unknown'}`);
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
        error: env.isProduction ? 'Request could not be processed.' : (err?.message || 'Malformed API request.'),
        requestId,
      });
      return;
    }
    next(err);
  });

  const httpServer = http.createServer(app);
  attachLiveVoiceWebSocket(httpServer);

  if (!env.isProduction) {
    process.env.DISABLE_HMR = 'true';
    app.get('/manifest.webmanifest', (_req, res) => {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.json({
        id: '/',
        name: 'NEXORA AI',
        short_name: 'NEXORA AI',
        description: 'Multilingual full-stack AI workspace supporting English, Urdu, and Arabic.',
        theme_color: '#0F172A',
        background_color: '#0F172A',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      });
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    // Vite 8's built-in /@vite/client still opens a WebSocket on port 24678 even
    // when hmr: false and ws: false in middlewareMode. Serve a WebSocket-free
    // client module preserving CSS updates, React Refresh helpers, and no-op HMR.
    const disabledHmrViteClient = `
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
const noop = () => {};
const dataMap = new Map();
export function createHotContext(ownerPath) {
  if (!dataMap.has(ownerPath)) dataMap.set(ownerPath, {});
  return {
    get data() { return dataMap.get(ownerPath); },
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    decline: noop,
    invalidate: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}
const BaseElement = typeof HTMLElement !== 'undefined' ? HTMLElement : class {};
export class ErrorOverlay extends BaseElement {}
if (typeof customElements !== 'undefined' && !customElements.get('vite-error-overlay')) {
  customElements.define('vite-error-overlay', ErrorOverlay);
}
`;
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript; charset=utf-8').send(disabledHmrViteClient);
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*path}', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output missing. Run npm run build first.');
      }
    });
  }

  httpServer.listen(env.port, '0.0.0.0', () => {
    console.log(`NEXORA AI server running on http://0.0.0.0:${env.port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start NEXORA AI server:', err instanceof Error ? err.name : 'unknown_error');
  process.exit(1);
});
