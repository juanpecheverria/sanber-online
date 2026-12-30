import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect as tcp } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { startApp } from '../src/app.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { SETTINGS } from '../src/settings.ts';

let dir: string;
let app: Awaited<ReturnType<typeof startApp>>;
const config = (over: Partial<Config> = {}): Config => ({ ...loadConfig({}), port: 0, webDir: dir, dbFile: ':memory:', logDir: null, ...over });
const url = (p = '') => `http://127.0.0.1:${app.port}${p}`;
const connect = (origin?: string, port = app.port) => new WebSocket(`ws://127.0.0.1:${port}`, origin ? { origin } : {});
const hello = '{"v":1,"t":"HELLO","seq":1,"d":{"client":"test"}}';

before(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'bar-web-'));
  mkdirSync(path.join(dir, 'v/abc'), { recursive: true });
  writeFileSync(path.join(dir, 'index.html'), 'inicio');
  writeFileSync(path.join(dir, 'v/abc/index.js'), 'crudo');
  writeFileSync(path.join(dir, 'v/abc/index.js.br'), 'brotli');
  writeFileSync(path.join(dir, 'v/abc/index.js.gz'), 'gzip');
  app = await startApp(config());
});
after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });

/** Sends messages and returns what comes back until the socket closes. */
async function talk(messages: (string | Buffer)[], port = app.port) {
  const ws = connect(`http://127.0.0.1:${port}`, port);
  const got: any[] = [];
  ws.on('message', (m) => got.push(JSON.parse(m.toString())));
  ws.on('error', () => {});
  await once(ws, 'open');
  for (const m of messages) ws.send(m);
  const [code] = await once(ws, 'close');
  return { got, code };
}

