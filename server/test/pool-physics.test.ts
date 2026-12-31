import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pockets, rackSpots, simulateShot, type Balls, type Body, type PoolTable, type Shot, type ShotOutcome } from '../src/game/pool-physics.ts';
import { measures, type TableId } from '../src/game/pool.ts';
import { nextRandom } from '../src/game/random.ts';
import { SETTINGS } from '../src/settings.ts';

const table = SETTINGS.pool.physics;
const { length: L, width: W, radius: R } = table;
const MIDDLE = W / 2;
/** Rounding errors, far below anything visible: a thousandth of a millimetre. */
const TINY = 1e-6;

const shot = (angle: number, power: number, x = 0, y = 0): Shot => ({ angle, power, spin: { x, y } });
const rack = (): Balls => [{ x: L / 4, y: MIDDLE }, ...rackSpots()];
const away = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const pocketed = (outcome: ShotOutcome) => outcome.events.flatMap((e) => (e.type === 'pocket' ? [e.ball] : []));

function random(seed: number) {
  let state = seed;
  return (min: number, max: number) => {
    const next = nextRandom(state);
    state = next.state;
    return min + next.value * (max - min);
  };
}
const randomShot = (pick: ReturnType<typeof random>, minPower = 0.05) =>
  shot(pick(0, 2 * Math.PI), pick(minPower, 1), pick(-0.35, 0.35), pick(-0.35, 0.35));

/** Balls anywhere, some of them touching a cushion or almost touching each other. */
function scatter(pick: ReturnType<typeof random>, on: PoolTable = table): Balls {
  const balls: Balls = [];
  while (balls.length < 16) {
    const spot = { x: pick(R, L - R), y: pick(R, W - R) };
    if (pick(0, 1) < 0.2) spot.y = R;
    const free = balls.every((b) => away(b!, spot) >= 2 * R) && pockets(on).every((p) => away(p, spot) > p.radius);
    if (free) balls.push(spot);
  }
  return balls;
}

/** On every table with the strongest cue, breaks, shots on what each one leaves, and twice as many on scattered balls. */
function* manyShots(): Generator<{ balls: Balls; shot: Shot; name: string; table: PoolTable }> {
  const ids = Object.keys(SETTINGS.pool.tables) as TableId[];
  yield* shotsOn(table, 'base', 90);
  for (const id of ids) yield* shotsOn(measures(id, 'breaker'), id, 30);
}
function* shotsOn(table: PoolTable, where: string, seeds: number): ReturnType<typeof manyShots> {
  for (let seed = 0; seed < seeds; seed++) {
    const pick = random(seed);
    const opening = shot(pick(-0.08, 0.08), pick(0.5, 1), pick(-0.35, 0.35), pick(-0.35, 0.35));
    yield { balls: rack(), shot: opening, name: `${where}: break ${seed}`, table };
    const { balls } = simulateShot(rack(), opening, { table, record: false });
    if (balls[0]) yield { balls, shot: randomShot(pick), table, name: `${where}: second shot ${seed}` };
    for (const i of [1, 2]) yield { balls: scatter(pick, table), shot: randomShot(pick), table, name: `${where}: scattered ${seed}.${i}` };
  }
}

const energy = (bodies: readonly Readonly<Body>[]) => bodies.reduce((sum, b) =>
  sum + (b.on ? b.vx ** 2 + b.vy ** 2 + 0.4 * R * R * (b.wx ** 2 + b.wy ** 2 + b.wz ** 2) : 0), 0);

