import assert from 'node:assert/strict';
import { test } from 'node:test';
import { other, type Seat } from '../src/game/mode.ts';
import { pockets, rackSpots, simulateShot, type Balls } from '../src/game/pool-physics.ts';
import { freeSpot, isFree, judge, measures, poolMode, rack, targets, type CueId, type PoolAction, type PoolState, type TableId } from '../src/game/pool.ts';
import { nextRandom } from '../src/game/random.ts';
import { Match } from '../src/match.ts';
import { SETTINGS } from '../src/settings.ts';
import { aimStraight } from './pool-player.ts';

const mode = poolMode();
const { length: L, width: W, radius: R } = SETTINGS.pool.physics;
/** Where nobody chose. */
const on = measures('back');
const { turnMs } = SETTINGS.pool;
const TABLES = Object.keys(SETTINGS.pool.tables) as TableId[];
const CUES = Object.keys(SETTINGS.pool.cues) as CueId[];
const SOLIDS = [1, 2, 3, 4, 5, 6, 7];
const STRIPES = [9, 10, 11, 12, 13, 14, 15];

/** A table with only these balls, in a row far from everything. The cue ball is always there. */
const only = (...ids: number[]): Balls =>
  Array.from({ length: 16 }, (_, id) => (id === 0 ? { x: 0.3, y: W / 2 } : ids.includes(id) ? { x: 0.3 + id * 0.09, y: 0.2 } : null));
const make = (changes: Partial<PoolState> = {}): PoolState =>
  ({ ...mode.init({ seed: 1, starter: 0 }), breaking: false, balls: only(...SOLIDS, 8, ...STRIPES), ...changes });
const mine = { groups: ['solids', 'stripes'] as PoolState['groups'] };
const shoot = (angle: number, power: number, y = 0): PoolAction => ({ type: 'shot', angle, power, spin: { x: 0, y } });
function act(state: PoolState, action: PoolAction, now = state.turnStartsAt, player: Seat = state.turn) {
  const step = mode.onAction(state, player, action, now);
  assert.ok(!('error' in step), JSON.stringify(step));
  return step;
}
const errorOf = (state: PoolState, action: PoolAction, now = state.turnStartsAt, player: Seat = state.turn) => {
  const step = mode.onAction(state, player, action, now);
  return 'error' in step ? step.error : null;
};

