import { SETTINGS } from '../settings.ts';

/**
 * Ping Pong physics, in metres and seconds, as seen by whoever hits.
 * x grows to their right, y up from the table and z away from them: the table goes from z = 0 to z = length.
 */
export interface Vec { x: number; y: number; z: number }
/** `top` from -1 (slice) to 1 (topspin). `side` from -1 (curves to the left of whoever hits) to 1 (to the right). */
export interface Spin { top: number; side: number }
export interface Swing {
  /** Speed of the paddle, in screen widths per second: x to the right, y up. */
  x: number; y: number;
  /** Where the ball touched the paddle, from -1 (left edge) to 1. */
  offset: number;
  /** -1 drops it short, 1 smashes it. */
  push: -1 | 0 | 1;
}
export type ShotKind = 'block' | 'normal' | 'short' | 'smash';
/**
 * [ms, x, y, z, vx, vy, vz, ax, ay]. From `ms` until the next one, the ball follows an exact parabola,
 * so whoever draws it has nothing to simulate.
 */
export type Stretch = [number, number, number, number, number, number, number, number, number];
/** `at` is in ms since the hit. A `net` with `stopped` did not go over. */
export type FlightEvent =
  | { at: number; type: 'bounce'; x: number; z: number }
  | { at: number; type: 'net'; stopped: boolean }
  | { at: number; type: 'floor' };
export interface Flight { stretches: Stretch[]; events: FlightEvent[]; durationMs: number }
/** When the other player can hit it, in ms since the hit. */
export interface Reach {
  from: number;
  /** When it gets to where a paddle waits for it. */
  arrives: number;
  until: number;
}
export interface Shot { flight: Flight; spin: Spin; power: number; kind: ShotKind }

const P = SETTINGS.pingpong.physics;
const NET_Z = P.length / 2;
/** Two events closer than this are the same one. */
const INSTANT = 1e-9;

const round = (value: number, digits: number) => Math.round(value * digits) / digits;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const mix = (from: number, to: number, share: number) => from + (to - from) * share;

const accelerationOf = (spin: Spin) => ({ x: spin.side * P.sideAcceleration, y: -P.gravity * (1 + spin.top * P.topGravity) });
const onTable = (x: number, z: number) => Math.abs(x) <= P.width / 2 && z >= 0 && z <= P.length;

/** Seconds until something at height `y` falls to `level`, or Infinity if it is already below and never comes back. */
function fallTime(y: number, vy: number, ay: number, level: number): number {
  const inside = vy * vy - 2 * ay * (y - level);
  return inside < 0 ? Infinity : (-vy - Math.sqrt(inside)) / ay;
}

/** From a launch until the ball is on the floor, or has bounced too many times to matter. */
export function fly(from: Vec, velocity: Vec, spinAtStart: Spin): Flight {
  let { x, y, z } = from;
  let { x: vx, y: vy, z: vz } = velocity;
  let spin = spinAtStart;
  let seconds = 0;
  let bounces = 0;
  const stretches: Stretch[] = [];
  const events: FlightEvent[] = [];
  for (;;) {
    const a = accelerationOf(spin);
    stretches.push([round(seconds * 1000, 100), ...[x, y, z, vx, vy, vz, a.x, a.y].map((n) => round(n, 1e5))] as Stretch);
    if (bounces >= P.maxBounces) break;
    const move = (t: number) => {
      x += vx * t + 0.5 * a.x * t * t;
      y += vy * t + 0.5 * a.y * t * t;
      z += vz * t;
      vx += a.x * t;
      vy += a.y * t;
      seconds += t;
    };
    const at = () => round(seconds * 1000, 100);

    const table = fallTime(y, vy, a.y, 0);
    const lands = table > INSTANT && table < Infinity && onTable(x + vx * table + 0.5 * a.x * table * table, z + vz * table);
    const floor = fallTime(y, vy, a.y, P.floor);
    const net = vz === 0 ? Infinity : (NET_Z - z) / vz;
    if (net > INSTANT && net < (lands ? table : floor)) {
      const height = y + vy * net + 0.5 * a.y * net * net;
      const side = Math.abs(x + vx * net + 0.5 * a.x * net * net);
      if (height > 0 && height < P.netHeight + P.radius && side < P.width / 2 + P.netOverhang) {
        move(net);
        z = NET_Z;
        const stopped = height < P.netHeight;
        events.push({ at: at(), type: 'net', stopped });
        if (stopped) [vx, vy, vz] = [vx * 0.2, 0, vz * -P.netRebound];
        else [vx, vy, vz] = [vx * P.netGraze, Math.max(vy, P.netHop), vz * P.netGraze];
        spin = { top: 0, side: 0 };
        continue;
      }
    }
    if (!lands) {
      move(floor);
      events.push({ at: at(), type: 'floor' });
      break;
    }
    move(table);
    y = 0;
    bounces++;
    events.push({ at: at(), type: 'bounce', x: round(x, 1e5), z: round(z, 1e5) });
    // Topspin kicks forward, slice brakes, and side spin keeps pulling sideways.
    vy = -vy * P.bounce * (1 + P.sliceBounce * Math.min(spin.top, 0));
    vz *= 1 + (spin.top > 0 ? P.topKick : P.sliceBrake) * spin.top;
    vx += spin.side * P.sideKick;
    spin = { top: spin.top * P.spinKept, side: spin.side * P.spinKept };
  }
  return { stretches, events, durationMs: round(seconds * 1000, 100) };
}

