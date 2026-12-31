import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ballAt, fly, hitBall, mirrorFlight, paceOf, reachOf, type Flight, type Spin, type Swing, type Vec } from '../src/game/pingpong-physics.ts';
import { nextRandom } from '../src/game/random.ts';
import { SETTINGS } from '../src/settings.ts';

const P = SETTINGS.pingpong.physics;
const NET_Z = P.length / 2;
const FLAT: Spin = { top: 0, side: 0 };
const MIDDLE: Vec = { x: 0, y: 0.35, z: -0.1 };
const swing = (x: number, y: number, push: Swing['push'] = 0, offset = 0): Swing => ({ x, y, push, offset });

function random(seed: number) {
  let state = seed;
  return (min: number, max: number) => {
    const next = nextRandom(state);
    state = next.state;
    return min + next.value * (max - min);
  };
}

/** Any ball a player can reach, with any gesture. */
function* manyHits(count = 6000): Generator<{ from: Vec; swing: Swing; pace: number; name: string }> {
  const pick = random(7);
  for (let i = 0; i < count; i++) {
    const angle = pick(0, 2 * Math.PI);
    const speed = pick(0, 5);
    yield {
      from: { x: pick(-0.75, 0.75), y: pick(0.02, 0.6), z: pick(P.reach.near, P.reach.farSlow) },
      swing: swing(Math.cos(angle) * speed, Math.sin(angle) * speed, ([-1, 0, 0, 1] as const)[Math.floor(pick(0, 4))]!, pick(-1, 1)),
      pace: paceOf(Math.floor(pick(0, 30))),
      name: `hit ${i}`,
    };
  }
}
const bounces = (flight: Flight) => flight.events.flatMap((e) => (e.type === 'bounce' ? [e] : []));
/** Slow enough to land on the table with any spin. */
const SOFT: Vec = { x: 0, y: 2.6, z: 2.3 };
const firstBounce = (spin: Spin) => bounces(fly({ x: 0, y: 0.3, z: 0 }, SOFT, spin))[0]!;
/** How fast it goes forward after the first bounce, against before. */
const keeps = (spin: Spin) => {
  const { stretches } = fly({ x: 0, y: 0.3, z: 0 }, SOFT, spin);
  return stretches[1]![6] / stretches[0]![6];
};

test('the same hit always gives the same flight', () => {
  for (const { from, swing, pace, name } of manyHits(500)) {
    assert.deepEqual(hitBall({ ...from }, { ...swing }, pace), hitBall(from, swing, pace), name);
  }
});

test('the ball falls as gravity says, whatever the length of the flight', () => {
  const { events, durationMs } = fly({ x: 0, y: 1, z: -0.5 }, { x: 0, y: 0, z: -1 }, FLAT);
  const seconds = Math.sqrt((2 * (1 - P.floor)) / P.gravity);
  assert.deepEqual(events.map((e) => e.type), ['floor']);
  assert.ok(Math.abs(durationMs - seconds * 1000) < 0.01);
});

test('against a simulation in tiny steps, the formulas land in the same place', () => {
  const pick = random(3);
  let compared = 0;
  for (let i = 0; i < 200; i++) {
    const spin = { top: pick(-1, 1), side: pick(-1, 1) };
    const velocity = { x: pick(-0.5, 0.5), y: pick(2, 3), z: pick(1.8, 4) };
    const flight = fly({ x: 0, y: 0.3, z: 0 }, velocity, spin);
    if (!flight.stretches[1]) continue;
    compared++;
    const step = 1e-5;
    let [x, y, z, vx, vy] = [0, 0.3, 0, velocity.x, velocity.y];
    const until = flight.stretches[1]![0] / 1000;
    for (let t = 0; t < until; t += step) {
      vx += spin.side * P.sideAcceleration * step;
      vy -= P.gravity * (1 + spin.top * P.topGravity) * step;
      x += vx * step; y += vy * step; z += velocity.z * step;
    }
    const [, ex, ey, ez] = flight.stretches[1]!;
    assert.ok(Math.hypot(x - ex, y - ey, z - ez) < 0.001, `flight ${i}: ${Math.hypot(x - ex, y - ey, z - ez)}`);
  }
  assert.ok(compared > 100, String(compared));
});

test('topspin bounces before and slice after', () => {
  const flat = firstBounce(FLAT);
  assert.ok(firstBounce({ top: 1, side: 0 }).z < flat.z - 0.2);
  assert.ok(firstBounce({ top: -1, side: 0 }).z > flat.z + 0.2);
});

