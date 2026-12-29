import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect as tcp } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { startApp } from '../src/app.ts';
import { loadConfig, type Config } from '../src/config.ts';

let dir: string;
let app: Awaited<ReturnType<typeof startApp>>;
const config = (over: Partial<Config> = {}): Config => ({ ...loadConfig({}), port: 0, webDir: dir, ...over });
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
  const beat = JSON.parse((await once(ws, 'message'))[0]);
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
test('cortes bruscos durante el rechazo no tiran el servidor', async () => {
  const request = `GET / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nOrigin: https://malo.example\r\n\r\n`;
  await Promise.all(Array.from({ length: 50 }, async () => {
    const socket = tcp(app.port, '127.0.0.1');
    socket.on('error', () => {});
    await once(socket, 'connect');
    socket.write(request.repeat(3), () => socket.resetAndDestroy());
    await once(socket, 'close');
  }));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal((await fetch(url('/healthz'))).status, 200);
});
test('errores del cliente cierran la conexión con su motivo', async () => {
  const cases: [string, (string | Buffer)[], string][] = [
    ['basura', ['hola'], 'BAD_MESSAGE'],
    ['binario', [Buffer.from(hello)], 'BAD_MESSAGE'],
    ['sin saludo', ['{"v":1,"t":"HEARTBEAT","seq":1,"d":{"client_time":1}}'], 'UNAUTHORIZED'],
    ['saludo doble', [hello, hello], 'BAD_MESSAGE'],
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
  assert.throws(() => loadConfig({ APP_ENV: 'production', HOST: '0.0.0.0', PORT: '80' }), /ALLOWED_ORIGINS, WEB_DIR/);
  assert.throws(() => loadConfig({ ALLOWED_ORIGINS: 'https://a.com/x' }), /inválida/);
});
test('en producción localhost no es un origen permitido', async () => {
  const prod = await startApp(config({ env: 'production', allowedOrigins: ['https://bar.example'] }));
  const [, res] = await once(connect(`http://localhost:${prod.port}`, prod.port), 'unexpected-response');
  assert.equal(res.statusCode, 403);
  res.destroy();
  await prod.close();
});
