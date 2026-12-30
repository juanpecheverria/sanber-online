import { SETTINGS } from '../settings.ts';

/**
 * Pool physics, in metres and seconds. x grows to the right and y downwards, as on the screen.
 * The table goes from (0, 0) to (length, width), measured between cushions.
 */
export interface Point { x: number; y: number }
/** By ball number: 0 is the cue ball. Null when it is not on the table. */
export type Balls = (Point | null)[];
/** `power` from 0 to 1. `spin` is where the tip hits, in radii from the centre: x to the right of the shooter, y up. */
export interface Shot { angle: number; power: number; spin: Point }
/** `at` is in ms since the shot. */
export type ShotEvent =
  | { at: number; type: 'cue_hit'; speed: number }
  | { at: number; type: 'ball_hit'; ball: number; other: number; speed: number }
  | { at: number; type: 'rail_hit'; ball: number; speed: number }
  | { at: number; type: 'pocket'; ball: number; pocket: number };
/** [ms, x, y, wx, wy, wz]. The last three are how it turns, in rad/s, with z towards whoever looks: only to draw it. */
export type Keyframe = [number, number, number, number, number, number];
export interface ShotOutcome {
  /** Without the contacts too soft to be heard. Use `firstHit` for the rules. */
  events: ShotEvent[];
  /** By ball, one each time its path stops being a straight line. Empty if it never moved. */
  keyframes: Keyframe[][];
  balls: Balls;
  /** First ball touched by the cue ball. */
  firstHit: number | null;
  durationMs: number;
}
export type PoolTable = typeof SETTINGS.pool.physics;

export interface Body {
  id: number; x: number; y: number; vx: number; vy: number;
  /** Angular velocity. Rolling means wx = -vy / R and wy = vx / R. */
  wx: number; wy: number; wz: number;
  on: boolean; sliding: boolean; keyAt: number;
}
/** Two balls that touch. (nx, ny) goes from a to b. */
interface Contact { a: Body; b: Body; nx: number; ny: number; squeeze: number; push: number; total: number }
interface Hit { time: number; a: Body | null; b: Body | null; nx: number; ny: number }

const G = 9.81;
/** Slower than this, two balls that touch are not hitting each other. */
const TOUCHING = 1e-6;
/** Far more contacts than any real step has. Reaching it only delays the balls until the next step. */
const MAX_HITS_PER_STEP = 1000;
/** For balls that touch: a contact lasts about 2.2, so some 45 steps. */
const SPRING_STEP = 0.05;
const SPRING_STEPS = 5000;

const round = (value: number, digits: number) => Math.round(value * digits) / digits;

export function pockets({ length: L, width: W, corner, side }: PoolTable = SETTINGS.pool.physics): (Point & { radius: number })[] {
  return [
    { x: 0, y: 0, radius: corner.radius }, { x: L / 2, y: -side.depth, radius: side.radius }, { x: L, y: 0, radius: corner.radius },
    { x: 0, y: W, radius: corner.radius }, { x: L / 2, y: W + side.depth, radius: side.radius }, { x: L, y: W, radius: corner.radius },
  ];
}

/** Where the cushions end, at both sides of each pocket. */
export function cushionTips({ length: L, width: W, corner, side }: PoolTable = SETTINGS.pool.physics): Point[] {
  const along = [corner.mouth, L / 2 - side.mouth, L / 2 + side.mouth, L - corner.mouth];
  return [
    ...[0, W].flatMap((y) => along.map((x) => ({ x, y }))),
    ...[0, L].flatMap((x) => [corner.mouth, W - corner.mouth].map((y) => ({ x, y }))),
  ];
}

/** The 15 places of the triangle, from the apex. */
export function rackSpots(table: PoolTable = SETTINGS.pool.physics): Point[] {
  const gap = 2 * table.radius + table.rackGap;
  const spots: Point[] = [];
  for (let row = 0; row < 5; row++) {
    for (let i = 0; i <= row; i++) {
      spots.push({ x: table.length * 0.75 + row * gap * Math.sqrt(0.75), y: table.width / 2 + (i - row / 2) * gap });
    }
  }
  return spots;
}

export interface ShotOptions {
  table?: PoolTable;
  /** Off, there are no keyframes: for trying many shots. */
  record?: boolean;
  /** For tests: sees every ball after every step. */
  watch?: (bodies: readonly Readonly<Body>[]) => void;
}

