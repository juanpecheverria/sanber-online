import { SETTINGS } from '../settings.ts';
import { other, type GameEvent, type GameMode, type Gear, type Seat } from './mode.ts';
import { thinkPool } from './pool-bot.ts';
import { pockets, rackSpots, simulateShot, type Balls, type Point, type PoolTable, type Shot, type ShotOutcome } from './pool-physics.ts';
import { nextRandom } from './random.ts';

export type Group = 'solids' | 'stripes';
export type Foul = 'scratch' | 'no_hit' | 'wrong_ball' | 'timeout';
export type PoolAction = ({ type: 'shot' } & Shot) | ({ type: 'place_cue' } & Point);
export type TableId = keyof typeof SETTINGS.pool.tables;
export type CueId = keyof typeof SETTINGS.pool.cues;
export interface PoolState {
  table: TableId;
  /** By seat. */
  cues: [CueId, CueId];
  balls: Balls;
  turn: Seat;
  /** Null while the table is open. */
  groups: [Group, Group] | null;
  /** Nobody has shot yet. */
  breaking: boolean;
  ballInHand: boolean;
  /** In a row, by player. */
  timeouts: [number, number];
  /** When the balls stop and the clock starts. */
  turnStartsAt: number;
  turnEndsAt: number;
  over: { winner: Seat; reason: string } | null;
}
export interface PoolView {
  table: TableId;
  cues: [CueId, CueId];
  turn: Seat;
  balls: Balls;
  groups: [Group, Group] | null;
  breaking: boolean;
  ball_in_hand: boolean;
  timeouts: [number, number];
  turn_starts_at: number;
  turn_ends_at: number;
}
/** What a shot means. */
export interface Verdict {
  foul: Foul | null;
  groups: PoolState['groups'];
  /** The same player shoots again. */
  again: boolean;
  /** The 8 went in on the break: it comes back. */
  respotEight: boolean;
  over: PoolState['over'];
}

const EIGHT = 8;
const groupOf = (ball: number): Group | null => (ball === 0 || ball === EIGHT ? null : ball < EIGHT ? 'solids' : 'stripes');
const pair = (seat: Seat, group: Group): [Group, Group] => {
  const rival = group === 'solids' ? 'stripes' : 'solids';
  return seat === 0 ? [group, rival] : [rival, group];
};
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const hasKeys = (value: unknown, count: number): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === count;

/** The balls this player can touch first. */
export function targets({ balls, groups }: Pick<PoolState, 'balls' | 'groups'>, seat: Seat): number[] {
  const left = balls.flatMap((ball, id) => (ball && id !== 0 ? [id] : []));
  if (!groups) return left.filter((id) => id !== EIGHT);
  const own = left.filter((id) => groupOf(id) === groups[seat]);
  return own.length ? own : left.filter((id) => id === EIGHT);
}

/** Applies the rules to what happened. `pocketed` is in the order they fell. */
export function judge(state: Pick<PoolState, 'balls' | 'groups' | 'turn' | 'breaking'>, { firstHit, pocketed }: { firstHit: number | null; pocketed: number[] }): Verdict {
  const { turn, breaking } = state;
  const allowed = targets(state, turn);
  const foul: Foul | null = pocketed.includes(0) ? 'scratch'
    : firstHit === null ? 'no_hit'
    : allowed.includes(firstHit) ? null
    : 'wrong_ball';
  const eightFell = pocketed.includes(EIGHT);
  if (eightFell && !breaking) {
    // What counts is the table before the shot: the last own ball and the 8 together lose.
    const onEight = state.groups !== null && allowed.includes(EIGHT);
    const over = foul ? { winner: other(turn), reason: 'eight_foul' }
      : onEight ? { winner: turn, reason: 'eight' }
      : { winner: other(turn), reason: 'eight_early' };
    return { foul, groups: state.groups, again: false, respotEight: false, over };
  }
  const first = pocketed.map(groupOf).find((group) => group !== null);
  const groups = state.groups ?? (first && !foul ? pair(turn, first) : null);
  const again = !foul && groups !== null && pocketed.some((id) => groupOf(id) === groups[turn]);
  return { foul, groups, again, respotEight: eightFell, over: null };
}

const TABLES = SETTINGS.pool.tables;
const CUES = SETTINGS.pool.cues;
const FIRST_TABLE: TableId = 'back';
const FIRST_CUE: CueId = 'bar';
const MAX_TIP = Math.max(...Object.values(CUES).map((cue) => cue.maxTip));

