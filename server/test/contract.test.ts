import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SETTINGS } from '../src/settings.ts';
import { CLIENT, SERVER, parseClientMessage, parseServerMessage } from '../../protocol/src/index.ts';

const dir = new URL('../../protocol/examples/', import.meta.url);
const files = readdirSync(dir);
test('hay un ejemplo por mensaje', () => {
  const expected = [...Object.keys(CLIENT).map((t) => `client.${t.toLowerCase()}.json`), ...Object.keys(SERVER).map((t) => `server.${t.toLowerCase()}.json`)];
  assert.deepEqual([...files].sort(), expected.sort());
});
for (const file of files) {
  test(`ejemplo válido: ${file}`, () => {
    const parse = file.startsWith('client.') ? parseClientMessage : parseServerMessage;
    assert.equal(parse(readFileSync(new URL(file, dir), 'utf8')).ok, true);
  });
}

test('el cliente y el servidor tienen la misma versión', () => {
  const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
  assert.equal(read('client_godot/project.godot').match(/^config\/version="(.+)"$/m)?.[1], JSON.parse(read('package.json')).version);
});

test('las mesas y los palos de Pool miden lo mismo en el cliente y en el servidor', () => {
  const source = readFileSync(new URL('../../client_godot/scripts/pool_table.gd', import.meta.url), 'utf8');
  const drawn = Object.fromEntries([...source.matchAll(/^const ([A-Z_]+) := ([\d.]+)$/gm)].map(([, name, value]) => [name, Number(value)]));
  const { length, width, radius, corner, side } = SETTINGS.pool.physics;
  const { SLACK, PATCH_POINTS, SLIVER, ...sizes } = drawn;
  assert.deepEqual(sizes, { LENGTH: length, WIDTH: width, RADIUS: radius, CORNER_RADIUS: corner.radius, SIDE_RADIUS: side.radius, SIDE_DEPTH: side.depth, SIDE_CLEAR: side.clear });
  const listed = (name: string) => JSON.parse(source.match(new RegExp(`^const ${name} := ({.*?^})`, 'ms'))![1]!.replace(/,(\s*})/g, '$1'));
  const entries = (value: object) => Object.entries(value);
  // In order too: it is how they are shown, and how the easier one is chosen.
  assert.deepEqual(entries(listed('TABLES')), entries(SETTINGS.pool.tables).map(([id, { pockets, wins }]) => [id, { pockets, wins }]));
  assert.deepEqual(entries(listed('CUES')), entries(SETTINGS.pool.cues).map(([id, { maxTip, wins }]) => [id, { tip: maxTip, wins }]));
});

const hello = (over: object) => JSON.stringify({ v: 1, t: 'HELLO', seq: 1, d: { client: '0.1.0' }, ...over });
const bad: [string, string][] = [
  ['no es JSON', '{roto'], ['null', 'null'], ['lista', '[]'], ['texto', '"hola"'],
  ['tipo desconocido', hello({ t: 'GANE' })], ['tipo heredado', hello({ t: 'constructor' })],
  ['campo extra en el sobre', hello({ admin: true })], ['campo extra en los datos', hello({ d: { client: 'x', elo: 9999 } })],
  ['dato faltante', hello({ d: {} })], ['texto largo', hello({ d: { client: 'x'.repeat(33) } })],
  ['dato opcional de otro tipo', hello({ d: { client: 'x', token: 5 } })], ['dato opcional nulo', hello({ d: { client: 'x', token: null } })],
  ['juego desconocido', hello({ t: 'JOIN_QUEUE', d: { game: 'truco' } })], ['acción que no es un objeto', hello({ t: 'PLAYER_ACTION', d: { match_id: 'a', action: [] } })],
  ['seq negativo', hello({ seq: -1 })], ['seq decimal', hello({ seq: 1.5 })],
  ['Infinity por desborde', '{"v":1,"t":"HEARTBEAT","seq":1,"d":{"client_time":1e999}}'],
  ['NaN', '{"v":1,"t":"HEARTBEAT","seq":1,"d":{"client_time":NaN}}'],
];
for (const [name, raw] of bad) test(`rechaza: ${name}`, () => assert.deepEqual(parseClientMessage(raw), { ok: false, code: 'BAD_MESSAGE' }));
test('los datos opcionales pueden faltar', () => assert.equal(parseClientMessage(hello({})).ok, true));
test('otra versión se distingue de un mensaje roto', () => assert.deepEqual(parseClientMessage(hello({ v: 2 })), { ok: false, code: 'UNSUPPORTED_VERSION' }));