/** Where the ball is, `ms` after the hit. */
export function ballAt(flight: Flight, ms: number): Vec {
  const time = clamp(ms, 0, flight.durationMs);
  const [at, x, y, z, vx, vy, vz, ax, ay] = flight.stretches.findLast((s) => s[0] <= time)!;
  const t = (time - at) / 1000;
  return { x: x + vx * t + 0.5 * ax * t * t, y: y + vy * t + 0.5 * ay * t * t, z: z + vz * t };
}

/** Null when the shot is a fault: the other player has nothing to return. */
export function reachOf(flight: Flight): Reach | null {
  const first = flight.events.find((e) => e.type !== 'net' || e.stopped);
  if (first?.type !== 'bounce' || first.z <= NET_Z) return null;
  const [at, , y, z, , vy, vz, , ay] = flight.stretches.find((s) => s[0] >= first.at)!;
  // Below the table nobody can return it. On the table, that is the second bounce.
  const falls = fallTime(y, vy, ay, 0);
  const passes = (distance: number) => (P.length - distance - z) / vz;
  const ms = (seconds: number) => round(at + Math.max(0, seconds) * 1000, 100);
  const far = vz < P.reach.slowBall ? P.reach.farSlow : P.reach.far;
  return {
    from: ms(Math.min(passes(far), falls)),
    arrives: ms(Math.min(passes(P.reach.waits), falls)),
    until: ms(Math.min(passes(P.reach.near), falls)),
  };
}

/** Each hit of the rally makes the next one faster, up to a limit. */
export const paceOf = (hits: number): number => Math.max(P.pace.fastest, 1 - P.pace.perHit * hits);

/** Velocity that lands on (x, z) after `time` seconds. */
function launch(from: Vec, x: number, z: number, time: number, spin: Spin): Vec {
  const a = accelerationOf(spin);
  return {
    x: (x - from.x) / time - 0.5 * a.x * time,
    y: -from.y / time - 0.5 * a.y * time,
    z: (z - from.z) / time,
  };
}

function netClearance(from: Vec, velocity: Vec, spin: Spin): number {
  const t = (NET_Z - from.z) / velocity.z;
  return from.y + velocity.y * t + 0.5 * accelerationOf(spin).y * t * t - P.netHeight;
}

/** Turns a gesture into a shot. The help and the limits are the same for everybody. */
export function hitBall(from: Vec, swing: Swing, pace: number): Shot {
  const length = Math.sqrt(swing.x * swing.x + swing.y * swing.y);
  const power = clamp((length - P.minSwing) / (P.fullSwing - P.minSwing), 0, 1);
  const moving = power > 0;
  const dir = moving ? { x: swing.x / length, y: swing.y / length } : { x: 0, y: 0 };
  const strength = moving ? 0.35 + 0.65 * power : 0;
  const spin: Spin = { top: dir.y * strength, side: Math.sign(dir.x) * Math.max(0, Math.abs(dir.x) - 0.45) / 0.55 * strength };
  // A soft downward gesture is also short, so touch screens do not need a button.
  const kind: ShotKind = swing.push < 0 || (swing.push === 0 && dir.y < -0.6 && power < 0.35) ? 'short'
    : swing.push > 0 ? 'smash' : moving ? 'normal' : 'block';

  let x = from.x * 0.25 + clamp(swing.offset, -1, 1) * 0.35 + (moving ? dir.x * (0.25 + 0.6 * power) : 0);
  let z = 1.95 + 1.15 * power - 0.45 * Math.max(spin.top, 0) + 0.15 * Math.max(-spin.top, 0);
  if (kind === 'short') { spin.top = -0.75; z = 1.68; }
  if (kind === 'smash') { spin.top *= 0.6; z = 2.35 + 0.3 * power; }
  x = mix(x, clamp(x, -0.66, 0.66), P.assist);
  z = mix(z, clamp(z, 1.65, 2.6), P.assist);

  let time = pace * (kind === 'short' ? 0.6 : kind === 'smash' ? mix(0.42, 0.33, power) : mix(0.7, 0.4, power) * (1 - 0.12 * spin.top));
  let velocity = launch(from, x, z, time, spin);
  for (let i = 0; i < Math.round(P.assist * 14) && netClearance(from, velocity, spin) <= 0.05; i++) {
    velocity = launch(from, x, z, time += 0.03, spin);
  }
  let flight = fly(from, velocity, spin);
  // The delay of both connections comes out of the time to react, so nobody gets less than this.
  const least = P.reactionMs * pace;
  for (let reach = reachOf(flight); reach && reach.arrives < least; reach = reachOf(flight)) {
    flight = fly(from, launch(from, x, z, time += 0.005, spin), spin);
  }
  return { flight, spin, power, kind };
}

/** The same flight, seen by the player on the other side. */
export function mirrorFlight(flight: Flight): Flight {
  return {
    ...flight,
    stretches: flight.stretches.map(([at, x, y, z, vx, vy, vz, ax, ay]) => [at, -x, y, P.length - z, -vx, vy, -vz, -ax, ay]),
    events: flight.events.map((e) => (e.type === 'bounce' ? { ...e, x: -e.x, z: P.length - e.z } : e)),
  };
}
