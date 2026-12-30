export type Seat = 0 | 1;
export const other = (seat: Seat): Seat => (seat === 0 ? 1 : 0);

/** Describes what happened, never what to animate. */
export type GameEvent = { type: string } & Record<string, unknown>;
export type ActionError = 'INVALID_ACTION' | 'NOT_YOUR_TURN';
export interface Step<State> { state: State; events: GameEvent[] }

/**
 * A game table. Pure functions: same input, same output.
 * `now` is match time: ms since the match started, and it stops during pauses.
 */
export interface GameMode<State, Action, View> {
  /** How long a player can be away before losing. */
  graceMs: number;
  /** Real time games pause when a tab is hidden. Turn based ones let the clock run. */
  pauseWhenHidden: boolean;
  init(ctx: { seed: number; starter: Seat }): State;
  /** Turns untrusted data into an action, or null if it is not one. */
  parseAction(raw: unknown): Action | null;
  onAction(state: State, player: Seat, action: Action, now: number): Step<State> | { error: ActionError };
  tick?(state: State, now: number): Step<State>;
  /** Only what this player may know. */
  viewFor(state: State, player: Seat): View;
  /** What a bot in this seat would do now, or null to wait. `random` goes from 0 to 1. It sees the same as a person. */
  bot(view: View, seat: Seat, random: number, now: number): Action | null;
  /** Before this, a match that gets cut is voided instead of lost. */
  hasStarted(state: State): boolean;
  result(state: State): { winner: Seat; reason: string } | null;
}
