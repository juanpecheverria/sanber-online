import assert from 'node:assert/strict';
import { test } from 'node:test';
import { updateElo } from '../src/elo.ts';

test('elo: K is 64 for the first 5 games and 32 after', () => {
  const at = (gamesPlayed: number) => ({ elo: 1200, gamesPlayed });
  assert.deepEqual(updateElo(at(0), at(0)), { winner: 1232, loser: 1168 });
  assert.deepEqual(updateElo(at(4), at(5)), { winner: 1232, loser: 1184 });
  assert.deepEqual(updateElo(at(5), at(5)), { winner: 1216, loser: 1184 });
});

test('elo: beating a stronger player is worth more', () => {
  const strong = { elo: 1600, gamesPlayed: 10 };
  const weak = { elo: 1200, gamesPlayed: 10 };
  assert.deepEqual(updateElo(strong, weak), { winner: 1603, loser: 1197 });
  assert.deepEqual(updateElo(weak, strong), { winner: 1229, loser: 1571 });
});
