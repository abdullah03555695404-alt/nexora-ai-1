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
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', async (clientWs: WebSocket, request: http.IncomingMessage) => {
    const started = Date.now();
    const reqUrl = new URL(request.url || '/', 'http://127.0.0.1');
    const lang = reqUrl.searchParams.get('lang') || 'en';
    const voiceParam = reqUrl.searchParams.get('voice') || 'Zephyr';
    const voiceName = ALLOWED_VOICES.has(voiceParam) ? voiceParam : 'Zephyr';

    const ticketParam = reqUrl.searchParams.get('ticket');
    const ticketAuth = consumeWsTicket(ticketParam);
    const cookieToken = parseCookies(request.headers.cookie)[SESSION_COOKIE_NAME];
    const auth =
      ticketAuth ||
      resolveAuthFromToken(
        cookieToken,
        request.socket.remoteAddress || 'local',
        'cookie'
      );

    const quota = checkAndConsumeQuota(auth);
    if (!quota.allowed) {
      clientWs.send(
        JSON.stringify({
          type: 'error',
          code: 'QUOTA_EXCEEDED',
          error: quota.reason || 'Rate limit exceeded.',
        })
      );
      clientWs.close(1008, 'Rate limit exceeded');
      return;
    }

    const ai = getGeminiLiveClient();
    if (!ai) {
      clientWs.send(
        JSON.stringify({
          type: 'error',
          code: 'NO_API_KEY',
          error: 'GEMINI_API_KEY is not configured on the server.',
        })
      );
      clientWs.close(1011, 'API key unavailable');
      return;
    }

    let session: Awaited<ReturnType<typeof ai.live.connect>> | null = null;
    let closed = false;
    let lastVideoFrameAt = 0;

    const sendSafe = (payload: Record<string, unknown>) => {
      if (!closed && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    try {
      session = await ai.live.connect({
        model: LIVE_GEMINI_MODEL,
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
          systemInstruction: `You are NEXORA AI Live Voice & Video Assistant. ${
            LANG_INSTRUCTIONS[lang] || LANG_INSTRUCTIONS.en
          }`,
        },
        callbacks: {
          onopen: () => {
            sendSafe({ type: 'ready', model: LIVE_GEMINI_MODEL, voice: voiceName });
          },
          onmessage: (message: LiveServerMessage) => {
            const content = message.serverContent;
            if (content?.inputTranscription?.text) {
              sendSafe({
                type: 'input_transcript',
                text: content.inputTranscription.text,
              });
            }
            if (content?.outputTranscription?.text) {
              sendSafe({
                type: 'output_transcript',
                text: content.outputTranscription.text,
              });
            }
            if (content?.interrupted) {
              sendSafe({ type: 'interrupted' });
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                sendSafe({
                  type: 'audio',
                  data: part.inlineData.data,
                  mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
                });
              }
            }
            if (content?.turnComplete) {
              sendSafe({ type: 'turn_complete' });
            }
          },
          onerror: (errEvent) => {
            const msg =
              errEvent && typeof errEvent === 'object' && 'message' in errEvent
                ? String((errEvent as { message?: unknown }).message)
                : 'Gemini Live connection error.';
            sendSafe({ type: 'error', code: 'LIVE_UPSTREAM_ERROR', error: msg });
          },
          onclose: () => {
            if (!closed) {
              sendSafe({ type: 'closed' });
            }
          },
        },
      });

      recordUsageLog({
        actorKey: auth.actorKey,
        userId: auth.user?.id,
        route: '/api/voice/live',
        provider: 'gemini',
        model: LIVE_GEMINI_MODEL,
        status: 200,
        latencyMs: Date.now() - started,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      recordUsageLog({
        actorKey: auth.actorKey,
        userId: auth.user?.id,
        route: '/api/voice/live',
        provider: 'gemini',
        model: LIVE_GEMINI_MODEL,
        status: formatted.status,
        latencyMs: Date.now() - started,
      });
      sendSafe({
        type: 'error',
        code: formatted.status === 429 ? 'QUOTA_EXCEEDED' : 'LIVE_CONNECT_FAILED',
        error: formatted.message,
      });
      clientWs.close(1011, formatted.message.slice(0, 100));
      return;
    }

    clientWs.on('message', (raw) => {
      if (!session || closed) return;
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          audio?: string;
          data?: string;
          video?: string;
          mimeType?: string;
          text?: string;
        };
        if (msg.type === 'audio') {
          const audioData =
            typeof msg.audio === 'string' && msg.audio.length > 0
              ? msg.audio
              : typeof msg.data === 'string' && msg.data.length > 0
                ? msg.data
                : '';
          if (audioData) {
            session.sendRealtimeInput({
              audio: { data: audioData, mimeType: 'audio/pcm;rate=16000' },
            });
          }
        } else if (msg.type === 'video') {
          const now = Date.now();
          if (now - lastVideoFrameAt < 900) return;
          const videoData =
            typeof msg.data === 'string' && msg.data.length > 0
              ? msg.data
              : typeof msg.video === 'string' && msg.video.length > 0
                ? msg.video
                : '';
          if (videoData && videoData.length <= 700_000) {
            lastVideoFrameAt = now;
            session.sendRealtimeInput({
              video: {
                data: videoData,
                mimeType: msg.mimeType === 'image/png' ? 'image/png' : 'image/jpeg',
              },
            });
          }
        } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
          const cleanText = msg.text.trim().slice(0, 2000);
          if (typeof session.sendClientContent === 'function') {
            session.sendClientContent({
              turns: [{ role: 'user', parts: [{ text: cleanText }] }],
              turnComplete: true,
            });
          } else {
            session.sendRealtimeInput({ text: cleanText });
          }
        } else if (msg.type === 'close') {
          clientWs.close(1000, 'Client requested close');
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    clientWs.on('close', () => {
      closed = true;
      try {
        session?.close();
      } catch {
        // Ignore close cleanup errors
      }
    });
  });
}
