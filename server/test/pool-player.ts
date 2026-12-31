import { targets, type PoolAction, type PoolView } from '../src/game/pool.ts';
import type { Seat } from '../src/game/mode.ts';

/** Somebody who plays without thinking: straight at any ball they can touch. `random` goes from 0 to 1. */
export function aimStraight(view: PoolView, seat: Seat, random: number): PoolAction {
  const options = targets(view, seat);
  const pick = random * options.length;
  const cue = view.balls[0]!;
  const ball = view.balls[options[Math.floor(pick)]!]!;
  return {
    type: 'shot', angle: Math.atan2(ball.y - cue.y, ball.x - cue.x),
    power: view.breaking ? 1 : 0.3 + 0.5 * (pick % 1), spin: { x: 0, y: 0 },
  };
}
