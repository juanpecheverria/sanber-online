import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { WebSocket } from 'ws';
import { parseServerMessage } from '../../protocol/src/index.ts';
import { startApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { clientIp, groupIp, IpGuard, RateLimiter } from '../src/limits.ts';
import { SETTINGS } from '../src/settings.ts';
import { attachWebSocket } from '../src/ws.ts';

test('limit: counts any stretch of time, and refusals do not count', () => {
  const limiter = new RateLimiter({ max: 2, perMs: 1000 });
  assert.deepEqual([0, 900, 950, 999, 1000, 1001, 1900].map((at) => limiter.allow(at)), [true, true, false, false, true, false, true]);
  assert.equal(limiter.idle(2899), false);
  assert.equal(limiter.idle(2900), true);
});

test('ip: limits open connections and how often they open, and forgets who left', () => {
  const guard = new IpGuard({ maxOpen: 2, connects: { max: 3, perMs: 1000 } });
  assert.deepEqual([guard.enter('a', 0), guard.enter('a', 0), guard.enter('a', 0), guard.enter('b', 0)], [true, true, false, true]);
  guard.leave('a');
  assert.equal(guard.enter('a', 1), true);
  guard.leave('a');
  assert.equal(guard.enter('a', 2), false, 'too often');
  guard.leave('a');
  guard.sweep(500);
  assert.equal(guard.size, 2);
  guard.sweep(5000);
  assert.equal(guard.size, 1);
});

test('ip: the header only counts behind our proxy, and an IPv6 home is one address', () => {
  const req = (header?: string) => ({ headers: { 'cf-connecting-ip': header }, socket: { remoteAddress: '::ffff:127.0.0.1' } }) as unknown as IncomingMessage;
  assert.equal(clientIp(req('200.1.2.3'), false), '127.0.0.1');
  assert.equal(clientIp(req('200.1.2.3'), true), '200.1.2.3');
  assert.equal(clientIp(req('cualquiera'), true), '127.0.0.1');
  assert.equal(clientIp(req(), true), '127.0.0.1');
  assert.equal(groupIp('2800:0810:1:2:aaaa::1'), groupIp('2800:810:1:2::9'));
  assert.notEqual(groupIp('2800:810:1:2::1'), groupIp('2800:810:1:3::1'));
  assert.equal(groupIp('::1'), '0:0:0:0');
});

async function start(t: TestContext) {
  const logDir = mkdtempSync(path.join(os.tmpdir(), 'bar-log-'));
  const app = await startApp({ ...loadConfig({}), port: 0, dbFile: ':memory:', logDir });
  let open = true;
  const stop = async () => { if (open) await app.close(); open = false; };
  t.after(async () => { await stop(); rmSync(logDir, { recursive: true, force: true }); });
  return { port: app.port, stop, readLog: () => readdirSync(logDir).map((f) => readFileSync(path.join(logDir, f), 'utf8')).join('') };
}

/** A client that keeps everything it receives, and checks it against the protocol. */
async function join(port: number, greeting: object = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: `http://127.0.0.1:${port}` });
  const got: any[] = [];
  let seq = 0;
  const closed = once(ws, 'close').then(([code]) => code as number);
  ws.on('message', (m) => { assert.equal(parseServerMessage(m.toString()).ok, true, m.toString()); got.push(JSON.parse(m.toString())); });
  await once(ws, 'open');
  const send = (type: string, d: object = {}) => ws.send(JSON.stringify({ v: 1, t: type, seq: ++seq, d }));
  /** Sends and waits for the answer. */
  const ask = async (type: string, d: object = {}) => {
    const next = once(ws, 'message');
    send(type, d);
    await next;
    return got.at(-1);
  };
  const welcome = (await ask('HELLO', { client: 'test', ...greeting })).d;
  return { ws, got, send, ask, closed, welcome };
}