test('topspin speeds up when it bounces and slice brakes', () => {
  assert.equal(keeps(FLAT), 1);
  assert.ok(keeps({ top: 1, side: 0 }) > 1.2);
  assert.ok(keeps({ top: -1, side: 0 }) < 0.5);
});

test('side spin curves to its side, the same for both', () => {
  const right = firstBounce({ top: 0, side: 0.5 });
  const left = firstBounce({ top: 0, side: -0.5 });
  assert.ok(right.x > 0.2);
  assert.equal(right.x, -left.x);
  assert.equal(right.at, left.at);
});

test('the player on the other side sees the same flight, turned around', () => {
  const { flight } = hitBall(MIDDLE, swing(2, 1), 1);
  const theirs = mirrorFlight(flight);
  for (let ms = 0; ms <= flight.durationMs; ms += 25) {
    const mine = ballAt(flight, ms);
    const seen = ballAt(theirs, ms);
    assert.ok(Math.abs(mine.x + seen.x) < 1e-9 && Math.abs(mine.y - seen.y) < 1e-9 && Math.abs(mine.z + seen.z - P.length) < 1e-9);
  }
  // It curves to the right of whoever hits, and to the left of whoever waits.
  assert.ok(flight.stretches[0]![7] > 0 && theirs.stretches[0]![7] < 0);
  assert.equal(bounces(theirs)[0]!.x, -bounces(flight)[0]!.x);
  assert.deepEqual(mirrorFlight(theirs).events.map((e) => e.at), flight.events.map((e) => e.at));
});

test('the net stops a low ball, and it stays on that side', () => {
  const flight = fly({ x: 0, y: 0.1, z: 0 }, { x: 0, y: 0.8, z: 6 }, FLAT);
  assert.deepEqual(flight.events[0], { at: flight.events[0]!.at, type: 'net', stopped: true });
  assert.ok(bounces(flight).length > 0 && bounces(flight).every((b) => b.z < NET_Z));
  assert.equal(reachOf(flight), null);
});

test('a ball that only touches the top of the net goes over, slower', () => {
  const time = NET_Z / 4;
  const top = P.netHeight + P.radius / 2;
  const flight = fly({ x: 0, y: top, z: 0 }, { x: 0, y: 0.5 * P.gravity * time, z: 4 }, FLAT);
  assert.deepEqual(flight.events[0], { at: flight.events[0]!.at, type: 'net', stopped: false });
  assert.ok(flight.stretches[1]![6] < 4);
  assert.ok(bounces(flight)[0]!.z > NET_Z);
  assert.ok(reachOf(flight));
});

test('a ball can go around the net', () => {
  const flight = fly({ x: 1.2, y: 0.1, z: 0 }, { x: 0, y: 1, z: 6 }, FLAT);
  assert.ok(flight.events.every((e) => e.type !== 'net'));
});

test('only a ball that bounces first on the other side can be returned', () => {
  const start = { x: 0, y: 0.3, z: 0 };
  assert.equal(reachOf(fly(start, { x: 0, y: 0, z: 2 }, FLAT)), null, 'own side');
  assert.equal(reachOf(fly(start, { x: 0, y: 3, z: 9 }, FLAT)), null, 'long');
  assert.equal(reachOf(fly(start, { x: 3, y: 2.2, z: 4 }, FLAT)), null, 'wide');
  assert.ok(reachOf(fly(start, { x: 0, y: 2.2, z: 4 }, FLAT)), 'good');
});

test('whatever the hit, the flight makes sense', () => {
  for (const { from, swing, pace, name } of manyHits()) {
    const { flight } = hitBall(from, swing, pace);
    assert.ok(flight.durationMs > 0 && flight.durationMs < 6000, `${name}: ${flight.durationMs} ms`);
    assert.ok(flight.stretches.flat().every(Number.isFinite), name);
    for (let i = 1; i < flight.stretches.length; i++) {
      const [at, x, y, z] = flight.stretches[i]!;
      assert.ok(at > flight.stretches[i - 1]![0], `${name}: goes back in time`);
      const before = ballAt({ ...flight, stretches: flight.stretches.slice(0, i) }, at);
      assert.ok(Math.hypot(before.x - x, before.y - y, before.z - z) < 0.001, `${name}: jumps`);
    }
    for (let ms = 0; ms < flight.durationMs; ms += 10) {
      const ball = ballAt(flight, ms);
      const inside = Math.abs(ball.x) < P.width / 2 && ball.z > 0 && ball.z < P.length;
      assert.ok(!inside || ball.y > -0.001, `${name}: goes through the table`);
    }
  }
});