/** Plays a whole shot. Pure and deterministic. */
export function simulateShot(start: Balls, shot: Shot, { table = SETTINGS.pool.physics, record = true, watch }: ShotOptions = {}): ShotOutcome {
  const { length: L, width: W, radius: R, stepMs } = table;
  const dt = stepMs / 1000;
  const slide = table.slideFriction * G * dt;
  const roll = table.rollFriction * G * dt;
  const spinLoss = table.spinLoss * dt;
  // Between keyframes the client draws a straight line at constant speed: its error is a * t^2 / 8.
  const slideKey = Math.sqrt((8 * table.keyframeError) / (table.slideFriction * G));
  const rollKey = Math.sqrt((8 * table.keyframeError) / (table.rollFriction * G));
  const holes = pockets(table);
  const tips = cushionTips(table);
  const events: ShotEvent[] = [];
  const keyframes: ShotOutcome['keyframes'] = start.map(() => []);
  const bodies: Body[] = start.flatMap((p, id) =>
    (p ? [{ id, x: p.x, y: p.y, vx: 0, vy: 0, wx: 0, wy: 0, wz: 0, on: true, sliding: false, keyAt: Infinity }] : []));
  let firstHit: number | null = null;
  let now = 0;

  const isMoving = (b: Body) => b.vx !== 0 || b.vy !== 0 || b.wx !== 0 || b.wy !== 0;
  const ms = () => Math.round(now * 1000);
  const key = (b: Body) => {
    b.keyAt = now + (b.sliding ? slideKey : rollKey);
    if (!record) return;
    const list = keyframes[b.id]!;
    if (list.at(-1)?.[0] === ms()) list.pop();
    // Adding 0 turns -0 into 0.
    list.push([ms(), round(b.x, 1e4), round(b.y, 1e4), round(b.wx, 1) + 0, round(b.wy, 1) + 0, round(b.wz, 1) + 0]);
  };

  const cue = bodies.find((b) => b.id === 0);
  if (!cue) throw new Error('A shot needs the cue ball');
  const speed = shot.power * table.maxSpeed;
  const dx = Math.cos(shot.angle);
  const dy = Math.sin(shot.angle);
  const turn = (2.5 * speed) / R;
  cue.vx = speed * dx;
  cue.vy = speed * dy;
  cue.wx = -dy * turn * shot.spin.y;
  cue.wy = dx * turn * shot.spin.y;
  cue.wz = -turn * shot.spin.x;
  cue.sliding = true;
  events.push({ at: 0, type: 'cue_hit', speed: round(speed, 100) });
  key(cue);

  /** Friction with the cloth during one step. */
  function rub(b: Body): void {
    b.wz = Math.abs(b.wz) <= spinLoss ? 0 : b.wz - Math.sign(b.wz) * spinLoss;
    if (!isMoving(b)) return;
    // Speed of the point that touches the cloth: zero when it rolls.
    const ux = b.vx - R * b.wy;
    const uy = b.vy + R * b.wx;
    const u = Math.sqrt(ux * ux + uy * uy);
    if (u > 3.5 * slide) {
      const ax = (-slide * ux) / u;
      const ay = (-slide * uy) / u;
      b.vx += ax;
      b.vy += ay;
      b.wx += (2.5 * ay) / R;
      b.wy -= (2.5 * ax) / R;
      b.sliding = true;
      return;
    }
    const wasSliding = b.sliding;
    b.sliding = false;
    b.vx -= ux / 3.5;
    b.vy -= uy / 3.5;
    const v = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
    const keep = v > roll ? 1 - roll / v : 0;
    b.vx *= keep;
    b.vy *= keep;
    b.wx = -b.vy / R;
    b.wy = b.vx / R;
    if (keep === 0) {
      b.vx = b.vy = b.wx = b.wy = 0;
      b.wz = 0;
    }
    if (wasSliding || keep === 0) key(b);
  }

  /** When a point at (x, y) from something, moving at (vx, vy), gets at `reach` from it. */
  function meet(x: number, y: number, vx: number, vy: number, reach: number): number {
    const towards = -(x * vx + y * vy);
    if (towards <= TOUCHING * reach) return Infinity;
    const c = x * x + y * y - reach * reach;
    if (c <= 0) return 0;
    const root = towards * towards - (vx * vx + vy * vy) * c;
    return root < 0 ? Infinity : c / (towards + Math.sqrt(root));
  }

  const onLongCushion = (x: number) =>
    (x >= table.corner.mouth && x <= L / 2 - table.side.mouth) || (x >= L / 2 + table.side.mouth && x <= L - table.corner.mouth);
  const onShortCushion = (y: number) => y >= table.corner.mouth && y <= W - table.corner.mouth;

  /** The first contact in the next `left` seconds. */
  function nextHit(left: number, hit: Hit): boolean {
    hit.time = left;
    hit.a = hit.b = null;
    let fastest = 0;
    for (const b of bodies) if (b.on) fastest = Math.max(fastest, Math.abs(b.vx), Math.abs(b.vy));
    const near = 2 * R + 2 * fastest * left;
    const edge = R + fastest * left;
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i]!;
      if (!a.on) continue;
      const still = a.vx === 0 && a.vy === 0;
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j]!;
        if (!b.on || (still && b.vx === 0 && b.vy === 0)) continue;
        const x = b.x - a.x;
        const y = b.y - a.y;
        if (x > near || x < -near || y > near || y < -near) continue;
        const time = meet(x, y, b.vx - a.vx, b.vy - a.vy, 2 * R);
        if (time < hit.time) { hit.time = time; hit.a = a; hit.b = b; }
      }
      if (still || (a.x > edge && a.x < L - edge && a.y > edge && a.y < W - edge)) continue;
      const rail = (time: number, nx: number, ny: number) => {
        if (time < hit.time) { hit.time = time; hit.a = a; hit.b = null; hit.nx = nx; hit.ny = ny; }
      };
      if (Math.abs(a.vx) > TOUCHING) {
        const time = Math.max(0, (a.vx < 0 ? a.x - R : L - R - a.x) / Math.abs(a.vx));
        if (onShortCushion(a.y + a.vy * time)) rail(time, a.vx < 0 ? 1 : -1, 0);
      }
      if (Math.abs(a.vy) > TOUCHING) {
        const time = Math.max(0, (a.vy < 0 ? a.y - R : W - R - a.y) / Math.abs(a.vy));
        if (onLongCushion(a.x + a.vx * time)) rail(time, 0, a.vy < 0 ? 1 : -1);
      }
      for (const tip of tips) {
        const x = a.x - tip.x;
        const y = a.y - tip.y;
        const time = meet(x, y, a.vx, a.vy, R);
        if (time >= hit.time) continue;
        const nx = x + a.vx * time;
        const ny = y + a.vy * time;
        const size = Math.sqrt(nx * nx + ny * ny);
        rail(time, nx / size, ny / size);
      }
    }
    return hit.a !== null;
  }

  const closingOf = ({ a, b, nx, ny }: Contact) => (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;

  /** Every pair that touches, directly or through others, starting with the two that just met. */
  function touching(a: Body, b: Body): Contact[] {
    const group = [a, b];
    const contacts: Contact[] = [];
    for (let i = 0; i < group.length; i++) {
      const one = group[i]!;
      for (const other of bodies) {
        if (other === one || !other.on) continue;
        const x = other.x - one.x;
        const y = other.y - one.y;
        const size = Math.sqrt(x * x + y * y);
        if (size > 2 * R + table.touchGap) continue;
        const at = group.indexOf(other);
        if (at === -1) group.push(other);
        // Only once: when seen from the one that came first.
        if (at === -1 || at > i) contacts.push({ a: one, b: other, nx: x / size, ny: y / size, squeeze: 0, push: 0, total: 0 });
      }
    }
    return contacts;
  }

  /**
   * One after the other, the hits on a rack would all go down a single row. Here every contact is a spring and they
   * push at the same time. Mass and stiffness are 1: only the speeds matter, so nothing moves meanwhile.
   */
  function hitTogether(contacts: Contact[]): void {
    const log = Math.log(table.ballBounce);
    const damping = (-log / Math.sqrt(Math.PI ** 2 + log * log)) * Math.SQRT2;
    for (let i = 0; i < SPRING_STEPS; i++) {
      let busy = false;
      for (const c of contacts) {
        const closing = closingOf(c);
        c.squeeze = Math.max(0, c.squeeze + closing * SPRING_STEP);
        if (c.squeeze > 0) busy = true;
        c.push = c.squeeze > 0 ? Math.max(0, c.squeeze + damping * closing) * SPRING_STEP : 0;
      }
      if (!busy) return;
      for (const c of contacts) shove(c, c.push);
    }
  }

  function shove(c: Contact, push: number): void {
    c.total += push;
    c.a.vx -= push * c.nx;
    c.a.vy -= push * c.ny;
    c.b.vx += push * c.nx;
    c.b.vy += push * c.ny;
  }

  function hitBall(a: Body, b: Body): void {
    const contacts = touching(a, b);
    if (contacts.length === 1) shove(contacts[0]!, (closingOf(contacts[0]!) * (1 + table.ballBounce)) / 2);
    else hitTogether(contacts);
    if (firstHit === null && a.id === 0) firstHit = b.id;
    for (const c of contacts) {
      if (c.total === 0) continue;
      const speed = (2 * c.total) / (1 + table.ballBounce);
      if (speed >= table.quietSpeed) events.push({ at: ms(), type: 'ball_hit', ball: c.a.id, other: c.b.id, speed: round(speed, 100) });
      for (const ball of [c.a, c.b]) {
        ball.sliding = true;
        key(ball);
      }
    }
  }

  /** (nx, ny) points from the cushion to the ball. */
  function hitRail(b: Body, nx: number, ny: number): void {
    const closing = -(b.vx * nx + b.vy * ny);
    const push = closing * (1 + table.railBounce);
    // Side spin: the cushion grabs the ball and pushes it along.
    const tx = -ny;
    const ty = nx;
    const grip = b.vx * tx + b.vy * ty - R * b.wz;
    const along = -Math.sign(grip) * Math.min(table.railFriction * push, Math.abs(grip) / 3.5);
    b.vx += push * nx + along * tx;
    b.vy += push * ny + along * ty;
    b.wz -= (2.5 * along) / R;
    // The cushion is above the centre, so it stops the roll towards it.
    const towards = b.wx * tx + b.wy * ty;
    b.wx -= towards * tx;
    b.wy -= towards * ty;
    if (closing >= table.quietSpeed) events.push({ at: ms(), type: 'rail_hit', ball: b.id, speed: round(closing, 100) });
    b.sliding = true;
    key(b);
  }

  function fall(b: Body): void {
    if (b.x > 0.1 && b.x < L - 0.1 && b.y > 0.1 && b.y < W - 0.1) return;
    let best = 0;
    let bestAway = Infinity;
    for (let i = 0; i < holes.length; i++) {
      const hole = holes[i]!;
      const away = Math.sqrt((b.x - hole.x) ** 2 + (b.y - hole.y) ** 2) - hole.radius;
      if (away < bestAway) { best = i; bestAway = away; }
    }
    // Past the cushion line there is only a pocket.
    if (bestAway > 0 && b.x >= 0 && b.x <= L && b.y >= 0 && b.y <= W) return;
    key(b);
    b.on = false;
    events.push({ at: ms(), type: 'pocket', ball: b.id, pocket: best });
  }

  const hit: Hit = { time: 0, a: null, b: null, nx: 0, ny: 0 };
  for (let step = 1; bodies.some((b) => b.on && isMoving(b)); step++) {
    if (now >= table.maxSeconds) break;
    for (const b of bodies) if (b.on) rub(b);
    const end = step * dt;
    for (let hits = 0; hits < MAX_HITS_PER_STEP; hits++) {
      const found = nextHit(end - now, hit);
      for (const b of bodies) {
        if (!b.on || (b.vx === 0 && b.vy === 0)) continue;
        b.x += b.vx * hit.time;
        b.y += b.vy * hit.time;
      }
      now = found ? now + hit.time : end;
      if (!found) break;
      if (hit.b) hitBall(hit.a!, hit.b);
      else hitRail(hit.a!, hit.nx, hit.ny);
    }
    now = end;
    for (const b of bodies) {
      if (!b.on || !isMoving(b)) continue;
      fall(b);
      if (b.on && now >= b.keyAt) key(b);
    }
    watch?.(bodies);
  }
  for (const b of bodies) if (b.on && isMoving(b)) key(b);

  const balls: Balls = start.map(() => null);
  for (const b of bodies) if (b.on) balls[b.id] = { x: b.x, y: b.y };
  return { events, keyframes, balls, firstHit, durationMs: ms() };
}