type Case = [name: string, state: PoolState, firstHit: number | null, pocketed: number[], expected: Partial<ReturnType<typeof judge>>];
const cases: Case[] = [
  // Fouls
  ['pocketing the cue ball is a foul', make(mine), 1, [0], { foul: 'scratch', again: false, over: null }],
  ['pocketing an own ball and the cue ball is still a foul', make(mine), 1, [1, 0], { foul: 'scratch', again: false }],
  ['touching nothing is a foul', make(mine), null, [], { foul: 'no_hit', again: false }],
  ['touching a ball of the rival first is a foul', make(mine), 9, [1], { foul: 'wrong_ball', again: false }],
  ['touching the 8 first with own balls left is a foul', make(mine), 8, [], { foul: 'wrong_ball' }],
  ['touching the 8 first with the table open is a foul', make(), 8, [], { foul: 'wrong_ball' }],
  ['touching an own ball without pocketing is legal, and the turn passes', make(mine), 1, [], { foul: null, again: false }],
  // Turn
  ['pocketing an own ball keeps the turn', make(mine), 1, [3], { foul: null, again: true }],
  ['pocketing only a ball of the rival passes the turn', make(mine), 1, [9], { foul: null, again: false, over: null }],
  ['pocketing one of each keeps the turn', make(mine), 1, [9, 3], { foul: null, again: true }],
  ['the other player has the other group', make({ ...mine, turn: 1 }), 9, [10], { foul: null, again: true }],
  // Open table
  ['the first ball pocketed gives the group', make(), 1, [12], { groups: ['stripes', 'solids'], again: true }],
  ['it gives the group to whoever shoots', make({ turn: 1 }), 1, [12], { groups: ['solids', 'stripes'], again: true }],
  ['with one of each, the first to fall decides', make(), 9, [2, 9], { groups: ['solids', 'stripes'], again: true }],
  ['a foul does not give a group', make(), 1, [1, 0], { groups: null, foul: 'scratch', again: false }],
  ['groups do not change later', make(mine), 1, [9], { groups: ['solids', 'stripes'] }],
  // The break
  ['the 8 on the break comes back, and the turn passes', make({ breaking: true }), 1, [8], { respotEight: true, over: null, foul: null, again: false }],
  ['the 8 and another ball on the break: it comes back and the turn goes on', make({ breaking: true }), 1, [8, 2], { respotEight: true, over: null, again: true }],
  ['the 8 and the cue ball on the break: it comes back, foul, and nobody loses', make({ breaking: true }), 1, [8, 0], { respotEight: true, foul: 'scratch', over: null, again: false }],
  // The 8
  ['the 8 with the group cleared wins', make({ ...mine, balls: only(8, 9) }), 8, [8], { foul: null, over: { winner: 0, reason: 'eight' } }],
  ['the other player can win too', make({ ...mine, turn: 1, balls: only(8, 1) }), 8, [8], { over: { winner: 1, reason: 'eight' } }],
  ['the 8 too early loses', make(mine), 1, [8], { over: { winner: 1, reason: 'eight_early' } }],
  ['the 8 with the table open loses', make(), 1, [8], { over: { winner: 1, reason: 'eight_early' } }],
  ['the last own ball and the 8 together lose', make({ ...mine, balls: only(1, 8, 9) }), 1, [1, 8], { over: { winner: 1, reason: 'eight_early' } }],
  ['the 8 and the cue ball lose', make({ ...mine, balls: only(8, 9) }), 8, [8, 0], { over: { winner: 1, reason: 'eight_foul' } }],
  ['the 8 after touching a ball of the rival first loses', make({ ...mine, balls: only(8, 9) }), 9, [8], { over: { winner: 1, reason: 'eight_foul' } }],
  ['with the group cleared, the ball to touch is the 8', make({ ...mine, balls: only(8, 9) }), 9, [], { foul: 'wrong_ball', over: null }],
];
for (const [name, state, firstHit, pocketed, expected] of cases) {
  test(`pool: ${name}`, () => {
    const verdict = judge(state, { firstHit, pocketed });
    for (const [key, value] of Object.entries(expected)) assert.deepEqual(verdict[key as keyof typeof verdict], value, key);
  });
}

test('pool: targets are any but the 8, then the own group, then the 8', () => {
  assert.deepEqual(targets(make(), 0), [...SOLIDS, ...STRIPES]);
  assert.deepEqual(targets(make(mine), 0), SOLIDS);
  assert.deepEqual(targets(make(mine), 1), STRIPES);
  assert.deepEqual(targets(make({ ...mine, balls: only(8, 9) }), 0), [8]);
});

test('pool: the rack has all the balls, the 8 in the middle and one of each group in the corners', () => {
  const orders = new Set<string>();
  for (let seed = 0; seed < 200; seed++) {
    const balls = rack(seed);
    const at = (place: number) => balls.findIndex((b, id) => id !== 0 && b!.x === rackSpots()[place]!.x && b!.y === rackSpots()[place]!.y);
    const order = rackSpots().map((_, place) => at(place));
    assert.deepEqual([...order].sort((a, b) => a - b), [...SOLIDS, 8, ...STRIPES]);
    assert.equal(order[4], 8);
    assert.notEqual(order[10]! < 8, order[14]! < 8);
    orders.add(order.join());
  }
  assert.ok(orders.size > 190);
  assert.deepEqual(rack(3), rack(3));
});