test('nobody gets less time to react than the minimum', () => {
  let good = 0;
  let shortest = Infinity;
  for (const { from, swing, pace, name } of manyHits()) {
    const reach = reachOf(hitBall(from, swing, pace).flight);
    if (!reach) continue;
    good++;
    shortest = Math.min(shortest, reach.arrives);
    assert.ok(reach.arrives >= P.reactionMs * pace, `${name}: ${reach.arrives}`);
    assert.ok(reach.from <= reach.arrives && reach.arrives <= reach.until, name);
  }
  assert.ok(good > 3000);
  // And it is the minimum that rules, not shots that were slow anyway.
  assert.ok(shortest < P.reactionMs * P.pace.fastest + 10, String(shortest));
});

test('the rally gets faster, up to a limit', () => {
  assert.equal(paceOf(0), 1);
  assert.ok(paceOf(5) < paceOf(4));
  assert.equal(paceOf(200), P.pace.fastest);
  const time = (pace: number) => reachOf(hitBall(MIDDLE, swing(0, 1), pace).flight)!.arrives;
  assert.ok(time(P.pace.fastest) < time(1));
});

test('each gesture gives its shot', () => {
  const of = (s: Swing) => hitBall(MIDDLE, s, 1);
  assert.deepEqual([of(swing(0, 0)).kind, of(swing(0, 1)).kind, of(swing(0, 1, 1)).kind, of(swing(0, 1, -1)).kind], ['block', 'normal', 'smash', 'short']);
  assert.equal(of(swing(0, -0.8)).kind, 'short', 'softly down, without a button');
  assert.equal(of(swing(0, -2.5)).kind, 'normal', 'hard down');
  assert.ok(of(swing(0, 2)).spin.top > 0 && of(swing(0, -2.5)).spin.top < 0);
  assert.ok(of(swing(2, 0)).spin.side > 0 && of(swing(-2, 0)).spin.side < 0);
  for (const s of [swing(0, 0), swing(0, 1.2), swing(0, 3), swing(0, -1.5), swing(1.5, 0.5), swing(0, 1, 1), swing(0, 1, -1)]) {
    assert.ok(reachOf(of(s).flight), JSON.stringify(s));
  }
});

test('a short one lands near the net and a smash near the end', () => {
  const lands = (push: Swing['push']) => bounces(hitBall(MIDDLE, swing(0, 1, push), 1).flight)[0]!.z;
  assert.ok(lands(-1) < lands(0) && lands(0) < lands(1));
  const { flight } = hitBall(MIDDLE, swing(0, 1, -1), 1);
  assert.ok(bounces(flight).length > 1 && bounces(flight)[1]!.z < P.length, 'it dies on the table');
});

test('a faster paddle than the limit gives no advantage', () => {
  assert.deepEqual(hitBall(MIDDLE, swing(0, 4), 1), hitBall(MIDDLE, swing(0, 400), 1));
  assert.deepEqual(hitBall(MIDDLE, swing(0, 1, 0, 1), 1), hitBall(MIDDLE, swing(0, 1, 0, 50), 1));
});

test('the help is the one of the prototype: 78% of random gestures are good', () => {
  const pick = random(11);
  let good = 0;
  for (let i = 0; i < 4000; i++) {
    const angle = pick(0, 2 * Math.PI);
    const speed = pick(0, 4);
    const from = { x: pick(-0.6, 0.6), y: pick(0.08, 0.6), z: pick(-0.3, 0.2) };
    if (reachOf(hitBall(from, swing(Math.cos(angle) * speed, Math.sin(angle) * speed), 1).flight)) good++;
  }
  assert.ok(Math.abs(good / 4000 - 0.78) < 0.04, String(good / 4000));
});

test('a hit fits in 1 KB and is quick to work out', () => {
  let biggest = 0;
  const hits = [...manyHits(2000)];
  const start = performance.now();
  const flights = hits.map((h) => hitBall(h.from, h.swing, h.pace).flight);
  const each = (performance.now() - start) / hits.length;
  for (const flight of flights) biggest = Math.max(biggest, JSON.stringify(flight).length);
  assert.ok(biggest < 1024, `${biggest} bytes`);
  assert.ok(each < 1, `${each} ms`);
});
