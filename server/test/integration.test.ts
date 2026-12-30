import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { startApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { friends, join, play } from './client.ts';

async function start(t: TestContext) {
  const logDir = mkdtempSync(path.join(os.tmpdir(), 'bar-play-'));
  const app = await startApp({ ...loadConfig({}), port: 0, dbFile: ':memory:', logDir });
  let open = true;
  const stop = async () => { if (open) { open = false; await app.close(); } };
  t.after(async () => { await stop(); rmSync(logDir, { recursive: true, force: true }); });
  return { port: app.port, logDir, stop };
}

test('real server: link, match, cut, return, end and rematch; the logs tell both sides', { timeout: 30_000 }, async (t) => {
  const { port, logDir, stop } = await start(t);
  const { a, b, code, id } = await friends(port);
  await a.next('STATE_UPDATE', (d) => d.phase === 'ACTIVE');
  b.ws.terminate();
  assert.ok((await a.next('PLAYER_STATUS', (d) => d.status === 'offline')).grace_until > Date.now());
  const back = await join(port, { token: b.welcome.token });
  assert.equal((await back.next('MATCH_FOUND')).match_id, id);
  back.send('CLIENT_LOG', { events: [{ ago: 500, event: 'closed', code: 1006 }] });
  // The page reloads with the link still in the address.
  assert.equal((await back.ask('JOIN_ROOM', { code }, 'MATCH_FOUND')).match_id, id);
  const [one, two] = await Promise.all([play(a, id, 0), play(back, id, 1)]);
  assert.equal(one.winner, two.winner);
  assert.equal(one.reason, 'score');
  a.send('REMATCH', { match_id: id, accept: true });
  back.send('REMATCH', { match_id: id, accept: true });
  const again = await a.next('MATCH_FOUND', (d) => d.match_id !== id);
  assert.equal((await back.next('MATCH_FOUND', (d) => d.match_id !== id)).match_id, again.match_id);
  assert.equal(back.got.some((m) => m.t === 'ERROR'), false);

  await stop();
  assert.equal((await a.next('GAME_OVER')).reason, 'restart');
  assert.equal((await a.next('ERROR')).code, 'SERVER_RESTARTING');

  const show = (...args: string[]) => spawnSync(process.execPath, ['tools/logs.mjs', ...args], { encoding: 'utf8', env: { ...process.env, LOG_DIR: logDir } });
  const { stdout, status } = show(id.slice(0, 8));
  assert.equal(status, 0);
  for (const expected of [/J1 {2}connect /, /J2 {2}connect /, /J2 {2}presence +status=offline/, /J2 {2}close +conn_id=\w+ code=1006/, /J2 {2}client_net +conn_id=\w+ status=closed code=1006/, /-- {2}phase +status=FINISHED reason=score/]) assert.match(stdout, expected);
  assert.match(show().stdout, new RegExp(id.slice(0, 8)));
  assert.equal(show('nope').status, 1);
});

test('real server: opening the game twice warns the first tab and moves the match to the second', async (t) => {
  const { port } = await start(t);
  const { a, b, id } = await friends(port);
  const second = await join(port, { token: b.welcome.token });
  assert.equal((await b.next('ERROR')).code, 'REPLACED');
  assert.equal(await b.closed, 1008);
  assert.equal((await second.next('MATCH_FOUND')).match_id, id);
  assert.equal(a.got.some((m) => m.t === 'PLAYER_STATUS'), false);
});

test('cheater: cannot play for the rival, force a result, touch other matches or skip limits', async (t) => {
  const { port } = await start(t);
  const { a, b, id } = await friends(port);
  const cheat = await join(port);
  const action = { type: 'pick', side: 'heads' };
  const tries: [string, object][] = [
    ['PLAYER_ACTION', { match_id: id, action }], ['LEAVE_MATCH', { match_id: id }], ['REMATCH', { match_id: id, accept: true }],
    ['PLAYER_ACTION', { match_id: '__proto__', action }],
  ];
  for (const [type, data] of tries) assert.equal((await cheat.ask(type, data, 'ERROR')).code, 'INVALID_ACTION');
  const { state } = await a.next('STATE_UPDATE', (d) => d.phase === 'ACTIVE');
  const waiting = state.turn === 0 ? b : a;
  assert.equal((await waiting.ask('PLAYER_ACTION', { match_id: id, action }, 'ERROR')).code, 'NOT_YOUR_TURN');
  for (const bad of [{ type: 'win' }, { ...action, hit: true }, { type: 'pick', side: 'edge' }]) {
    assert.equal((await waiting.ask('PLAYER_ACTION', { match_id: id, action: bad }, 'ERROR')).code, 'INVALID_ACTION');
  }
  assert.deepEqual(state.score, [0, 0]);
  cheat.ws.send(JSON.stringify({ v: 1, t: 'GAME_OVER', seq: 99, d: { match_id: id, winner: 0, reason: 'score' } }));
  assert.equal(await cheat.closed, 1008);
  const spammer = await join(port);
  for (let i = 0; i < 20; i++) spammer.send('JOIN_ROOM', { code: `AAA${i}` });
  assert.equal(await spammer.closed, 1008);
  assert.equal(a.got.some((m) => m.t === 'GAME_OVER'), false);
});
