export type Seat = 0 | 1;
export const other = (seat: Seat): Seat => (seat === 0 ? 1 : 0);

/** Describes what happened, never what to animate. */
export type GameEvent = { type: string } & Record<string, unknown>;
export type ActionError = 'INVALID_ACTION' | 'NOT_YOUR_TURN';
export interface Step<State> { state: State; events: GameEvent[] }

/** What a player chose: where to play, and what with. */
export interface Gear { table: string; tool: string }
/** What a match is played with. The tools go by seat. */
export interface Setup { table: string; tools: [string, string] }

/**
 * A game table. Pure functions: same input, same output.
 * `now` is match time: ms since the match started, and it stops during pauses.
 */
export interface GameMode<State, Action, View> {
  /** How long a player can be away before losing. */
  graceMs: number;
  /** Real time games pause when a tab is hidden. Turn based ones let the clock run. */
  pauseWhenHidden: boolean;
  /** Only for games where winning opens tables and tools. */
  gear?: {
    /** What everybody has from the beginning. */
    first: Gear;
    isOpen(gear: Gear, wins: number): boolean;
    easier(table: string, other: string): string;
  };
  init(ctx: { seed: number; starter: Seat; setup?: Setup }): State;
  /** Turns untrusted data into an action, or null if it is not one. */
  parseAction(raw: unknown): Action | null;
  onAction(state: State, player: Seat, action: Action, now: number): Step<State> | { error: ActionError };
  tick?(state: State, now: number): Step<State>;
  /** Only what this player may know. */
  viewFor(state: State, player: Seat): View;
  /** A bot sees the same as a person and uses the same actions. */
  bot: {
    /** They go from 1 to this. With only one, there is nothing to remember about each player. */
    levels: number;
    /** How long it waits before each action, to look like a person. */
    delayMs: { min: number; max: number };
    canAct(view: View, seat: Seat, now: number): boolean;
    /** What to do now, in order. It can be slow: the server calls it in a worker. */
    think(view: View, seat: Seat, level: number, seed: number): Action[];
  };
  /** Before this, a match that gets cut is voided instead of lost. */
  hasStarted(state: State): boolean;
  result(state: State): { winner: Seat; reason: string } | null;
}
