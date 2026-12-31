import { SETTINGS } from '../settings.ts';
import { other, type Seat } from './mode.ts';
import { isFree, judge, measures, targets, type PoolAction, type PoolView } from './pool.ts';
import { pockets, rackSpots, simulateShot, type Balls, type Point, type PoolTable, type Shot } from './pool-physics.ts';
import { nextRandom } from './random.ts';

/** A ball straight into a pocket. `margin` is how far the aim can be off, in radians, and it still goes in. */
interface Pot { angle: number; margin: number; speed: number }
interface Plan { place: Point | null; shot: Shot; score: number }

const G = 9.81;
/** Thinner than this, a cut is not worth a try. It is the cosine. */
const THINNEST_CUT = 0.2;
/** The same for a side pocket seen from the side. */
const NARROWEST_SIDE = 0.55;
/** Behind the ball, in metres, when the cue ball is in hand. */
const PLACE_AT = [0.15, 0.3];
/** How hard, against the least that gets there. */
const STRENGTHS = [1.6, 2.5, 4];
/** What each ending is worth. Only the order and the distances between them matter. */
const WORTH = { match: 100, foul: -14, again: 10, next: 8 };
/** The best ones are tried again with the mistakes this bot makes. */
const FINALISTS = 5;

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
const angleTo = (from: Point, to: Point) => Math.atan2(to.y - from.y, to.x - from.x);

/** Nothing in the way of a ball that goes from one point to the other. */
function isClear({ radius }: PoolTable, balls: Balls, from: Point, to: Point, except: number[]): boolean {
  const length = distance(from, to);
  const dx = (to.x - from.x) / length;
  const dy = (to.y - from.y) / length;
  return balls.every((ball, id) => {
    if (!ball || except.includes(id)) return true;
    const along = Math.max(0, Math.min(length, (ball.x - from.x) * dx + (ball.y - from.y) * dy));
    return Math.hypot(ball.x - from.x - along * dx, ball.y - from.y - along * dy) >= 2 * radius;
  });
}

/** Every ball and pocket with a clear way between them. `ghost` is where the cue ball has to hit from. */
function openPockets(on: PoolTable, balls: Balls, ids: number[]) {
  const { length, width, radius } = on;
  return ids.flatMap((id) => pockets(on).flatMap((pocket, i) => {
    const ball = balls[id]!;
    const isSide = i % 3 === 1;
    // A ball cannot get closer to the cushions than its radius.
    const goal = {
      x: isSide ? pocket.x : Math.max(radius, Math.min(length - radius, pocket.x)),
      y: isSide ? Math.max(0, Math.min(width, pocket.y)) : Math.max(radius, Math.min(width - radius, pocket.y)),
    };
    const way = distance(ball, goal);
    if (way < 1e-6) return [];
    const dx = (goal.x - ball.x) / way;
    const dy = (goal.y - ball.y) / way;
    const facing = isSide ? Math.abs(dy) : 1;
    if (facing < NARROWEST_SIDE || !isClear(on, balls, ball, goal, [0, id])) return [];
    const ghost = { x: ball.x - 2 * radius * dx, y: ball.y - 2 * radius * dy };
    const gap = (pocket.radius - radius / 2) * facing;
    return [{ id, way, dx, dy, ghost, gap }];
  }));
}

/** The direct shots from where the cue ball is, the easiest first. */
export function findPots(on: PoolTable, balls: Balls, ids: number[]): Pot[] {
  const cue = balls[0];
  if (!cue) return [];
  return openPockets(on, balls, ids).flatMap(({ id, way, dx, dy, ghost, gap }) => {
    const run = Math.max(distance(cue, ghost), 1e-3);
    const cut = ((ghost.x - cue.x) * dx + (ghost.y - cue.y) * dy) / run;
    if (cut < THINNEST_CUT || !isClear(on, balls, cue, ghost, [0, id])) return [];
    return [{
      angle: angleTo(cue, ghost),
      margin: (gap / way) * ((2 * on.radius * cut) / run),
      speed: Math.sqrt(2 * on.rollFriction * G * (run + way)) / cut,
    }];
  }).sort((a, b) => b.margin - a.margin);
}

/** Good places for the cue ball: right behind a ball that has a pocket in front. */
function findPlaces(on: PoolTable, balls: Balls, ids: number[]): Point[] {
  return openPockets(on, balls, ids).flatMap(({ way, dx, dy, ghost, gap }) =>
    PLACE_AT.map((back) => ({ at: { x: ghost.x - back * dx, y: ghost.y - back * dy }, margin: gap / way / back })))
    .filter(({ at }) => isFree(on, balls, at))
    .sort((a, b) => b.margin - a.margin)
    .slice(0, 3).map(({ at }) => at);
}

