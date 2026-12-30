import type { ClientMessage } from '../../protocol/src/index.ts';

export interface Limit { max: number; perMs: number }

/** Game values. Starting points: they get tuned by playing. */
export const SETTINGS = {
  match: { maxPauses: 2 },
  elo: { initial: 1200, provisionalGames: 5, provisionalK: 64, k: 32 },
  coin: { graceMs: 30_000, turnMs: 15_000, winScore: 3, maxTimeouts: 3 },
  pool: {
    graceMs: 30_000,
    turnMs: 30_000,
    maxTimeouts: 3,
    /** How far from the centre the tip can hit, in radii. */
    maxTipOffset: 0.5,
    /** Metres and seconds. A 7 foot table, the usual one in a bar. */
    physics: {
      length: 1.98,
      width: 0.99,
      radius: 0.028575,
      rackGap: 0.0002,
      /** Balls this close share a hit, as in a rack. */
      touchGap: 0.0003,
      /** `mouth`: from the corner, or from the middle, to where the cushion starts. */
      corner: { mouth: 0.085, radius: 0.055 },
      side: { mouth: 0.065, radius: 0.05, depth: 0.025 },
      /** Of the cue ball at full power. */
      maxSpeed: 5,
      slideFriction: 0.2,
      rollFriction: 0.013,
      /** Side spin lost to the cloth, in rad/s each second. */
      spinLoss: 10,
      ballBounce: 0.94,
      railBounce: 0.8,
      railFriction: 0.2,
      stepMs: 2,
      /** How far a ball can be drawn from its real path. */
      keyframeError: 0.0005,
      /** Softer contacts are not reported. */
      quietSpeed: 0.05,
      /** No real shot gets here. */
      maxSeconds: 30,
    },
  },
  lobby: {
    tickMs: 100,
    botAfterMs: 20_000,
    botDelayMs: { min: 800, max: 2000 },
    /** How long a match from the queue waits for both players to be looking. */
    readyMs: 30_000,
    /** How long a room lives while its host is away. */
    roomTtlMs: 10 * 60_000,
    rematchMs: 60_000,
    /** Somebody who spoke this recently is surely looking when a match starts. */
    freshMs: 1000,
    /** How long the end of a match is kept for whoever was not there. */
    missedMs: 10 * 60_000,
    /** The client says something every 5 s. Silence with a live connection is a hidden tab. */
    hiddenAfterMs: 12_000,
    countsEveryMs: 1000,
  },
  network: { highRttMs: 300 },
  /** Coming back within this time is the same visit. */
  metrics: { visitMs: 30 * 60_000 },
  log: { keepDays: 14, maxBytesPerDay: 50_000_000 },
  limits: {
    /** Excesses that are only ignored. One more closes the connection. */
    excess: { max: 2, perMs: 10_000 },
    /** Generous: friends can share a wifi. */
    ip: { maxOpen: 20, connects: { max: 60, perMs: 60_000 }, reports: { max: 20, perMs: 60_000 } },
    messages: {
      SET_NAME: { max: 5, perMs: 60_000 },
      JOIN_QUEUE: { max: 10, perMs: 60_000 },
      LEAVE_QUEUE: { max: 10, perMs: 60_000 },
      CREATE_ROOM: { max: 5, perMs: 60_000 },
      JOIN_ROOM: { max: 10, perMs: 60_000 },
      LEAVE_ROOM: { max: 10, perMs: 60_000 },
      PLAYER_ACTION: { max: 5, perMs: 1000 },
      LEAVE_MATCH: { max: 5, perMs: 60_000 },
      REMATCH: { max: 5, perMs: 60_000 },
      // One per second on average: after a network hiccup several arrive together.
      HEARTBEAT: { max: 5, perMs: 5000 },
      CLIENT_ERROR: { max: 5, perMs: 60_000 },
      CLIENT_LOG: { max: 5, perMs: 60_000 },
    } satisfies Record<Exclude<ClientMessage['t'], 'HELLO'>, Limit>,
  },
};
