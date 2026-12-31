import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Seat, Setup } from '../src/game/mode.ts';
import { findPots, thinkPool } from '../src/game/pool-bot.ts';
import { isFree, judge, measures, poolMode, type PoolView } from '../src/game/pool.ts';
import { simulateShot, type Balls, type Point, type Shot } from '../src/game/pool-physics.ts';
import { nextRandom } from '../src/game/random.ts';
import { SETTINGS } from '../src/settings.ts';
import { playBots } from './bot-match.ts';

const LEVELS = SETTINGS.pool.bot.levels.map((_, i) => i + 1);
const TOP = LEVELS.length;
const TABLES = Object.keys(SETTINGS.pool.tables);
const CUES = Object.keys(SETTINGS.pool.cues);
const place = (spots: Record<number, Point>): Balls => Array.from({ length: 16 }, (_, id) => spots[id] ?? null);
const view = (balls: Balls, extra: Partial<PoolView> = {}): PoolView => ({
  table: 'back', cues: ['bar', 'bar'], turn: 0, balls, groups: ['solids', 'stripes'], breaking: false, ball_in_hand: false,
  timeouts: [0, 0], turn_starts_at: 0, turn_ends_at: 30_000, ...extra,
});
/** What the bot's turn leads to. */
function result(on: PoolView, level: number, seed: number) {
  const actions = thinkPool(on, 0, level, seed);
  const shot = actions.at(-1) as Shot & { type: string };
  const spot = actions.length === 2 ? (actions[0] as unknown as Point) : on.balls[0]!;
  const { events, firstHit } = simulateShot(on.balls.with(0, { x: spot.x, y: spot.y }), shot, { table: measures(on.table) });
  const pocketed = events.flatMap((e) => (e.type === 'pocket' ? [e.ball] : []));
  return { actions, pocketed, ...judge(on, { firstHit, pocketed }) };
}

test('pool bot: every level finishes its matches on every table and with every cue, without one invalid action', () => {
  for (let seed = 0; seed < 8; seed++) {
    const setup: Setup = { table: TABLES[seed % TABLES.length]!, tools: [CUES[seed % CUES.length]!, CUES[(seed + 1) % CUES.length]!] };
    const { winner } = playBots('pool', [LEVELS[seed % TOP]!, LEVELS[(seed + 2) % TOP]!], seed, setup);
    assert.ok(winner === 0 || winner === 1);
  }
});

test('pool bot: the best one beats the worst one', () => {
  let won = 0;
  for (let seed = 0; seed < 6; seed++) {
    const strong = (seed % 2) as Seat;
    if (playBots('pool', strong === 0 ? [TOP, 1] : [1, TOP], seed + 100).winner === strong) won++;
  }
  assert.ok(won >= 5, `${won} of 6`);
});

test('pool bot: same seed, same turn; another seed, another mistake', () => {
  const on = view(place({ 0: { x: 0.5, y: 0.5 }, 1: { x: 1.2, y: 0.3 }, 2: { x: 1.5, y: 0.7 }, 8: { x: 0.3, y: 0.2 } }));
  assert.deepEqual(thinkPool(on, 0, 3, 9), thinkPool(on, 0, 3, 9));
  assert.notDeepEqual(thinkPool(on, 0, 3, 9), thinkPool(on, 0, 3, 10));
});

test('pool bot: an easy ball goes in, and the best level misses less than the worst', () => {
  const on = view(place({ 0: { x: 0.9, y: 0.6 }, 1: { x: 0.45, y: 0.35 }, 8: { x: 1.7, y: 0.5 }, 9: { x: 1.5, y: 0.8 } }));
  const share = (level: number) => Array.from({ length: 30 }, (_, seed) => result(on, level, seed)).filter((r) => r.again).length / 30;
  const [worst, best] = [share(1), share(TOP)];
  assert.ok(best >= 0.9 && worst < best, `worst ${worst}, best ${best}`);
});

test('pool bot: with the ball in hand it takes a better place, always a valid one', () => {
  const mode = poolMode();
  const balls = place({ 0: { x: 1.9, y: 0.9 }, 1: { x: 0.4, y: 0.3 }, 8: { x: 1.2, y: 0.5 }, 9: { x: 1.8, y: 0.8 } });
  const state = { ...mode.init({ seed: 1, starter: 0 }), balls, groups: ['solids', 'stripes'] as ['solids', 'stripes'], breaking: false, ballInHand: true };
  for (const level of LEVELS) {
    const actions = thinkPool(mode.viewFor(state, 0), 0, level, 5);
    assert.deepEqual(actions.map((a) => a.type), ['place_cue', 'shot'], `level ${level}`);
    assert.ok(!('error' in mode.onAction(state, 0, actions[0]!, 0)), `level ${level}`);
  }
});

test('pool bot: with a crowded table, it never places the cue ball on top of another nor out of the cloth', () => {
  const on = measures('back');
  let state = 11;
  const random = () => {
    const next = nextRandom(state);
    state = next.state;
    return next.value;
  };
  let placed = 0;
  for (let i = 0; i < 60; i++) {
    let balls = place({});
    for (const id of [0, 1, 2, 3, 8, 9, 10, 11, 12, 13]) {
      let spot: Point;
      do spot = { x: random() * on.length, y: random() * on.width }; while (!isFree(on, balls, spot, id));
      balls = balls.with(id, spot);
    }
    const [first] = thinkPool(view(balls, { ball_in_hand: true }), 0, 1, i);
    if (first?.type !== 'place_cue') continue;
    placed++;
    assert.ok(isFree(on, balls, first), `table ${i}`);
  }
  assert.ok(placed > 30, `only ${placed}`);
  // Its only way in would be from outside the table, and a wall keeps it from touching its ball.
  const wall = place({ 0: { x: 1.5, y: 0.5 }, 1: { x: 0.1, y: 0.5 }, 8: { x: 1.9, y: 0.1 }, 9: { x: 0.06, y: 0.25 }, 10: { x: 0.06, y: 0.75 }, 11: { x: 1.2, y: 0.44 }, 12: { x: 1.2, y: 0.5 }, 13: { x: 1.2, y: 0.56 } });
  for (let seed = 0; seed < 10; seed++) assert.deepEqual(thinkPool(view(wall, { ball_in_hand: true }), 0, 1, seed).map((a) => a.type), ['shot']);
});

test('pool bot: with everything in the way it still shoots, and the best level finds a way out', () => {
  // The 1 is behind a wall of the rival's balls.
  const on = view(place({ 0: { x: 0.3, y: 0.5 }, 1: { x: 1.6, y: 0.5 }, 8: { x: 1.9, y: 0.1 }, 9: { x: 0.8, y: 0.44 }, 10: { x: 0.8, y: 0.5 }, 11: { x: 0.8, y: 0.56 } }));
  assert.deepEqual(findPots(measures('back'), on.balls, [1]), []);
  for (const level of LEVELS) assert.equal(thinkPool(on, 0, level, 3).at(-1)!.type, 'shot');
  const legal = Array.from({ length: 20 }, (_, seed) => result(on, TOP, seed)).filter((r) => !r.foul).length;
  assert.ok(legal >= 12, `${legal} of 20`);
});

test('pool bot: it does not put the 8 in before its time', () => {
  // The 8 hangs over a pocket, and its own ball is harder.
  const on = view(place({ 0: { x: 0.5, y: 0.5 }, 8: { x: 0.09, y: 0.09 }, 3: { x: 1.4, y: 0.3 }, 9: { x: 1.8, y: 0.8 } }));
  for (let seed = 0; seed < 20; seed++) assert.equal(result(on, TOP, seed).over, null);
});