test('pool: only well formed actions get in', () => {
  const good = { type: 'shot', angle: 1, power: 0.5, spin: { x: 0.3, y: -0.4 } };
  assert.deepEqual(mode.parseAction(good), good);
  assert.deepEqual(mode.parseAction({ type: 'place_cue', x: 1, y: 0.5 }), { type: 'place_cue', x: 1, y: 0.5 });
  const bad: unknown[] = [
    null, [], 'shot', {}, { type: 'pick', side: 'heads' }, { ...good, extra: 1 }, { ...good, type: 'win' },
    { ...good, angle: NaN }, { ...good, angle: '1' }, { ...good, angle: Infinity },
    { ...good, power: 0 }, { ...good, power: -1 }, { ...good, power: 1.01 }, { ...good, power: null },
    { ...good, spin: null }, { ...good, spin: [0, 0] }, { ...good, spin: { x: 0 } }, { ...good, spin: { x: 0, y: 0, z: 0 } },
    { ...good, spin: { x: 0.5, y: 0.5 } }, { ...good, spin: { x: 0, y: -0.51 } },
    { type: 'place_cue', x: 1 }, { type: 'place_cue', x: 1, y: NaN }, { type: 'place_cue', x: 1, y: 1, z: 1 },
  ];
  for (const raw of bad) assert.equal(mode.parseAction(raw), null, JSON.stringify(raw));
});

test('pool: nobody plays out of turn, while the balls roll or after the end', () => {
  const state = make();
  assert.equal(errorOf(state, shoot(0, 0.5), 0, 1), 'NOT_YOUR_TURN');
  const next = act(state, shoot(0, 0.2), 1000).state;
  assert.ok(next.turnStartsAt > 1000);
  assert.equal(errorOf(next, shoot(0, 0.5), next.turnStartsAt - 1), 'INVALID_ACTION');
  assert.equal(errorOf(next, shoot(0, 0.5), next.turnStartsAt), null);
  assert.equal(errorOf(make({ over: { winner: 0, reason: 'eight' } }), shoot(0, 0.5)), 'INVALID_ACTION');
});

test('pool: the clock of the next turn starts when the balls stop', () => {
  const { state, events } = act(make(), shoot(0, 0.4), 5000);
  const shot = events.find((e) => e.type === 'shot')!;
  assert.ok((shot['duration_ms'] as number) > 500);
  assert.equal(state.turnStartsAt, 5000 + (shot['duration_ms'] as number));
  assert.equal(state.turnEndsAt, state.turnStartsAt + turnMs);
});

test('pool: a foul gives the cue ball in hand to the rival, who can move it until shooting', () => {
  // To the left there is nothing to touch.
  let { state, events } = act(make(), shoot(Math.PI, 0.05));
  assert.deepEqual(events.at(-1), { type: 'foul', seat: 0, reason: 'no_hit' });
  assert.deepEqual([state.turn, state.ballInHand], [1, true]);
  for (const place of [{ x: 0.5, y: 0.6 }, { x: 0.7, y: 0.7 }]) {
    state = act(state, { type: 'place_cue', ...place }).state;
    assert.deepEqual([state.balls[0], state.turn, state.ballInHand], [place, 1, true]);
  }
  state = act(state, shoot(0, 0.05)).state;
  assert.equal(errorOf({ ...state, ballInHand: false }, { type: 'place_cue', x: 0.5, y: 0.6 }), 'INVALID_ACTION');
});

test('pool: placing the cue ball does not give more time', () => {
  const state = make({ ballInHand: true });
  const next = act(state, { type: 'place_cue', x: 0.5, y: 0.6 }, 20_000).state;
  assert.equal(next.turnEndsAt, state.turnEndsAt);
});