test('physics: at every moment balls stay on the table, never overlap and never gain energy', () => {
  for (const { balls, shot: played, name, table } of manyShots()) {
    let before = Infinity;
    simulateShot(balls, played, {
      table,
      record: false,
      watch(bodies) {
        const now = energy(bodies);
        if (!(now <= before + 1e-9)) assert.fail(`${name}: energy went from ${before} to ${now}`);
        before = now;
        const on = bodies.filter((b) => b.on);
        // Plain ifs: this runs millions of times.
        for (let i = 0; i < on.length; i++) {
          const a = on[i]!;
          if (!(a.x >= 0 && a.x <= L && a.y >= 0 && a.y <= W)) assert.fail(`${name}: ball ${a.id} left the table`);
          for (let j = i + 1; j < on.length; j++) {
            const b = on[j]!;
            if (!((a.x - b.x) ** 2 + (a.y - b.y) ** 2 >= (2 * R - TINY) ** 2)) assert.fail(`${name}: ${a.id} and ${b.id} overlap ${2 * R - away(a, b)} m`);
          }
        }
      },
    });
  }
});

test('physics: every shot ends by itself, no ball is lost, and it fits in the budget', () => {
  let longest = 0;
  let biggest = 0;
  for (const { balls, shot: played, name, table } of manyShots()) {
    const outcome = simulateShot(balls, played, { table });
    longest = Math.max(longest, outcome.durationMs);
    biggest = Math.max(biggest, JSON.stringify({ events: outcome.events, keyframes: outcome.keyframes }).length);
    const gone = pocketed(outcome);
    assert.equal(new Set(gone).size, gone.length, `${name}: a ball fell twice`);
    for (const [id, ball] of balls.entries()) {
      if (ball) assert.equal(outcome.balls[id] === null, gone.includes(id), `${name}: ball ${id} disappeared`);
    }
  }
  assert.ok(longest < 20_000, `the longest lasts ${longest} ms`);
  assert.ok(biggest <= 40 * 1024, `the biggest weighs ${biggest} bytes`);
});

test('physics: same shot, same result, and the starting table is not touched', () => {
  for (const seed of [1, 2, 3]) {
    const balls = scatter(random(seed));
    const copy = structuredClone(balls);
    const played = randomShot(random(seed + 100), 0.5);
    const outcome = simulateShot(balls, played);
    assert.deepEqual(balls, copy);
    assert.deepEqual(simulateShot(balls, played), outcome);
    assert.deepEqual(simulateShot(balls, played, { record: false }), { ...outcome, keyframes: balls.map(() => []) });
  }
});

test('physics: keyframes go forward in time, end where the balls end, and only for the ones that moved', () => {
  for (const { balls, shot: played, name, table } of manyShots()) {
    const { keyframes, balls: end, durationMs } = simulateShot(balls, played, { table });
    for (const [id, path] of keyframes.entries()) {
      const last = path.at(-1);
      if (!last) { assert.deepEqual(end[id], balls[id], `${name}: ball ${id} moved without keyframes`); continue; }
      assert.ok(path.every(([at], i) => i === 0 || at > path[i - 1]![0]), `${name}: ball ${id} goes back in time`);
      assert.ok(last[0] <= durationMs);
      const ball = end[id];
      if (ball) assert.ok(away(ball, { x: last[1], y: last[2] }) < 2e-4, `${name}: ball ${id} is drawn away from its place`);
    }
  }
});

test('physics: keyframes tell how each ball turns: with the effect at first, rolling later, and still at the end', () => {
  const start: Balls = [{ x: 0.4, y: 0.3 }];
  const first = simulateShot(start, shot(0, 0.5, 0.3, -0.4)).keyframes[0]![0]!;
  assert.ok(first[4] < -50, `hit below the centre it turns backwards: ${first[4]}`);
  assert.ok(first[5] < -50, `hit on the right it turns to the left, as seen from above: ${first[5]}`);
  const path = simulateShot(start, shot(0.2, 0.1)).keyframes[0]!;
  let rolling = 0;
  for (const [i, [at, x, y, wx, wy]] of path.entries()) {
    const next = path[i + 1];
    // Far from the hit and from the cushions, it turns as much as it advances.
    if (!next || at < 500 || x < 0.1 || x > L - 0.1 || y < 0.1 || y > W - 0.1 || next[0] - at < 150) continue;
    const seconds = (next[0] - at) / 1000;
    const [vx, vy] = [(next[1] - x) / seconds, (next[2] - y) / seconds];
    if (Math.abs(wy * R - vx) < 0.05 && Math.abs(wx * R + vy) < 0.05) rolling++;
  }
  assert.ok(rolling >= 3, `${rolling} stretches rolling`);
  assert.deepEqual(path.at(-1)!.slice(3), [0, 0, 0]);
});

