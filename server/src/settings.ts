import type { ClientMessage } from '../../protocol/src/index.ts';

export interface Limit { max: number; perMs: number }

/** Game values. Starting points: they get tuned by playing. */
export const SETTINGS = {
  match: { maxPauses: 2 },
  elo: { initial: 1200, provisionalGames: 5, provisionalK: 64, k: 32 },
  coin: { graceMs: 30_000, turnMs: 15_000, winScore: 3, maxTimeouts: 3 },
  log: { keepDays: 14 },
  limits: {
    /** Excesses that are only ignored. One more closes the connection. */
    excess: { max: 2, perMs: 10_000 },
    /** Generous: friends can share a wifi. */
    ip: { maxOpen: 20, connects: { max: 60, perMs: 60_000 } },
    messages: {
      SET_NAME: { max: 5, perMs: 60_000 },
      JOIN_QUEUE: { max: 10, perMs: 60_000 },
      LEAVE_QUEUE: { max: 10, perMs: 60_000 },
      CREATE_ROOM: { max: 5, perMs: 60_000 },
      JOIN_ROOM: { max: 10, perMs: 60_000 },
      PLAYER_ACTION: { max: 5, perMs: 1000 },
      LEAVE_MATCH: { max: 5, perMs: 60_000 },
      REMATCH: { max: 5, perMs: 60_000 },
      // One per second on average: after a network hiccup several arrive together.
      HEARTBEAT: { max: 5, perMs: 5000 },
      CLIENT_ERROR: { max: 5, perMs: 60_000 },
    } satisfies Record<Exclude<ClientMessage['t'], 'HELLO'>, Limit>,
  },
};
