import type { ClientMessage } from '../../protocol/src/index.ts';

export interface Limit { max: number; perMs: number }

/** Game values. Starting points: they get tuned by playing. */
export const SETTINGS = {
  match: { maxPauses: 2 },
  elo: { initial: 1200, provisionalGames: 5, provisionalK: 64, k: 32 },
  /** Below each Elo, the level of the first bot. Then it goes up or down one with each match. */
  bot: { startAt: [1100, 1250, 1400] },
  coin: { graceMs: 30_000, turnMs: 15_000, winScore: 3, maxTimeouts: 3, botDelayMs: { min: 800, max: 2000 } },
  pool: {
    graceMs: 30_000,
    turnMs: 30_000,
    maxTimeouts: 3,
    /**
     * From the easiest to the hardest. `pockets` is their size against the ones below, and `wins` is what opens it.
     * The pockets make it hard; the cloth only makes it different.
     */
    tables: {
      back: { pockets: 1.12, rollFriction: 0.013, wins: 0 },
      house: { pockets: 1, rollFriction: 0.013, wins: 2 },
      worn: { pockets: 0.9, rollFriction: 0.02, wins: 5 },
      tournament: { pockets: 0.82, rollFriction: 0.008, wins: 10 },
    },
    /** None is better at everything. `maxTip` is how far from the centre it can hit, in radii. */
    cues: {
      bar: { maxSpeed: 5, maxTip: 0.3, wins: 0 },
      light: { maxSpeed: 4, maxTip: 0.4, wins: 1 },
      breaker: { maxSpeed: 6.5, maxTip: 0.2, wins: 3 },
      master: { maxSpeed: 5, maxTip: 0.5, wins: 6 },
    },
    bot: {
      delayMs: { min: 1500, max: 4000 },
      /**
       * From 1 to 5. `aimError` is in radians and `powerError` a share: both are the usual size of a mistake.
       * `options` is how many balls it considers, `escapes` how many ways out it tries when none goes in, and
       * `rehearsals` how many times it imagines each finalist going wrong.
       */
      levels: [
        { aimError: 0.03, powerError: 0.2, options: 2, escapes: 0, rehearsals: 0, looksAhead: false, usesSpin: false },
        { aimError: 0.016, powerError: 0.15, options: 3, escapes: 8, rehearsals: 0, looksAhead: false, usesSpin: false },
        { aimError: 0.009, powerError: 0.1, options: 4, escapes: 16, rehearsals: 2, looksAhead: false, usesSpin: false },
        { aimError: 0.005, powerError: 0.07, options: 4, escapes: 24, rehearsals: 3, looksAhead: true, usesSpin: false },
        { aimError: 0.0025, powerError: 0.04, options: 5, escapes: 32, rehearsals: 4, looksAhead: true, usesSpin: true },
      ],
    },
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
      /** `clear`: however big, it stays this far from a ball that runs along the cushion. */
      side: { mouth: 0.065, radius: 0.05, depth: 0.025, clear: 0.001 },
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
  pingpong: {
    /** Metres and seconds. A real table, with values that come from the prototype the owner approved. */
    physics: {
      length: 2.74,
      width: 1.525,
      radius: 0.02,
      netHeight: 0.1525,
      /** How far the net sticks out at each side. */
      netOverhang: 0.15,
      /** Speed left when the net stops the ball, and when it only touches the top. */
      netRebound: 0.08,
      netGraze: 0.6,
      netHop: 1,
      floor: -0.76,
      gravity: 9,
      /** What a full spin does: in the air, and when it bounces. */
      topGravity: 0.45,
      sideAcceleration: 3.4,
      topKick: 0.28,
      sliceBrake: 0.6,
      sliceBounce: 0.2,
      sideKick: 0.5,
      spinKept: 0.6,
      bounce: 0.86,
      /** Later ones do not matter. */
      maxBounces: 4,
      /** In screen widths per second: below `minSwing` it is a block, and from `fullSwing` on it is full power. */
      minSwing: 0.5,
      fullSwing: 3,
      /** From 0 to 1, how much it corrects a shot that is almost good. The same for everybody. */
      assist: 0.6,
      /** Times get shorter with each hit, down to `fastest`. */
      pace: { perHit: 0.015, fastest: 0.78 },
      /** Shortest time from a hit until the ball gets to the other player, at the beginning of a rally. */
      reactionMs: 700,
      /** Distance from the edge of the table towards the net. `farSlow` is for balls slower than `slowBall`. */
      reach: { far: 0.26, farSlow: 0.95, slowBall: 2, waits: -0.12, near: -0.36 },
    },
  },
  lobby: {
    tickMs: 100,
    botAfterMs: 20_000,
    /** Far more than any bot needs. After this it is asked again. */
    botThinkMs: 5000,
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