test('physics: drawing straight lines between keyframes stays within 1 mm of the real path', () => {
  const played = shot(0.4, 0.5, 0, -0.5);
  const seen: { x: number; y: number }[] = [];
  const { keyframes } = simulateShot([{ x: 0.4, y: 0.3 }], played, { watch: ([cue]) => seen.push({ x: cue!.x, y: cue!.y }) });
  const path = keyframes[0]!;
  let worst = 0;
  for (const spot of seen) {
    let best = Infinity;
    for (let i = 1; i < path.length; i++) {
      const [, ax, ay] = path[i - 1]!;
      const [, bx, by] = path[i]!;
      const size = (bx - ax) ** 2 + (by - ay) ** 2;
      const f = size ? Math.min(1, Math.max(0, ((spot.x - ax) * (bx - ax) + (spot.y - ay) * (by - ay)) / size)) : 0;
      best = Math.min(best, away(spot, { x: ax + f * (bx - ax), y: ay + f * (by - ay) }));
    }
    worst = Math.max(worst, best);
  }
  assert.ok(seen.length > 100 && worst < 0.001, `${worst} m`);
});

test('physics: a straight shot goes in, in each of the six pockets', () => {
  for (const [pocket, hole] of pockets().entries()) {
    const target = { x: Math.min(L, Math.max(0, hole.x)), y: Math.min(W, Math.max(0, hole.y)) };
    const angle = pocket === 1 || pocket === 4 ? Math.sign(target.y - MIDDLE) * Math.PI / 2 : Math.atan2(target.y - MIDDLE, target.x - L / 2);
    const back = (d: number) => ({ x: target.x - d * Math.cos(angle), y: target.y - d * Math.sin(angle) });
    // Below the centre, so the cue ball does not follow.
    const outcome = simulateShot([back(0.45), back(0.25)], shot(angle, 0.3, 0, -0.2));
    assert.deepEqual(outcome.events.filter((e) => e.type === 'pocket').map((e) => [e.ball, e.pocket]), [[1, pocket]]);
    assert.equal(outcome.balls[1], null);
    assert.equal(outcome.firstHit, 1);
  }
});

test('physics: a ball that runs along a cushion passes by the side pocket and falls in the corner', () => {
  const outcome = simulateShot([{ x: 0.4, y: R }], shot(0, 0.4));
  assert.deepEqual(outcome.events.filter((e) => e.type === 'pocket').map((e) => e.pocket), [2]);
  // It falls at the edge of the hole, not when it reaches the cushion line.
  const [, x] = outcome.keyframes[0]!.at(-1)!;
  assert.ok(x > L - table.corner.radius && x < L - 0.03, `fell at ${x}`);
});

test('physics: on every table, a ball close to a cushion passes by the side pockets, and a straight one goes in', () => {
  for (const id of Object.keys(SETTINGS.pool.tables) as TableId[]) {
    const on = measures(id);
    for (const gap of [0, 0.001, 0.002, 0.003]) {
      for (const power of [0.3, 0.6, 1]) {
        for (const y of [R + gap, W - R - gap]) {
          const { events } = simulateShot([{ x: 0.4, y }], shot(0, power), { table: on });
          const fell = events.find((e) => e.type === 'pocket')?.pocket;
          assert.ok(fell !== 1 && fell !== 4, `${id}: ${gap * 1000} mm from the cushion at ${power}`);
        }
      }
    }
    for (const [angle, pocket] of [[-Math.PI / 2, 1], [Math.PI / 2, 4]] as const) {
      const { events } = simulateShot([{ x: L / 2, y: MIDDLE }], shot(angle, 0.4), { table: on });
      assert.deepEqual(events.filter((e) => e.type === 'pocket').map((e) => e.pocket), [pocket], id);
    }
  }
});