test('pool: the cue ball cannot be placed on another ball, outside, over a pocket, nor without a foul', () => {
  const state = make({ ballInHand: true, balls: only(1) });
  const one = state.balls[1]!;
  const place = (x: number, y: number) => errorOf(state, { type: 'place_cue', x, y });
  assert.equal(place(one.x, one.y + 2 * R), null);
  assert.equal(place(one.x, one.y + 2 * R - 0.001), 'INVALID_ACTION');
  assert.equal(place(R, W / 2), null);
  for (const [x, y] of [[R - 0.001, W / 2], [L, W / 2], [-1, 0.5], [0.5, W], [1e300, 0], [R, R], [L - R, W - R]] as const) {
    assert.equal(place(x, y), 'INVALID_ACTION', `${x}, ${y}`);
  }
  assert.equal(errorOf(make(), { type: 'place_cue', x: 0.5, y: 0.6 }), 'INVALID_ACTION');
});

test('pool: after pocketing the cue ball it is back in a free place, even with the spot taken', () => {
  const balls = only(1);
  // Straight into the bottom left corner, with a ball on the spot where it comes back.
  balls[0] = { x: 0.3, y: W - 0.3 };
  balls[1] = { x: L / 4, y: W / 2 };
  const { state, events } = act(make({ balls }), shoot((3 * Math.PI) / 4, 0.3));
  assert.equal(events.at(-1)!['reason'], 'scratch');
  assert.ok(state.ballInHand && isFree(on, state.balls, state.balls[0]!));
  assert.ok(state.balls[0]!.x < L / 4);
});

test('pool: a taken spot moves towards the cushion, and the other way when that side is full', () => {
  const spot = { x: L * 0.75, y: W / 2 };
  const row = (count: number): Balls => [null, ...Array.from({ length: count }, (_, i) => ({ x: spot.x + i * 2 * R, y: W / 2 }))];
  assert.deepEqual(freeSpot(on, [null], spot, 1, 8), spot);
  const near = freeSpot(on, row(1), spot, 1, 8);
  assert.ok(near.x - spot.x >= 2 * R - 1e-6 && near.x - spot.x < 2 * R + 0.002);
  assert.ok(freeSpot(on, row(9), spot, 1, 8).x < spot.x);
});

test('pool: running out of time is a foul, and three in a row lose the match', () => {
  let state = make();
  assert.deepEqual(mode.tick!(state, turnMs - 1), { state, events: [] });
  for (let i = 1; i <= 5; i++) {
    assert.equal(mode.result(state), null);
    const step = mode.tick!(state, turnMs * i);
    assert.deepEqual(step.events, [{ type: 'foul', seat: state.turn, reason: 'timeout' }]);
    assert.deepEqual([step.state.turn, step.state.ballInHand], [other(state.turn), true]);
    state = step.state;
  }
  assert.deepEqual(state.timeouts, [3, 2]);
  assert.deepEqual(mode.result(state), { winner: 1, reason: 'timeouts' });
  assert.deepEqual(mode.tick!(state, turnMs * 9), { state, events: [] });
});

test('pool: shooting clears the own count of timeouts, not the one of the rival', () => {
  assert.deepEqual(act(make({ timeouts: [2, 1] }), shoot(0, 0.1)).state.timeouts, [0, 1]);
  assert.deepEqual(act(make({ timeouts: [2, 1], turn: 1 }), shoot(0, 0.1)).state.timeouts, [2, 0]);
});

test('pool: with real physics, a ball goes in, gives the group and keeps the turn; then the 8 wins', () => {
  const balls = only();
  // In line with the bottom right corner.
  const aim = (d: number) => ({ x: L - d * Math.SQRT1_2, y: W - d * Math.SQRT1_2 });
  balls[0] = aim(0.5);
  balls[1] = aim(0.3);
  balls[8] = { x: 0.3, y: 0.3 };
  const first = act(make({ balls }), shoot(Math.PI / 4, 0.3, -0.2)).state;
  assert.deepEqual([first.turn, first.groups, first.balls[1], first.over], [0, ['solids', 'stripes'], null, null]);
  const last = [...only()];
  last[0] = aim(0.5);
  last[8] = aim(0.3);
  const end = act({ ...first, balls: last }, shoot(Math.PI / 4, 0.3, -0.2)).state;
  assert.deepEqual(mode.result(end), { winner: 0, reason: 'eight' });
});

