import type { Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { MAX_MESSAGE_BYTES, PROTOCOL_VERSION, parseClientMessage, type ErrorCode, type ServerMessage } from '../../protocol/src/index.ts';
import type { Config } from './config.ts';

/** A client that sends without reading makes its queue grow: past this, it is cut off. */
const MAX_QUEUED_BYTES = 64 * 1024;

const MESSAGES: Record<ErrorCode, string> = {
  BAD_MESSAGE: 'Mensaje inválido',
  UNSUPPORTED_VERSION: 'Hay una versión nueva, recargá',
  UNAUTHORIZED: 'Falta el saludo inicial',
  SERVER_RESTARTING: 'El servidor se está reiniciando',
};

export function attachWebSocket(server: Server, config: Config, isAllowedOrigin: (origin: string | undefined) => boolean) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES, perMessageDeflate: false });
  const alive = new WeakSet<WebSocket>();
  const senders = new Map<WebSocket, (code: ErrorCode) => void>();

  server.on('upgrade', (req, socket, head) => {
    // Without a listener, a client that resets the connection would crash the process.
    socket.on('error', () => socket.destroy());
    if (!isAllowedOrigin(req.headers.origin)) {
      // Destroyed once sent: a client that keeps its side open must not hold the socket.
      socket.once('finish', () => socket.destroy());
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (ws) => {
    let seq = 0;
    let lastSeq = -1;
    let greeted = false;
    const overloaded = () => {
      if (ws.bufferedAmount <= MAX_QUEUED_BYTES) return false;
      ws.terminate();
      return true;
    };
    const send = (t: ServerMessage['t'], d: ServerMessage['d']) => ws.send(JSON.stringify({ v: PROTOCOL_VERSION, t, seq: ++seq, d }));
    const fail = (code: ErrorCode) => {
      send('ERROR', { code, message: MESSAGES[code], fatal: true });
      ws.close(code === 'SERVER_RESTARTING' ? 1012 : 1008, code);
    };
    const helloTimer = setTimeout(() => fail('UNAUTHORIZED'), config.helloTimeoutMs);
    alive.add(ws);
    senders.set(ws, fail);

    ws.on('ping', overloaded);
    ws.on('pong', () => alive.add(ws));
    ws.on('error', () => ws.terminate());
    ws.on('close', () => { clearTimeout(helloTimer); senders.delete(ws); });
    ws.on('message', (data, isBinary) => {
      if (ws.readyState !== ws.OPEN || overloaded()) return;
      const result = isBinary ? { ok: false, code: 'BAD_MESSAGE' } as const : parseClientMessage(data.toString());
      if (!result.ok) return fail(result.code);
      const { msg } = result;
      if (msg.seq <= lastSeq) return;
      lastSeq = msg.seq;
      if (msg.t === 'HELLO') {
        if (greeted) return fail('BAD_MESSAGE');
        greeted = true;
        clearTimeout(helloTimer);
        return send('WELCOME', { server_time: Date.now(), env: config.env, version: config.version });
      }
      if (!greeted) return fail('UNAUTHORIZED');
      send('HEARTBEAT', { client_time: msg.d.client_time, server_time: Date.now() });
    });
  });

  const pings = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.delete(ws)) ws.terminate();
      else ws.ping();
    }
  }, config.pingIntervalMs);

  return {
    count: () => wss.clients.size,
    close: () => {
      clearInterval(pings);
      for (const notify of senders.values()) notify('SERVER_RESTARTING');
      const force = setTimeout(() => { for (const ws of wss.clients) ws.terminate(); }, 1000);
      return new Promise<void>((resolve) => wss.close(() => { clearTimeout(force); resolve(); }));
    },
  };
}
