import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  MAX_MESSAGE_BYTES, PROTOCOL_VERSION, parseClientMessage,
  type ClientMessage, type ErrorCode,
} from '../../protocol/src/index.ts';
import type { Config } from './config.ts';
import { clientIp, IpGuard, RateLimiter } from './limits.ts';
import type { Client, Lobby, Send } from './lobby.ts';
import type { Log } from './log.ts';
import type { Count } from './metrics.ts';
import type { Sessions, User } from './sessions.ts';
import { SETTINGS } from './settings.ts';

/** A client that sends without reading makes its queue grow: past this, it is cut off. */
const MAX_QUEUED_BYTES = 64 * 1024;
/** How long a client has to answer the close before being cut off. */
const CLOSE_WAIT_MS = 1000;
const MAX_CLIENT_ERROR = 500;
const MAX_AGO_MS = 86_400_000;

const MESSAGES: Record<ErrorCode, string> = {
  BAD_MESSAGE: 'Mensaje inválido',
  UNSUPPORTED_VERSION: 'Hay una versión nueva, recargá',
  UNAUTHORIZED: 'Falta el saludo inicial',
  RATE_LIMITED: 'Demasiado rápido, esperá un poco',
  INVALID_ACTION: 'Eso no se puede hacer ahora',
  NOT_YOUR_TURN: 'No es tu turno',
  ROOM_NOT_FOUND: 'Esa sala no existe o ya se cerró',
  ROOM_FULL: 'La sala está llena',
  NAME_INVALID: 'Ese nombre no se puede usar: de 3 a 16 letras o números',
  REPLACED: 'Abriste el juego en otro lado. Recargá para seguir acá',
  SERVER_RESTARTING: 'El servidor se está reiniciando',
  INTERNAL: 'Algo falló en el servidor',
};

interface Services {
  config: Config;
  sessions: Sessions;
  lobby: Lobby;
  log: Log;
  count: Count;
  isAllowedOrigin: (origin: string | undefined) => boolean;
}