test('pool: the 8 pocketed on the break is back on the table, next to whoever took its place', () => {
  const balls = only();
  const aim = (d: number) => ({ x: L - d * Math.SQRT1_2, y: W - d * Math.SQRT1_2 });
  balls[0] = aim(0.5);
  balls[8] = aim(0.3);
  balls[1] = { ...rackSpots()[0]! };
  const { state, events } = act(make({ balls, breaking: true }), shoot(Math.PI / 4, 0.3, -0.2));
  assert.ok(events.some((e) => e.type === 'respot' && e['ball'] === 8));
  const eight = state.balls[8]!;
  assert.ok(isFree(on, state.balls, eight, 8) && eight.x > balls[1].x && eight.x < balls[1].x + 0.06);
  assert.deepEqual([state.over, state.breaking], [null, false]);
});

test('pool: a match cut before the break does not count, and after it does', () => {
  const state = mode.init({ seed: 1, starter: 1 });
  assert.equal(mode.hasStarted(state), false);
  assert.equal(mode.hasStarted(act(state, shoot(0, 1)).state), true);
});

/** Two players that do not think, through the same door as people. Now and then somebody runs out of time or places the ball. */
function playMatch(seed: number) {
  const id = TABLES[seed % TABLES.length]!;
  const setup = { table: id, tools: [CUES[seed % CUES.length]!, CUES[(seed >> 2) % CUES.length]!] as [CueId, CueId] };
  const match = new Match({ mode, seed, setup, starter: (seed % 2) as Seat, waitUntil: 1 });
  for (const seat of [0, 1] as const) match.setPresence(seat, 'online', 0);
  let random = seed;
  const next = () => {
    const step = nextRandom(random);
    random = step.state;
    return step.value;
  };
  let now = 0;
  let shots = 0;
  let onTable = 16;
  while (!match.over) {
    const view = match.viewFor(0);
    const count = view.balls.filter(Boolean).length;
    assert.ok(count <= onTable && view.balls[0], `seed ${seed}: balls appeared`);
    onTable = count;
    // A ball can rest between the cushions of a pocket, but not over the hole nor over another one.
    for (const [number, ball] of view.balls.entries()) {
      if (!ball) continue;
      assert.ok(pockets(measures(id)).every((p) => Math.hypot(p.x - ball.x, p.y - ball.y) > p.radius), `seed ${seed}: ball ${number} floats over a pocket`);
      assert.ok(view.balls.every((b, i) => !b || i === number || Math.hypot(b.x - ball.x, b.y - ball.y) >= 2 * R - 1e-6), `seed ${seed}: ball ${number} is on top of another`);
    }
    now = Math.max(now, view.turn_starts_at);
    if (next() < 0.05) {
      now = view.turn_ends_at;
      match.advance(now);
      continue;
    }
    if (view.ball_in_hand) match.act(view.turn, { type: 'place_cue', x: next() * L, y: next() * W }, now);
    const action = aimStraight(match.viewFor(view.turn), view.turn, next());
    assert.deepEqual(match.act(view.turn, action, now), { ok: true }, `seed ${seed}`);
    assert.ok(++shots < 1000, `seed ${seed}: the match never ends`);
  }
  return { winner: match.winner, reason: match.reason, shots, now, end: match.viewFor(0) };
}