/** The measures of a table, and the strength of who shoots. */
export function measures(id: TableId, cue: CueId = FIRST_CUE): PoolTable {
  const { physics } = SETTINGS.pool;
  const { pockets: size, rollFriction } = TABLES[id];
  const { side } = physics;
  return {
    ...physics, rollFriction, maxSpeed: CUES[cue].maxSpeed,
    corner: { mouth: physics.corner.mouth * size, radius: physics.corner.radius * size },
    side: { ...side, mouth: side.mouth * size, radius: Math.min(side.radius * size, side.depth + physics.radius - side.clear) },
  };
}

/** The same on every table. */
const table = SETTINGS.pool.physics;
const headSpot: Point = { x: table.length / 4, y: table.width / 2 };
const footSpot: Point = rackSpots()[0]!;
/** Below any visible distance: lets a ball touch another or a cushion. */
const SLACK = 1e-6;

/** On the cloth, not over a pocket nor over another ball. The cue ball itself does not count. */
export function isFree(on: PoolTable, balls: Balls, { x, y }: Point, moving = 0): boolean {
  const { length, width, radius } = on;
  return x >= radius - SLACK && x <= length - radius + SLACK && y >= radius - SLACK && y <= width - radius + SLACK
    && pockets(on).every((p) => Math.hypot(p.x - x, p.y - y) > p.radius)
    && balls.every((b, id) => !b || id === moving || Math.hypot(b.x - x, b.y - y) >= 2 * radius - SLACK);
}

/** The free place closest to the spot, first towards its cushion and then away from it. */
export function freeSpot(on: PoolTable, balls: Balls, spot: Point, towards: 1 | -1, moving: number): Point {
  for (const way of [towards, -towards]) {
    for (let mm = 0; mm < on.length * 1000; mm++) {
      const place = { x: spot.x + (way * mm) / 1000, y: spot.y };
      if (isFree(on, balls, place, moving)) return place;
    }
  }
  throw new Error('There is always a free place: 15 balls do not fill the middle of the table');
}

/** The 8 in the middle, one of each group in the back corners, and the rest at random. */
export function rack(seed: number): Balls {
  let state = seed;
  const take = (from: number[]): number => {
    const next = nextRandom(state);
    state = next.state;
    return from.splice(Math.floor(next.value * from.length), 1)[0]!;
  };
  const solids = [1, 2, 3, 4, 5, 6, 7];
  const stripes = [9, 10, 11, 12, 13, 14, 15];
  const corners = [take(solids), take(stripes)];
  const left = take(corners);
  const right = corners[0]!;
  const rest = [...solids, ...stripes];
  const balls: Balls = Array.from({ length: 16 }, () => null);
  balls[0] = { ...headSpot };
  for (const [place, spot] of rackSpots().entries()) {
    const id = place === 4 ? EIGHT : place === 10 ? left : place === 14 ? right : take(rest);
    balls[id] = spot;
  }
  return balls;
}

/** What the clients need to play the shot back. */
const shotEvent = (seat: Seat, { events, keyframes, durationMs }: ShotOutcome): GameEvent =>
  ({ type: 'shot', seat, duration_ms: durationMs, keyframes, events });

