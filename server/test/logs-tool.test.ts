import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

test('npm run logs: old browser events stay out, and nobody can fake a line', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'bar-tool-'));
  const at = (time: string) => `2026-12-29T${time}.000Z`;
  const match = { match_id: 'abc123', user_id: 'u1', seat: 0 };
  const lines = [
    { at: at('12:00:00'), event: 'match_start', ...match, game: 'coin' },
    { at: at('12:01:00'), event: 'client_net', ...match, status: 'closed', client_at: at('07:30:00') },
    { at: at('12:01:00'), event: 'client_net', ...match, status: 'retry', client_at: at('12:00:30') },
    { at: at('12:01:10'), event: 'client_error', ...match, reason: 'x\n03:33:33.000  J1  fake \u001b[2J\u009b2J' },
  ];
  writeFileSync(path.join(dir, '2026-12-29.log'), lines.map((l) => JSON.stringify(l)).join('\n'));
  const { stdout } = spawnSync(process.execPath, ['tools/logs.mjs', 'abc'], { encoding: 'utf8', env: { ...process.env, LOG_DIR: dir } });
  rmSync(dir, { recursive: true, force: true });
  assert.ok(!stdout.includes('status=closed'), stdout);
  assert.match(stdout, /status=retry/);
  assert.equal(stdout.split('\n').some((l) => l.startsWith('03:33:33')), false, stdout);
  assert.doesNotMatch(stdout, /[\u001b\u0080-\u009f]/);
});