test('physics: the ends of the cushions send back a ball that does not fit', () => {
  for (const side of [-1, 1]) {
    const x = L / 2 + side * (table.side.mouth - R / 3);
    const { events, keyframes } = simulateShot([{ x, y: MIDDLE }], shot(-Math.PI / 2, 0.3));
    assert.equal(events[1]?.type, 'rail_hit');
    const after = keyframes[0]!.find(([at]) => at > events[1]!.at)!;
    assert.ok((after[1] - x) * side < 0, 'it bounces towards the middle of the pocket');
  }
});

test('physics: a cut shot sends the ball along the line between the centres', () => {
  for (const degrees of [-50, -20, 20, 50]) {
    const line = (degrees * Math.PI) / 180;
    const cue = { x: 0.5, y: MIDDLE };
    const ball = { x: 0.8 + 2 * R * Math.cos(line), y: MIDDLE + 2 * R * Math.sin(line) };
    const path = simulateShot([cue, ball], shot(0, 0.2)).keyframes[1]!;
    const [, x, y] = path[2]!;
    assert.ok(Math.abs(Math.atan2(y - ball.y, x - ball.x) - line) < 0.03, `${degrees} degrees`);
  }
});

test('physics: firstHit is the first ball touched, or null when there is none', () => {
  const near = { x: 0.8, y: MIDDLE };
  const far = { x: 1.2, y: MIDDLE };
  assert.equal(simulateShot([{ x: 0.4, y: MIDDLE }, far, near], shot(0, 0.5)).firstHit, 2);
  assert.equal(simulateShot([{ x: 0.4, y: MIDDLE }, far, near], shot(Math.PI, 0.05)).firstHit, null);
  // So soft that it makes no sound, but it did touch.
  const touch = simulateShot([{ x: 0.4, y: MIDDLE }, { x: 0.4 + 2 * R + 0.001, y: MIDDLE }], shot(0, 0.006));
  assert.equal(touch.firstHit, 1);
  assert.ok(!touch.events.some((e) => e.type === 'ball_hit'));
});

test('physics: firstHit does not change with what the cue ball touches later', () => {
  let several = 0;
  for (let seed = 0; seed < 100; seed++) {
    const pick = random(seed);
    const { events, firstHit } = simulateShot(scatter(pick), randomShot(pick, 0.5), { table: { ...table, quietSpeed: 0 }, record: false });
    const touched = events.flatMap((e) => (e.type === 'ball_hit' && e.ball === 0 ? [e.other] : []));
    assert.equal(firstHit, touched[0] ?? null, `seed ${seed}`);
    if (new Set(touched).size > 1) several++;
  }
  assert.ok(several > 20);
});

/** Where the cue ball ends, measured from where it hit the other one. */
function afterHit(power: number, up: number): number {
  const ball = { x: 0.9, y: MIDDLE };
  const outcome = simulateShot([{ x: 0.7, y: MIDDLE }, ball], shot(0, power, 0, up));
  // Soon enough: the object ball has not come back yet.
  const path = outcome.keyframes[0]!;
  const hitAt = outcome.events.find((e) => e.type === 'ball_hit')!.at;
  const later = path.find(([at]) => at >= hitAt + 400)!;
  return later[1] - (ball.x - 2 * R);
}

test('physics: above the centre follows, below comes back, and a firm hit in the centre stops', () => {
  // In m/s, so it checks the same hits whatever the full power is.
  for (const power of [2.1, 3.5].map((speed) => speed / table.maxSpeed)) {
    assert.ok(afterHit(power, 0.4) > 0.08, `follow ${afterHit(power, 0.4)}`);
    assert.ok(afterHit(power, -0.4) < -0.08, `draw ${afterHit(power, -0.4)}`);
    assert.ok(Math.abs(afterHit(power, 0)) < 0.06, `stop ${afterHit(power, 0)}`);
  }
});

