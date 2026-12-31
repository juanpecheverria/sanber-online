import { other, type ActionError, type GameEvent, type GameMode, type Seat, type Setup } from './game/mode.ts';
import { SETTINGS } from './settings.ts';

export type Phase = 'WAITING' | 'ACTIVE' | 'PAUSED' | 'FINISHED' | 'ABORTED';
export type Presence = 'online' | 'hidden' | 'offline';
export type MatchEvent =
  | { kind: 'phase'; at: number; from: Phase; to: Phase; reason: string }
  | { kind: 'presence'; at: number; seat: Seat; status: Presence; graceUntil: number | null }
  | { kind: 'game'; at: number; event: GameEvent };

export interface MatchOptions<State, Action, View> {
  mode: GameMode<State, Action, View>;
  seed: number;
  starter: Seat;
  setup?: Setup;
  /** Voided if both players are not here by then. */
  waitUntil: number;
  maxPauses?: number;
}

/**
 * Life of a match, for any game. It has no timers and never reads the clock:
 * every call receives `now`, and whoever owns the match calls `advance` regularly.
 */
export class Match<State, Action, View> {
  phase: Phase = 'WAITING';
  winner: Seat | null = null;
  reason = '';
  readonly starter: Seat;
  #options: MatchOptions<State, Action, View>;
  #state: State;
  #presence: [Presence, Presence] = ['offline', 'offline'];
  #pauses: [number, number] = [0, 0];
  #graceUntil: [number | null, number | null] = [null, null];
  /** Match time already played, and when the current stretch began. */
  #played = 0;
  #runningSince = 0;
  #events: MatchEvent[] = [];

  constructor(options: MatchOptions<State, Action, View>) {
    this.#options = options;
    this.starter = options.starter;
    this.#state = options.mode.init({ seed: options.seed, starter: options.starter, ...(options.setup ? { setup: options.setup } : {}) });
  }

  get over(): boolean { return this.phase === 'FINISHED' || this.phase === 'ABORTED'; }

  /** Match time: stops while waiting or paused. */
  matchTime(now: number): number {
    return this.phase === 'ACTIVE' ? this.#played + now - this.#runningSince : this.#played;
  }

  graceUntil(seat: Seat): number | null { return this.#graceUntil[seat]; }

  viewFor(seat: Seat): View { return this.#options.mode.viewFor(this.#state, seat); }

  /** Returns what happened since the last call. */
  drain(): MatchEvent[] {
    const events = this.#events;
    this.#events = [];
    return events;
  }

  /** Applies everything that expired. Every other method calls it first, so a late timer never changes a result. */
  advance(now: number): void {
    if (this.phase === 'WAITING' && now >= this.#options.waitUntil) this.#end('ABORTED', 'no_show', now);
    if (this.phase === 'PAUSED') {
      const expired = ([0, 1] as const).filter((seat) => now >= (this.#graceUntil[seat] ?? Infinity));
      if (expired.length) {
        if (this.#isAway(0) && this.#isAway(1)) this.#end('ABORTED', 'both_disconnected', now);
        else this.#lose(expired[0]!, 'disconnect', now);
      }
    }
    const { mode } = this.#options;
    if (this.phase === 'ACTIVE' && mode.tick) this.#apply(mode.tick(this.#state, this.matchTime(now)), now);
  }

  act(seat: Seat, raw: unknown, now: number): { ok: true } | { ok: false; code: ActionError } {
    this.advance(now);
    const { mode } = this.#options;
    const action = this.phase === 'ACTIVE' ? mode.parseAction(raw) : null;
    if (action === null) return { ok: false, code: 'INVALID_ACTION' };
    const step = mode.onAction(this.#state, seat, action, this.matchTime(now));
    if ('error' in step) return { ok: false, code: step.error };
    this.#apply(step, now);
    return { ok: true };
  }

  setPresence(seat: Seat, status: Presence, now: number): void {
    this.advance(now);
    if (this.over || this.#presence[seat] === status) return;
    const wasAway = this.#isAway(seat);
    this.#presence[seat] = status;
    const isAway = this.#isAway(seat);
    const playing = this.phase !== 'WAITING';
    const outOfPauses = this.#pauses[seat] >= (this.#options.maxPauses ?? SETTINGS.match.maxPauses);
    if (!isAway) this.#graceUntil[seat] = null;
    else if (playing && !wasAway && !outOfPauses) {
      this.#pauses[seat]++;
      this.#graceUntil[seat] = now + this.#options.mode.graceMs;
    }
    this.#events.push({ kind: 'presence', at: now, seat, status, graceUntil: this.#graceUntil[seat] });

    if (!playing) {
      // A hidden tab cannot see the match begin, whatever the game is.
      if (this.#presence.every((p) => p === 'online')) this.#setPhase('ACTIVE', 'both_ready', now);
    } else if (isAway && !wasAway) {
      if (outOfPauses) this.#lose(seat, 'too_many_disconnects', now);
      else if (this.phase === 'ACTIVE') this.#setPhase('PAUSED', 'player_away', now);
    } else if (this.phase === 'PAUSED' && !this.#isAway(0) && !this.#isAway(1)) {
      this.#setPhase('ACTIVE', 'player_back', now);
    }
  }

  /** The player chose to leave. */
  leave(seat: Seat, now: number): void {
    this.advance(now);
    if (this.phase === 'WAITING') this.#end('ABORTED', 'left', now);
    else if (!this.over) this.#lose(seat, 'left', now);
  }

  /** Voids the match, for example when the server restarts. */
  abort(reason: string, now: number): void {
    if (!this.over) this.#end('ABORTED', reason, now);
  }

  #isAway(seat: Seat): boolean {
    const status = this.#presence[seat];
    return status === 'offline' || (status === 'hidden' && this.#options.mode.pauseWhenHidden);
  }

  #apply(step: { state: State; events: GameEvent[] }, now: number): void {
    this.#state = step.state;
    for (const event of step.events) this.#events.push({ kind: 'game', at: now, event });
    const result = this.#options.mode.result(this.#state);
    if (!result) return;
    this.winner = result.winner;
    this.#end('FINISHED', result.reason, now);
  }

  #lose(seat: Seat, reason: string, now: number): void {
    if (!this.#options.mode.hasStarted(this.#state)) return this.#end('ABORTED', reason, now);
    this.winner = other(seat);
    this.#end('FINISHED', reason, now);
  }

  #end(phase: 'FINISHED' | 'ABORTED', reason: string, now: number): void {
    this.reason = reason;
    this.#graceUntil = [null, null];
    this.#setPhase(phase, reason, now);
  }

  #setPhase(to: Phase, reason: string, now: number): void {
    this.#played = this.matchTime(now);
    this.#runningSince = now;
    this.#events.push({ kind: 'phase', at: now, from: this.phase, to, reason });
    this.phase = to;
  }
}
