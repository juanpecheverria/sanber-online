import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '../src/db.ts';
import { createMetrics } from '../src/metrics.ts';
import { createResults } from '../src/results.ts';
import { SETTINGS } from '../src/settings.ts';

test('metrics: reconnecting is the same visit, and coming back later is another', () => {
  let now = 1_000_000;
  const db = openDatabase(':memory:');
  const count = createMetrics(db, () => now);
  const visits = () => db.prepare("SELECT count(*) AS n FROM events WHERE type = 'session_start'").get()!.n;
  count('session_start', { userId: 'ana' });
  now += 5000;
  count('session_start', { userId: 'ana' });
  count('session_start', { userId: 'beto' });
  assert.equal(visits(), 2);
  now += SETTINGS.metrics.visitMs;
  count('session_start', { userId: 'ana' });
  assert.equal(visits(), 3);
});

test('metrics: a database that fails does not stop the game', (t) => {
  t.mock.method(console, 'error', () => {});
  const db = openDatabase(':memory:');
  const count = createMetrics(db);
  db.exec('DROP TABLE events');
  assert.doesNotThrow(() => count('queue_join', { userId: 'ana', game: 'coin' }));
});

const stats = (file: string, ...args: string[]) =>
  spawnSync(process.execPath, ['tools/stats.mjs', ...args], { encoding: 'utf8', env: { ...process.env, DB_FILE: file } });

test('npm run stats: shows the use of each table, and works without data', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'bar-stats-'));
  const file = path.join(dir, 'bar.sqlite');
  try {
    assert.equal(stats(file).status, 1);
    const db = openDatabase(file);
    assert.match(stats(file).stdout, /Partidas terminadas: ninguna/);
    const count = createMetrics(db);
    const results = createResults(db);
    count('session_start', { userId: 'ana' });
    for (const [id, daysAgo] of [['new', 1], ['old', 20]] as const) {
      const startedAt = Date.now() - daysAgo * 86_400_000;
      results.save({ id, game: 'coin', reason: 'score', winner: 0, startedAt, endedAt: startedAt + 65_000, players: [{ userId: null, rtt: null }, { userId: null, rtt: 40 }] });
    }
    count('disconnect', { userId: 'ana' });
    count('disconnect', { userId: 'ana' });
    count('reconnect_ok', { userId: 'ana' });
    db.close();
    const { stdout } = stats(file);
    assert.match(stdout, /Visitas: 1 de 1/);
    assert.match(stdout, /Cara o ceca: 2 partidas terminadas \(0 entre personas, 2 con bot\), 1:05/);
    assert.match(stdout, /Cortes en partida: 2, volvieron 1 \(50%\)/);
    assert.match(stdout, /40 ms/);
    assert.match(stats(file, '7').stdout, /Cara o ceca: 1 partidas/);
    assert.equal(stats(file, 'x').status, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