/** Straight to the top cushion: how much it goes to the right when it comes back. */
const sideways = (x: number) => {
  const path = simulateShot([{ x: L / 4, y: MIDDLE }], shot(-Math.PI / 2, 0.3, x)).keyframes[0]!;
  const bounce = path.findIndex(([, , y]) => Math.abs(y - R) < 1e-4);
  return path[bounce + 2]![1] - L / 4;
};

test('physics: side spin changes the way out of the cushion, the same to both sides', () => {
  assert.ok(sideways(0.4) > 0.005, `right ${sideways(0.4)}`);
  assert.ok(Math.abs(sideways(0.4) + sideways(-0.4)) < 2e-4);
  assert.ok(Math.abs(sideways(0)) < 1e-4);
  assert.ok(sideways(0.4) > sideways(0.2));
});

test('physics: without side spin, a mirrored shot is a mirrored result', () => {
  const run = (sign: number) => simulateShot([{ x: 0.5, y: MIDDLE }, { x: 1.1, y: MIDDLE + sign * 0.02 }], shot(sign * 0.02, 0.6)).balls;
  const [up, down] = [run(-1), run(1)];
  for (const [i, ball] of up.entries()) {
    assert.equal(ball === null, down[i] === null);
    if (ball) assert.ok(Math.abs(ball.x - down[i]!.x) < TINY && Math.abs(ball.y + down[i]!.y - W) < TINY);
  }
});

test('physics: more power goes further', () => {
  const run = (power: number) => {
    const path = simulateShot([{ x: 0.3, y: 0.3 }], shot(0.35, power)).keyframes[0]!;
    return travelled(path);
  };
  const lengths = [0.05, 0.1, 0.2, 0.4].map(run);
  assert.ok(lengths.every((l, i) => i === 0 || l > lengths[i - 1]!), String(lengths));
});

const travelled = (path: ShotOutcome['keyframes'][number]) =>
  path.reduce((sum, [, x, y], i) => sum + (i ? Math.hypot(x - path[i - 1]![1], y - path[i - 1]![2]) : 0), 0);

test('physics: a hard break spreads the whole rack, not just one row', () => {
  let moved = 0;
  let fell = 0;
  for (let i = -20; i < 20; i++) {
    const outcome = simulateShot(rack(), shot(i / 800, 1));
    moved += outcome.keyframes.slice(1).filter((path) => travelled(path) > 0.1).length / 40;
    fell += pocketed(outcome).filter((id) => id !== 0).length / 40;
  }
  assert.ok(moved >= 12, `${moved} of 15 balls moved more than 10 cm`);
  assert.ok(fell > 0.3, `${fell} balls fall in an average break`);
});

test('physics: a break right in the middle opens the same to both sides', () => {
  const { balls } = simulateShot(rack(), shot(0, 1), { table: { ...table, maxSeconds: 0.2 } });
  for (const [a, b] of [[2, 3], [4, 6], [11, 15]] as const) {
    assert.ok(Math.abs(balls[a]!.x - balls[b]!.x) < 1e-3 && Math.abs(balls[a]!.y + balls[b]!.y - W) < 1e-3, `${a} and ${b}`);
  }
});

test('physics: hitting a line of touching balls sends out the last one', () => {
  const line = [0, 1, 2].map((i) => ({ x: 0.9 + i * 2 * R, y: MIDDLE }));
  const { keyframes } = simulateShot([{ x: 0.7, y: MIDDLE }, ...line], shot(0, 0.2), { table: { ...table, maxSeconds: 0.4 } });
  assert.ok(travelled(keyframes[3]!) > 4 * travelled(keyframes[2]!), keyframes.map(travelled).join(' '));
});