export function attachWebSocket(server: Server, { config, sessions, lobby, log, count, isAllowedOrigin }: Services) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES, perMessageDeflate: false });
  const alive = new WeakSet<WebSocket>();
  let pingedAt = 0;
  const senders = new Map<WebSocket, (code: ErrorCode) => void>();
  const ips = new IpGuard();

  server.on('upgrade', (req, socket, head) => {
    // Without a listener, a client that resets the connection would crash the process.
    socket.on('error', () => socket.destroy());
    const refuse = (status: string) => {
      // Destroyed once sent: a client that keeps its side open must not hold the socket.
      socket.once('finish', () => socket.destroy());
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    if (!isAllowedOrigin(req.headers.origin)) return refuse('403 Forbidden');
    const ip = clientIp(req, config.trustProxy);
    if (!ips.enter(ip, Date.now())) {
      log('ip_limit');
      return refuse('429 Too Many Requests');
    }
    socket.once('close', () => ips.leave(ip));
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (ws, req) => {
    const ip = clientIp(req, config.trustProxy);
    const connId = randomUUID().slice(0, 8);
    const limiters = new Map<string, RateLimiter>();
    const excess = new RateLimiter(SETTINGS.limits.excess);
    let user: User | null = null;
    let slow = false;
    let seq = 0;
    let lastSeq = -1;
    const record: Log = (event, data) => log(event, { conn_id: connId, user_id: user?.id, ...(user ? lobby.where(user.id) : {}), ...data });
    const overloaded = () => {
      if (ws.bufferedAmount <= MAX_QUEUED_BYTES) return false;
      record('rejected', { reason: 'not_reading' });
      ws.terminate();
      return true;
    };
    const send: Send = (t, d) => {
      if (ws.readyState === ws.OPEN && !overloaded()) ws.send(JSON.stringify({ v: PROTOCOL_VERSION, t, seq: ++seq, d }));
    };
    const warn = (code: ErrorCode) => send('ERROR', { code, message: MESSAGES[code], fatal: false });
    const fail = (code: ErrorCode) => {
      send('ERROR', { code, message: MESSAGES[code], fatal: true });
      ws.close(code === 'SERVER_RESTARTING' ? 1012 : code === 'INTERNAL' ? 1011 : 1008, code);
      setTimeout(() => ws.terminate(), CLOSE_WAIT_MS).unref();
    };
    const client: Client = { send, warn, replaced: () => fail('REPLACED') };
    const reject = (code: ErrorCode, type?: string) => {
      record('rejected', { code, ...(type ? { type } : {}) });
      fail(code);
    };
    const withinLimit = (type: keyof typeof SETTINGS.limits.messages) => {
      let limiter = limiters.get(type);
      if (!limiter) limiters.set(type, limiter = new RateLimiter(SETTINGS.limits.messages[type]));
      const now = Date.now();
      if (limiter.allow(now)) return true;
      record('rate_limit', { type });
      if (excess.allow(now)) warn('RATE_LIMITED');
      else fail('RATE_LIMITED');
      return false;
    };
    const handle = (msg: ClientMessage) => {
      if (msg.t === 'HELLO') {
        if (user) return reject('BAD_MESSAGE', msg.t);
        clearTimeout(helloTimer);
        const { newVisit, ...session } = sessions.open(msg.d.token, msg.d.name);
        user = session.user;
        record('hello', { version: msg.d.client, new_user: session.token !== undefined });
        if (newVisit) count('session_start', { userId: user.id });
        send('WELCOME', { ...session, server_time: Date.now(), env: config.env, version: config.version, place: lobby.placeOf(user.id), wins: lobby.winsOf(user.id) });
        return lobby.connect(user, client);
      }
      if (!user) return reject('UNAUTHORIZED', msg.t);
      lobby.seen(user.id);
      if (!withinLimit(msg.t)) return;
      switch (msg.t) {
        case 'HEARTBEAT': return send('HEARTBEAT', { client_time: msg.d.client_time, server_time: Date.now() });
        case 'SET_NAME': {
          if (!lobby.canRename(user.id)) return warn('INVALID_ACTION');
          const name = sessions.rename(user.id, msg.d.name);
          if (name === null) return warn('NAME_INVALID');
          user.name = name;
          return send('NAME_SET', { name });
        }
        case 'CLIENT_ERROR':
          if (!ips.canReport(ip, Date.now())) return;
          count('client_error', { userId: user.id, matchId: lobby.where(user.id).match_id });
          return record('client_error', { code: msg.d.code, reason: msg.d.message.slice(0, MAX_CLIENT_ERROR) });
        case 'CLIENT_LOG': {
          const now = Date.now();
          if (!ips.canReport(ip, now)) return;
          for (const { ago, event, code } of msg.d.events) {
            record('client_net', { status: event, client_at: new Date(now - Math.min(ago, MAX_AGO_MS)).toISOString(), ...(code === undefined ? {} : { code }) });
          }
          return;
        }
        case 'JOIN_QUEUE': return lobby.joinQueue(user.id, msg.d.game, msg.d.gear);
        case 'LEAVE_QUEUE': return lobby.leaveQueue(user.id);
        case 'CREATE_ROOM': return lobby.createRoom(user.id, msg.d.game, msg.d.gear);
        case 'JOIN_ROOM': return lobby.joinRoom(user.id, msg.d.code, msg.d.gear);
        case 'LEAVE_ROOM': return lobby.leaveRoom(user.id);
        case 'PLAYER_ACTION': return lobby.act(user.id, msg.d.match_id, msg.d.action);
        case 'LEAVE_MATCH': return lobby.leaveMatch(user.id, msg.d.match_id);
        case 'REMATCH': return lobby.rematch(user.id, msg.d.match_id, msg.d.accept);
      }
    };

    const helloTimer = setTimeout(() => reject('UNAUTHORIZED'), config.helloTimeoutMs);
    alive.add(ws);
    senders.set(ws, fail);
    record('connect');

    ws.on('ping', overloaded);
    ws.on('pong', () => {
      if (alive.has(ws)) return;
      alive.add(ws);
      const rtt = Date.now() - pingedAt;
      if (user) lobby.addRtt(user.id, rtt);
      // Only when it changes, so a bad connection does not fill the log.
      if (rtt >= SETTINGS.network.highRttMs && !slow) record('high_rtt', { rtt });
      slow = rtt >= SETTINGS.network.highRttMs;
    });
    ws.on('error', () => ws.terminate());
    ws.on('close', (code) => {
      clearTimeout(helloTimer);
      senders.delete(ws);
      record('close', { code });
      if (!user) return;
      lobby.disconnect(user.id, client);
      try { sessions.left(user.id); } catch (error) { record('internal_error', { reason: (error as Error).message }); }
    });
    ws.on('message', (data, isBinary) => {
      if (ws.readyState !== ws.OPEN || overloaded()) return;
      const result = isBinary ? { ok: false, code: 'BAD_MESSAGE' } as const : parseClientMessage(data.toString());
      if (!result.ok) return reject(result.code);
      const { msg } = result;
      if (msg.seq <= lastSeq) return;
      lastSeq = msg.seq;
      // One player's failure must not end everybody's matches.
      try { handle(msg); } catch (error) {
        console.error(error);
        record('internal_error', { type: msg.t, reason: (error as Error).message });
        fail('INTERNAL');
      }
    });
  });

  const pings = setInterval(() => {
    pingedAt = Date.now();
    ips.sweep(pingedAt);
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
      const force = setTimeout(() => { for (const ws of wss.clients) ws.terminate(); }, CLOSE_WAIT_MS);
      return new Promise<void>((resolve) => wss.close(() => { clearTimeout(force); resolve(); }));
    },
  };
}
