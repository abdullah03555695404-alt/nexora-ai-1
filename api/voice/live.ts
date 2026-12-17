import http from 'node:http';
import { attachLiveVoiceWebSocket } from '../../server/liveVoiceWs.ts';

// Vercel Functions support native WebSocket upgrades when the function exports
// an HTTP server. Keep this endpoint separate from the ordinary Express
// request handler so the Upgrade handshake reaches the WebSocket server.
const server = http.createServer((_req, res) => {
  res.writeHead(426, {
    'Content-Type': 'application/json; charset=utf-8',
    'Upgrade': 'websocket',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify({ error: 'WebSocket upgrade required.' }));
});

attachLiveVoiceWebSocket(server);

export default server;
