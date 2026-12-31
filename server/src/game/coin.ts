import { SETTINGS } from '../settings.ts';
import { other, type GameMode, type Seat } from './mode.ts';
import { nextRandom } from './random.ts';

export type Side = 'heads' | 'tails';
export interface CoinAction { type: 'pick'; side: Side }
export interface CoinView {
  turn: Seat;
  score: [number, number];
  timeouts: [number, number];
  turn_ends_at: number;
}
export interface CoinState {
  random: number;
  turn: Seat;
  score: [number, number];
  timeouts: [number, number];
  turnEndsAt: number;
  flips: number;
}

const addOne = (pair: [number, number], seat: Seat): [number, number] =>
  seat === 0 ? [pair[0] + 1, pair[1]] : [pair[0], pair[1] + 1];

/** Filler game: on your turn you call a side, and the server flips. */
export function coinMode(rules = SETTINGS.coin): GameMode<CoinState, CoinAction, CoinView> {
  const result: GameMode<CoinState, CoinAction, CoinView>['result'] = ({ score, timeouts }) => {
    for (const seat of [0, 1] as const) {
      if (score[seat] >= rules.winScore) return { winner: seat, reason: 'score' };
      if (timeouts[seat] >= rules.maxTimeouts) return { winner: other(seat), reason: 'timeouts' };
    }
    return null;
  };
  return {
    graceMs: rules.graceMs,
    pauseWhenHidden: false,
    init: ({ seed, starter }) => ({
      random: seed, turn: starter, score: [0, 0], timeouts: [0, 0], turnEndsAt: rules.turnMs, flips: 0,
    }),
    parseAction(raw) {
      if (typeof raw !== 'object' || raw === null || Object.keys(raw).length !== 2) return null;
      const { type, side } = raw as Record<string, unknown>;
      return type === 'pick' && (side === 'heads' || side === 'tails') ? { type, side } : null;
    },
    onAction(state, player, action, now) {
      if (result(state)) return { error: 'INVALID_ACTION' };
      if (player !== state.turn) return { error: 'NOT_YOUR_TURN' };
      const flip = nextRandom(state.random);
      const side: Side = flip.value < 0.5 ? 'heads' : 'tails';
      const hit = side === action.side;
      return {
        state: {
          ...state,
          random: flip.state,
          turn: other(player),
          score: hit ? addOne(state.score, player) : state.score,
          turnEndsAt: now + rules.turnMs,
          flips: state.flips + 1,
        },
        events: [{ type: 'flip', seat: player, picked: action.side, side, hit }],
      };
    },
    tick(state, now) {
      if (now < state.turnEndsAt || result(state)) return { state, events: [] };
      return {
        state: {
          ...state,
          turn: other(state.turn),
          timeouts: addOne(state.timeouts, state.turn),
          turnEndsAt: now + rules.turnMs,
        },
        events: [{ type: 'timeout', seat: state.turn }],
      };
    },
    viewFor: ({ turn, score, timeouts, turnEndsAt }) => ({ turn, score, timeouts, turn_ends_at: turnEndsAt }),
    bot: {
      levels: 1,
      delayMs: rules.botDelayMs,
      canAct: (view, seat) => view.turn === seat,
      think: (_view, _seat, _level, seed) => [{ type: 'pick', side: nextRandom(seed).value < 0.5 ? 'heads' : 'tails' }],
    },
    hasStarted: (state) => state.flips > 0,
    result,
  };
}