test('pool: 60 whole matches, on every table and with every cue, always end, with a winner and never two balls in the same place', () => {
  const reasons = new Map<string, number>();
  for (let seed = 0; seed < 60; seed++) {
    const { winner, reason } = playMatch(seed);
    assert.ok(winner === 0 || winner === 1);
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  assert.ok(reasons.has('eight') && reasons.has('eight_early'), JSON.stringify([...reasons]));
});

test('pool: same seed and same actions, same match', () => assert.deepEqual(playMatch(7), playMatch(7)));

test('pool: tables and cues open with wins, and what does not exist never does', () => {
  const { first, isOpen, easier } = mode.gear!;
  assert.ok(isOpen(first, 0));
  for (const [table, { wins }] of Object.entries(SETTINGS.pool.tables)) {
    assert.equal(isOpen({ ...first, table }, wins), true);
    assert.equal(isOpen({ ...first, table }, wins - 1), false, table);
  }
  for (const [tool, { wins }] of Object.entries(SETTINGS.pool.cues)) {
    assert.equal(isOpen({ ...first, tool }, wins), true);
    assert.equal(isOpen({ ...first, tool }, wins - 1), false, tool);
  }
  for (const name of ['', 'gold', 'constructor']) {
    assert.equal(isOpen({ ...first, table: name }, 1000), false);
    assert.equal(isOpen({ ...first, tool: name }, 1000), false);
  }
  assert.deepEqual([easier('worn', 'house'), easier('back', 'tournament'), easier('worn', 'worn')], ['house', 'back', 'worn']);
});

test('pool: each player has the limits of their own cue', () => {
  const cues: [CueId, CueId] = ['breaker', 'light'];
  const strength = (turn: Seat) => (act(make({ cues, turn }), shoot(0, 1)).events[0]!['events'] as { speed: number }[])[0]!.speed;
  assert.deepEqual([strength(0), strength(1)], [6.5, 4]);
  for (const [turn, limit] of [[0, 0.2], [1, 0.4]] as const) {
    assert.equal(errorOf(make({ cues, turn }), shoot(0, 0.3, limit)), null);
    assert.equal(errorOf(make({ cues, turn }), shoot(0, 0.3, limit + 0.01)), 'INVALID_ACTION');
  }
});

test('pool: a match is played on its own table', () => {
  // Free next to the small pocket, and over the big one.
  const place: PoolAction = { type: 'place_cue', x: 0.041, y: 0.041 };
  assert.equal(errorOf(make({ table: 'tournament', ballInHand: true }), place), null);
  assert.equal(errorOf(make({ table: 'back', ballInHand: true }), place), 'INVALID_ACTION');
  const far = (table: TableId) => act(make({ table, balls: only() }), shoot(0, 0.2)).state.turnStartsAt;
  assert.ok(far('tournament') > far('house') && far('house') > far('worn'));
  assert.deepEqual([mode.viewFor(make({ table: 'worn', cues: ['bar', 'master'] }), 0)].map((v) => [v.table, v.cues]), [['worn', ['bar', 'master']]]);
});

test('pool: every table is harder than the one before', () => {
  let random = 5;
  const pick = (min: number, max: number) => {
    const step = nextRandom(random);
    random = step.state;
    return min + step.value * (max - min);
  };
  const shots = Array.from({ length: 1500 }, () => ({
    cue: { x: pick(0.1, L - 0.1), y: pick(0.1, W - 0.1) }, ball: { x: pick(0.1, L - 0.1), y: pick(0.1, W - 0.1) },
    corner: [0, 2, 3, 5][Math.floor(pick(0, 4))]!, miss: pick(-0.012, 0.012),
  }));
  const scored = TABLES.map((id) => {
    const table = measures(id);
    return shots.filter(({ cue, ball, corner, miss }) => {
      const hole = pockets(table)[corner]!;
      const line = Math.atan2(hole.y - ball.y, hole.x - ball.x);
      const angle = Math.atan2(ball.y - Math.sin(line) * 2 * R - cue.y, ball.x - Math.cos(line) * 2 * R - cue.x);
      // Only shots that somebody would try.
      if (Math.hypot(ball.x - cue.x, ball.y - cue.y) < 0.2 || Math.cos(angle - line) < 0.6) return false;
      const { balls } = simulateShot([cue, ball], { angle: angle + miss, power: 0.45, spin: { x: 0, y: 0 } }, { table, record: false });
      return balls[1] === null;
    }).length;
  });
  assert.ok(scored.every((n, i) => i === 0 || n < scored[i - 1]! * 0.95), scored.join());
});