export function poolMode(rules = SETTINGS.pool): GameMode<PoolState, PoolAction, PoolView> {
  const passTurn = (state: PoolState, at: number, foul: boolean): PoolState => ({
    ...state, turn: other(state.turn), ballInHand: foul, turnStartsAt: at, turnEndsAt: at + rules.turnMs,
  });

  function shoot(state: PoolState, shot: Shot, now: number): { state: PoolState; events: GameEvent[] } {
    const seat = state.turn;
    const on = measures(state.table, state.cues[seat]);
    const outcome = simulateShot(state.balls, shot, { table: on });
    const pocketed = outcome.events.flatMap((e) => (e.type === 'pocket' ? [e.ball] : []));
    const verdict = judge(state, { firstHit: outcome.firstHit, pocketed });
    const events: GameEvent[] = [shotEvent(seat, outcome)];
    const balls = [...outcome.balls];
    if (verdict.respotEight) {
      balls[EIGHT] = freeSpot(on, balls, footSpot, 1, EIGHT);
      events.push({ type: 'respot', ball: EIGHT });
    }
    // There is always a cue ball, so whoever has it in hand can also just shoot.
    balls[0] ??= freeSpot(on, balls, headSpot, -1, 0);
    if (verdict.foul) events.push({ type: 'foul', seat, reason: verdict.foul });
    const startsAt = now + outcome.durationMs;
    const next: PoolState = {
      ...state, balls, groups: verdict.groups, breaking: false, ballInHand: false, over: verdict.over,
      timeouts: seat === 0 ? [0, state.timeouts[1]] : [state.timeouts[0], 0],
      turnStartsAt: startsAt, turnEndsAt: startsAt + rules.turnMs,
    };
    return { state: verdict.again || verdict.over ? next : passTurn(next, startsAt, verdict.foul !== null), events };
  }

  return {
    graceMs: rules.graceMs,
    pauseWhenHidden: false,
    gear: {
      first: { table: FIRST_TABLE, tool: FIRST_CUE } satisfies Gear,
      isOpen: ({ table: id, tool }, wins) =>
        Object.hasOwn(TABLES, id) && Object.hasOwn(CUES, tool) && wins >= TABLES[id as TableId].wins && wins >= CUES[tool as CueId].wins,
      easier(a, b) {
        const order = Object.keys(TABLES);
        return order.indexOf(a) < order.indexOf(b) ? a : b;
      },
    },
    init: ({ seed, starter, setup }) => ({
      table: (setup?.table ?? FIRST_TABLE) as TableId, cues: (setup?.tools ?? [FIRST_CUE, FIRST_CUE]) as [CueId, CueId],
      balls: rack(seed), turn: starter, groups: null, breaking: true, ballInHand: false, timeouts: [0, 0],
      turnStartsAt: 0, turnEndsAt: rules.turnMs, over: null,
    }),
    parseAction(raw) {
      if (hasKeys(raw, 4) && raw['type'] === 'shot') {
        const { angle, power, spin } = raw;
        if (!finite(angle) || !finite(power) || power <= 0 || power > 1) return null;
        if (!hasKeys(spin, 2) || !finite(spin['x']) || !finite(spin['y'])) return null;
        const { x, y } = spin;
        return Math.hypot(x, y) <= MAX_TIP + SLACK ? { type: 'shot', angle, power, spin: { x, y } } : null;
      }
      if (hasKeys(raw, 3) && raw['type'] === 'place_cue') {
        const { x, y } = raw;
        return finite(x) && finite(y) ? { type: 'place_cue', x, y } : null;
      }
      return null;
    },
    onAction(state, player, action, now) {
      if (state.over) return { error: 'INVALID_ACTION' };
      if (player !== state.turn) return { error: 'NOT_YOUR_TURN' };
      // The balls are still rolling.
      if (now < state.turnStartsAt) return { error: 'INVALID_ACTION' };
      if (action.type === 'shot') {
        const { x, y } = action.spin;
        return Math.hypot(x, y) <= CUES[state.cues[player]].maxTip + SLACK ? shoot(state, action, now) : { error: 'INVALID_ACTION' };
      }
      const place = { x: action.x, y: action.y };
      if (!state.ballInHand || !isFree(measures(state.table), state.balls, place)) return { error: 'INVALID_ACTION' };
      return { state: { ...state, balls: state.balls.with(0, place) }, events: [{ type: 'place_cue', seat: player }] };
    },
    tick(state, now) {
      if (now < state.turnEndsAt || state.over) return { state, events: [] };
      const seat = state.turn;
      const count = state.timeouts[seat] + 1;
      const next = passTurn(state, now, true);
      next.timeouts = seat === 0 ? [count, state.timeouts[1]] : [state.timeouts[0], count];
      if (count >= rules.maxTimeouts) next.over = { winner: other(seat), reason: 'timeouts' };
      return { state: next, events: [{ type: 'foul', seat, reason: 'timeout' }] };
    },
    viewFor: ({ table: id, cues, turn, balls, groups, breaking, ballInHand, timeouts, turnStartsAt, turnEndsAt }) => ({
      table: id, cues, turn, balls, groups, breaking, ball_in_hand: ballInHand, timeouts, turn_starts_at: turnStartsAt, turn_ends_at: turnEndsAt,
    }),
    bot: {
      levels: rules.bot.levels.length,
      delayMs: rules.bot.delayMs,
      canAct: (view, seat, now) => view.turn === seat && now >= view.turn_starts_at,
      think: thinkPool,
    },
    hasStarted: (state) => !state.breaking,
    result: (state) => state.over,
  };
}
