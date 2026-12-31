import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coinMode, type CoinState, type Side } from '../src/game/coin.ts';
import type { Seat } from '../src/game/mode.ts';

const rules = { graceMs: 30_000, turnMs: 15_000, winScore: 3, maxTimeouts: 3, botDelayMs: { min: 800, max: 2000 } };
const mode = coinMode(rules);

function pick(state: CoinState, player: Seat, side: Side, now = 0) {
  const step = mode.onAction(state, player, { type: 'pick', side }, now);
  assert.ok(!('error' in step));
  return step;
}
function play(seed: number) {
  let state = mode.init({ seed, starter: 0 });
  const events = [];
  for (let i = 0; !mode.result(state); i++) {
    assert.ok(i < 1000, 'the game never ends');
    const step = pick(state, state.turn, 'heads', i);
    state = step.state;
    events.push(...step.events);
  }
  return { state, events };
}

test('coin: same seed, same match', () => assert.deepEqual(play(7), play(7)));

test('coin: 500 seeds always finish, with exactly one player at the winning score', () => {
  const wins = [0, 0];
  for (let seed = 0; seed < 500; seed++) {
    const { state } = play(seed);
    const { winner, reason } = mode.result(state)!;
    assert.equal(reason, 'score');
    assert.equal(state.score[winner], 3);
    assert.ok(state.score[winner === 0 ? 1 : 0] < 3);
    wins[winner]!++;
  }
  assert.ok(wins[0]! > 100 && wins[1]! > 100, `one-sided: ${wins}`);
});

test('coin: a hit scores, a miss does not, and the turn always passes', () => {
  const start = mode.init({ seed: 1, starter: 1 });
  const sides = (['heads', 'tails'] as const).map((side) => pick(start, 1, side, 100));
  assert.deepEqual(sides.map((s) => s.state.score[1]).sort(), [0, 1]);
  for (const { state } of sides) {
    assert.equal(state.turn, 0);
    assert.equal(state.turnEndsAt, 15_100);
  }
});

test('coin: rejects playing out of turn or after the end', () => {
  const start = mode.init({ seed: 1, starter: 0 });
  assert.deepEqual(mode.onAction(start, 1, { type: 'pick', side: 'heads' }, 0), { error: 'NOT_YOUR_TURN' });
  const { state } = play(1);
  assert.deepEqual(mode.onAction(state, state.turn, { type: 'pick', side: 'heads' }, 0), { error: 'INVALID_ACTION' });
});

test('coin: running out of time passes the turn, and the third time loses', () => {
  let state = mode.init({ seed: 1, starter: 0 });
  assert.equal(mode.tick!(state, 14_999).state, state);
  state = mode.tick!(state, 15_000).state;
  assert.equal(state.turn, 1);
  assert.deepEqual(state.timeouts, [1, 0]);
  for (let i = 2; i <= 5; i++) state = mode.tick!(state, i * 15_000).state;
  assert.deepEqual(mode.result(state), { winner: 1, reason: 'timeouts' });
});

test('coin: only accepts an exact action', () => {
  assert.deepEqual(mode.parseAction({ type: 'pick', side: 'tails' }), { type: 'pick', side: 'tails' });
  for (const bad of [null, 'pick', [], {}, { type: 'pick' }, { type: 'pick', side: 'edge' }, { type: 'win', side: 'heads' },
    { type: 'pick', side: 'heads', winner: 0 }]) assert.equal(mode.parseAction(bad), null, JSON.stringify(bad));
});

test('coin: the view never reveals the random state', () => {
  assert.deepEqual(Object.keys(mode.viewFor(mode.init({ seed: 99, starter: 0 }), 0)).sort(), ['score', 'timeouts', 'turn', 'turn_ends_at']);
});