test('session: the same token brings back the same user, with the new name', async (t) => {
  const { port } = await start(t);
  const first = await join(port, { name: 'La Tana' });
  assert.equal(first.welcome.user.name, 'La Tana');
  assert.deepEqual((await first.ask('SET_NAME', { name: ' El  Colo ' })).d, { name: 'El Colo' });
  const bad = await first.ask('SET_NAME', { name: '<script>' });
  assert.deepEqual([bad.d.code, bad.d.fatal], ['NAME_INVALID', false]);
  const again = await join(port, { token: first.welcome.token });
  assert.deepEqual(again.welcome.user, { id: first.welcome.user.id, name: 'El Colo' });
  assert.equal('token' in again.welcome, false);
  const stranger = await join(port, { token: 'A'.repeat(43) });
  assert.notEqual(stranger.welcome.user.id, first.welcome.user.id);
});

test('spam: two excesses are ignored with a warning and the third one closes', async (t) => {
  const { port } = await start(t);
  const { got, send, closed } = await join(port);
  const { max } = SETTINGS.limits.messages.SET_NAME;
  for (let i = 0; i < max + 5; i++) send('SET_NAME', { name: `Nombre ${i}` });
  assert.equal(await closed, 1008);
  assert.equal(got.filter((m) => m.t === 'NAME_SET').length, max);
  assert.deepEqual(got.filter((m) => m.t === 'ERROR').map((m) => [m.d.code, m.d.fatal]), [['RATE_LIMITED', false], ['RATE_LIMITED', false], ['RATE_LIMITED', true]]);
});

test('ip: too many connections from one place are refused, and closing one makes room', async (t) => {
  const { port } = await start(t);
  const all = await Promise.all(Array.from({ length: SETTINGS.limits.ip.maxOpen }, () => join(port)));
  const extra = new WebSocket(`ws://127.0.0.1:${port}`, { origin: `http://127.0.0.1:${port}` });
  const [, res] = await once(extra, 'unexpected-response');
  assert.equal(res.statusCode, 429);
  res.destroy();
  all[0]!.ws.close();
  await all[0]!.closed;
  await join(port);
});

test('log: tells the story of a connection without token, name or address', async (t) => {
  const { port, stop, readLog } = await start(t);
  const { ask, send, closed, welcome } = await join(port, { name: 'Secretísimo' });
  send('CLIENT_ERROR', { code: 'WEBGL', message: 'x'.repeat(900) });
  await ask('HEARTBEAT', { client_time: 1 });
  send('HELLO', { client: 'test', token: welcome.token });
  await closed;
  await stop();
  const raw = readLog();
  const lines = raw.trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => l.event), ['server_start', 'connect', 'hello', 'client_error', 'rejected', 'close', 'server_stop']);
  assert.equal(new Set(lines.slice(1, 6).map((l) => l.conn_id)).size, 1);
  assert.equal(lines[2].user_id, welcome.user.id);
  assert.equal(lines[3].reason.length, 500);
  for (const secret of [welcome.token, 'Secretísimo', '127.0.0.1']) assert.ok(!raw.includes(secret), 'leaks private data');
});

test('a failure in the server closes that connection with a reason, and the rest go on', async (t) => {
  t.mock.method(console, 'error', () => {});
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const events: string[] = [];
  const sockets = attachWebSocket(server, {
    config: loadConfig({}), isAllowedOrigin: () => true, log: (event) => { events.push(event); },
    sessions: {
      open: (token) => { if (token) throw new Error('disk full'); return { user: { id: 'u', name: 'Ana' }, token: 'x' }; },
      rename: () => null,
    },
  });
  const healthy = await join(port);
  const broken = await join(port, { token: 'boom' });
  assert.deepEqual([broken.got[0].d.code, broken.got[0].d.fatal], ['INTERNAL', true]);
  assert.equal(await broken.closed, 1011);
  assert.ok(events.includes('internal_error'));
  assert.equal((await healthy.ask('HEARTBEAT', { client_time: 7 })).d.client_time, 7);
  await sockets.close();
  server.close();
});