/**
 * What a bot does with its turn: maybe place the cue ball, and then shoot. It sees what a person sees and makes
 * mistakes when aiming. Pure, but it tries dozens of shots: it belongs in the worker.
 */
export function thinkPool(view: PoolView, seat: Seat, level: number, seed: number): PoolAction[] {
  const skill = SETTINGS.pool.bot.levels[level - 1]!;
  const on = measures(view.table, view.cues[seat]);
  const tip = SETTINGS.pool.cues[view.cues[seat]].maxTip * 0.95;
  let state = seed;
  const random = () => {
    const next = nextRandom(state);
    state = next.state;
    return next.value;
  };
  /** Most of them close to zero, and some far away. */
  const error = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const withMistakes = (shot: Shot): Shot => ({
    ...shot, angle: shot.angle + error() * skill.aimError,
    power: Math.min(1, Math.max(0.03, shot.power * (1 + error() * skill.powerError))),
  });
  const chance = (pot: Pot | undefined) => (pot ? 1 - Math.exp(-0.5 * (pot.margin / skill.aimError) ** 2) : 0);
  const with0 = (place: Point | null) => (place ? view.balls.with(0, place) : view.balls);

  function worth(place: Point | null, shot: Shot): number {
    const outcome = simulateShot(with0(place), shot, { table: on, record: false });
    const pocketed = outcome.events.flatMap((e) => (e.type === 'pocket' ? [e.ball] : []));
    const { over, foul, again, groups } = judge(view, { firstHit: outcome.firstHit, pocketed });
    if (over) return over.winner === seat ? WORTH.match : -WORTH.match;
    if (foul) return WORTH.foul;
    const next = again ? seat : other(seat);
    const hope = skill.looksAhead ? WORTH.next * chance(findPots(on, outcome.balls, targets({ balls: outcome.balls, groups }, next))[0]) : 0;
    return again ? WORTH.again + hope : -hope;
  }

  const cue = view.balls[0]!;
  if (view.breaking) return [{ type: 'shot', ...withMistakes({ angle: angleTo(cue, rackSpots()[0]!), power: 1, spin: { x: 0, y: 0 } }) }];

  const ids = targets(view, seat);
  const places = view.ball_in_hand ? [null, ...findPlaces(on, view.balls, ids)] : [null];
  const spins = skill.usesSpin ? [0, tip, -tip] : [0];
  const strengths = skill.looksAhead ? STRENGTHS : STRENGTHS.slice(1, 2);
  let plans: Plan[] = places
    .flatMap((place) => findPots(on, with0(place), ids).map((pot) => ({ place, pot })))
    .sort((a, b) => b.pot.margin - a.pot.margin)
    .slice(0, skill.options)
    .flatMap(({ place, pot }) => strengths.flatMap((strength) => spins.map((y) => ({
      place, score: 0, shot: { angle: pot.angle, power: Math.min(1, (pot.speed * strength) / on.maxSpeed), spin: { x: 0, y } },
    }))));
  for (const plan of plans) plan.score = worth(plan.place, plan.shot);
  if (!plans.some((plan) => plan.score > 0)) {
    // Nothing goes in: at least touch the right ball, straight or off a cushion.
    const straight = ids.map((id) => angleTo(cue, view.balls[id]!));
    const around = Array.from({ length: skill.escapes }, () => random() * 2 * Math.PI);
    plans.push(...[...straight, ...around].map((angle) => {
      const shot = { angle, power: 0.3 + 0.3 * random(), spin: { x: 0, y: 0 } };
      return { place: null, shot, score: worth(null, shot) };
    }));
  }
  plans = plans.sort((a, b) => b.score - a.score).slice(0, FINALISTS);
  if (skill.rehearsals) {
    for (const plan of plans) {
      let sum = 0;
      for (let i = 0; i < skill.rehearsals; i++) sum += worth(plan.place, withMistakes(plan.shot));
      plan.score = sum / skill.rehearsals;
    }
    plans.sort((a, b) => b.score - a.score);
  }
  const { place, shot } = plans[0]!;
  return [...(place ? [{ type: 'place_cue' as const, ...place }] : []), { type: 'shot', ...withMistakes(shot) }];
}
