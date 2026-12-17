import type http from 'node:http';
import { Modality, type LiveServerMessage } from '@google/genai';
import { WebSocket, WebSocketServer } from 'ws';
import {
  formatGeminiError,
  getGeminiLiveClient,
  LIVE_GEMINI_MODEL,
} from './ai/geminiClient.ts';
import {
  checkAndConsumeQuota,
  consumeWsTicket,
  isSameHostOrigin,
  parseCookies,
  recordUsageLog,
  resolveAuthFromToken,
  SESSION_COOKIE_NAME,
} from './middleware/auth.ts';

const ALLOWED_VOICES = new Set(['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr']);

const LANG_INSTRUCTIONS: Record<string, string> = {
  en: 'Speak in clear, concise, natural conversational English. Keep phone-call replies brief (1-3 sentences) so dialogue feels fast and natural.',
  ur: 'Speak in natural, clear Urdu (اردو). Keep phone-call replies concise (1-3 sentences) so dialogue feels natural.',
  ar: 'Speak in clear, natural Arabic (العربية). Keep phone-call replies concise (1-3 sentences) so dialogue feels natural.',
};

export function attachLiveVoiceWebSocket(httpServer: http.Server): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const reqUrl = new URL(request.url || '/', 'http://127.0.0.1');
      if (reqUrl.pathname !== '/api/voice/live') {
        return;
      }
      if (!isSameHostOrigin(request.headers, true)) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destr���q�^