test('healthz', async () => {
  const body = await (await fetch(url('/healthz'))).json() as { ok: boolean };
  assert.equal(body.ok, true);
});
test('el HTML no queda en caché y los archivos con hash sí', async () => {
  const html = await fetch(url('/?sala=ABCDE'));
  assert.equal(await html.text(), 'inicio');
  assert.equal(html.headers.get('cache-control'), 'no-cache');
  assert.match((await fetch(url('/v/abc/index.js'))).headers.get('cache-control')!, /immutable/);
});
test('elige la compresión según el navegador', async () => {
  const encoding = async (accept: string) => (await fetch(url('/v/abc/index.js'), { method: 'HEAD', headers: { 'accept-encoding': accept } })).headers.get('content-encoding');
  assert.equal(await encoding('gzip, br'), 'br');
  assert.equal(await encoding('gzip'), 'gzip');
  assert.equal(await encoding('identity'), null);
});
test('no sirve archivos de afuera ni acepta escrituras', async () => {
  for (const p of ['/../package.json', '/%2e%2e/package.json', '/v/abc/index.js.br', '/.env']) assert.equal((await fetch(url(p))).status, 404, p);
  assert.equal((await fetch(url('/'), { method: 'POST' })).status, 405);
});
test('HELLO recibe WELCOME y HEARTBEAT recibe respuesta', async () => {
  const ws = connect(url());
  await once(ws, 'open');
  ws.send(hello);
  const welcome = JSON.parse((await once(ws, 'message'))[0]);
  assert.equal(welcome.t, 'WELCOME');
  assert.equal(welcome.d.env, 'development');
  ws.send('{"v":1,"t":"HEARTBEAT","seq":2,"d":{"client_time":42}}');
  let beat;
  do beat = JSON.parse((await once(ws, 'message'))[0]); while (beat.t !== 'HEARTBEAT');
  assert.equal(beat.d.client_time, 42);
  ws.close();
  await once(ws, 'close');
});
for (const origin of ['https://malo.example', undefined, 'null']) {
  test(`rechaza el origen ${origin}`, async () => {
    const [, res] = await once(connect(origin), 'unexpected-response');
    assert.equal(res.statusCode, 403);
    res.destroy();
  });
}
const upgrade = (origin: string, port = app.port) => `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nOrigin: ${origin}\r\n\r\n`;
test('un corte brusco después del rechazo no tira el servidor', async () => {
  // The test runner swallows these, but in production each one would end the process.
  const crashes: Error[] = [];
  const record = (e: Error) => { crashes.push(e); };
  process.on('uncaughtException', record);
  await Promise.all(Array.from({ length: 20 }, async () => {
    const socket = tcp({ port: app.port, host: '127.0.0.1', allowHalfOpen: true });
    socket.on('error', () => {});
    socket.once('data', () => socket.resetAndDestroy());
    socket.write(upgrade('https://malo.example'));
    await once(socket, 'close');
  }));
  await new Promise((r) => setTimeout(r, 100));
  process.off('uncaughtException', record);
  assert.deepEqual(crashes, []);
  assert.equal((await fetch(url('/healthz'))).status, 200);
});
test('un rechazado que no cierra su lado no traba el apagado', { timeout: 5000 }, async () => {
  const other = await startApp(config());
  const socket = tcp({ port: other.port, host: '127.0.0.1', allowHalfOpen: true });
  socket.on('error', () => {});
  socket.write(upgrade('https://malo.example', other.port));
  await once(socket, 'data');
  try { assert.equal(await Promise.race([other.close().then(() => 'cerró'), new Promise((r) => setTimeout(r, 2500, 'trabado'))]), 'cerró'); }
  finally { socket.destroy(); }
});
/** Raw client that writes masked frames and never reads the answers. */
async function flood(opcode: number, payload: (n: number) => string, port = app.port) {
  let sent = 1;
  const frame = (op: number, data: Buffer) => Buffer.concat([Buffer.from([0x80 | op, 0x80 | data.length, 0, 0, 0, 0]), data]);
  const socket = tcp(port, '127.0.0.1');
  let closed = false;
  socket.on('error', () => {});
  socket.on('close', () => { closed = true; });
  socket.write(upgrade(`http://127.0.0.1:${port}`, port));
  await once(socket, 'data');
  socket.pause();
  socket.write(frame(1, Buffer.from(hello)));
  const end = Date.now() + 4000;
  while (!closed && Date.now() < end) {
    if (socket.writableLength < 4e6) socket.write(Buffer.concat(Array.from({ length: 2000 }, () => frame(opcode, Buffer.from(payload(++sent))))));
    await new Promise((r) => setTimeout(r, 2));
    if (((await (await fetch(`http://127.0.0.1:${port}/healthz`)).json()) as any).connections === 0) closed = true;
  }
  socket.destroy();
  return closed;
}
for (const [name, opcode, payload] of [['HEARTBEAT', 1, (n: number) => `{"v":1,"t":"HEARTBEAT","seq":${n},"d":{"client_time":1}}`], ['ping', 9, () => 'x'.repeat(120)]] as const) {
  test(`quien manda ${name} sin leer las respuestas queda desconectado`, async () => assert.equal(await flood(opcode, payload), true));
}
test('sin límite de frecuencia, igual corta a quien acumula respuestas sin leer', async (t) => {
  const limit = SETTINGS.limits.messages.HEARTBEAT;
  const original = { ...limit };
  const logDir = mkdtempSync(path.join(os.tmpdir(), 'bar-flood-'));
  const open = await startApp(config({ logDir }));
  t.after(() => { Object.assign(limit, original); rmSync(logDir, { recursive: true, force: true }); });
  Object.assign(limit, { max: 1, perMs: 0 });
  try { assert.equal(await flood(1, (n) => `{"v":1,"t":"HEARTBEAT","seq":${n},"d":{"client_time":1}}`, open.port), true); } finally { await open.close(); }
  assert.match(readFileSync(path.join(logDir, readdirSync(logDir)[0]!), 'utf8'), /"reason":"not_reading"/);
});
test('un seq repetido o menor se descarta', async () => {
  const ws = connect(url());
  await once(ws, 'open');
  const times: number[] = [];
  ws.on('message', (m) => { const x = JSON.parse(m.toString()); if (x.t === 'HEARTBEAT') times.push(x.d.client_time); });
  ws.send(hello);
  for (const [seq, time] of [[9, 1], [3, 2], [9, 3], [10, 4]]) ws.send(JSON.stringify({ v: 1, t: 'HEARTBEAT', seq, d: { client_time: time } }));
  while (!times.includes(4)) await once(ws, 'message');
  assert.deepEqual(times, [1, 4]);
  ws.close();
  await once(ws, 'close');
});
test('errores del cliente cierran la conexión con su motivo', async () => {
  const cases: [string, (string | Buffer)[], string][] = [
    ['basura', ['hola'], 'BAD_MESSAGE'],
    ['binario', [Buffer.from(hello)], 'BAD_MESSAGE'],
    ['sin saludo', ['{"v":1,"t":"HEARTBEAT","seq":1,"d":{"client_time":1}}'], 'UNAUTHORIZED'],
    ['saludo doble', [hello, hello.replace('"seq":1', '"seq":2')], 'BAD_MESSAGE'],
    ['versión vieja', [hello.replace('"v":1', '"v":0')], 'UNSUPPORTED_VERSION'],
  ];
  await Promise.all(cases.map(async ([name, messages, expected]) => {
    const { got, code } = await talk(messages);
    assert.equal(got.at(-1).d.code, expected, name);
    assert.equal(code, 1008, name);
  }));
});
test('mensaje gigante: corta', async () => assert.equal((await talk(['x'.repeat(5000)])).code, 1009));
test('sin HELLO a tiempo: corta', async () => {
  const fast = await startApp(config({ helloTimeoutMs: 50 }));
  const { got } = await talk([], fast.port);
  assert.equal(got.at(-1).d.code, 'UNAUTHORIZED');
  await fast.close();
});
test('cliente que no responde el ping: corta', async () => {
  const fast = await startApp(config({ pingIntervalMs: 50 }));
  const ws = new WebSocket(`ws://127.0.0.1:${fast.port}`, { origin: `http://127.0.0.1:${fast.port}`, autoPong: false });
  await once(ws, 'open');
  assert.equal((await once(ws, 'close'))[0], 1006);
  await fast.close();
});
test('al apagarse avisa a los clientes', async () => {
  const other = await startApp(config());
  const talking = talk([hello], other.port);
  while (((await (await fetch(`http://127.0.0.1:${other.port}/healthz`)).json()) as any).connections === 0) await new Promise((r) => setTimeout(r, 5));
  await other.close();
  assert.equal((await talking).got.at(-1).d.code, 'SERVER_RESTARTING');
});
test('producción no arranca si falta una variable, y dice cuál', () => {
  assert.throws(() => loadConfig({ APP_ENV: 'production', HOST: '0.0.0.0', PORT: '80' }), /ALLOWED_ORIGINS, WEB_DIR, DB_FILE, LOG_DIR, TRUST_PROXY/);
  assert.throws(() => loadConfig({ ALLOWED_ORIGINS: 'https://a.com/x' }), /inválida/);
  assert.throws(() => loadConfig({ TRUST_PROXY: 'true' }), /TRUST_PROXY/);
});
test('en producción localhost no es un origen permitido', async () => {
  const prod = await startApp(config({ env: 'production', allowedOrigins: ['https://bar.example'] }));
  const [, res] = await once(connect(`http://localhost:${prod.port}`, prod.port), 'unexpected-response');
  assert.equal(res.statusCode, 403);
  res.destroy();
  await prod.close();
});
