export const PROTOCOL_VERSION = 1;
export const MAX_MESSAGE_BYTES = 4096;

type Check<T> = (value: unknown) => value is T;
type Optional<T> = Check<T> & { optional: true };
type Shape = Record<string, Check<unknown>>;
type Valid<C> = C extends Check<infer T> ? T : never;
type OptionalKeys<S> = { [K in keyof S]: S[K] extends { optional: true } ? K : never }[keyof S];
/** The TypeScript type of a shape, so every message is written only once. */
type Data<S> = { [K in Exclude<keyof S, OptionalKeys<S>>]: Valid<S[K]> } & { [K in OptionalKeys<S>]?: Valid<S[K]> };
type Messages<M> = { [T in keyof M]: { v: number; t: T; seq: number; d: Data<M[T]> } }[keyof M];

const upTo = (max: number): Check<string> => (x): x is string => typeof x === 'string' && x.length <= max;
const text = (max: number): Check<string> => (x): x is string => typeof x === 'string' && x.length > 0 && x.length <= max;
const finite: Check<number> = (x): x is number => typeof x === 'number' && Number.isFinite(x);
const counter: Check<number> = (x): x is number => Number.isSafeInteger(x) && (x as number) >= 0;
const integer: Check<number> = (x): x is number => Number.isSafeInteger(x);
const bool: Check<boolean> = (x) => typeof x === 'boolean';
const record: Check<Record<string, unknown>> = (x): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const oneOf = <const T extends string | number>(...values: T[]): Check<T> => (x): x is T => values.includes(x as T);
const list = <T>(item: Check<T>, max: number): Check<T[]> => (x): x is T[] => Array.isArray(x) && x.length <= max && x.every((i) => item(i));
const object = <S extends Shape>(shape: S): Check<Data<S>> => (x): x is Data<S> => matches(x, shape);
const optional = <T>(check: Check<T>): Optional<T> => Object.assign((x: unknown): x is T => check(x), { optional: true as const });

const game = oneOf('coin', 'pool', 'pingpong');
const seat = oneOf(0, 1);
const id = text(64);
/** The chosen table and what to play with, in games where winning opens more. Without it, the first ones. */
const gear = optional(object({ table: text(16), tool: text(16) }));
const user = object({ id, name: text(16) });

export const CLIENT = {
  // A damaged token or name must not lock anybody out: the server decides what to do with them.
  HELLO: { client: text(32), token: optional(upTo(128)), name: optional(upTo(64)) },
  SET_NAME: { name: upTo(64) },
  JOIN_QUEUE: { game, gear },
  LEAVE_QUEUE: {},
  CREATE_ROOM: { game, gear },
  JOIN_ROOM: { code: upTo(16), gear },
  LEAVE_ROOM: {},
  PLAYER_ACTION: { match_id: id, action: record },
  LEAVE_MATCH: { match_id: id },
  REMATCH: { match_id: id, accept: bool },
  HEARTBEAT: { client_time: finite },
  CLIENT_ERROR: { code: text(32), message: upTo(MAX_MESSAGE_BYTES) },
  /** What the network looked like from the browser. `ago` is in ms, so its clock does not matter. */
  CLIENT_LOG: { events: list(object({ ago: counter, event: oneOf('open', 'welcome', 'closed', 'retry', 'hidden', 'visible', 'error'), code: optional(integer) }), 50) },
} satisfies Record<string, Shape>;

export const SERVER = {
  WELCOME: { user, token: optional(text(64)), server_time: finite, env: text(32), version: text(32), place: oneOf('hub', 'queue', 'room', 'match'), wins: list(object({ game, wins: counter }), 10) },
  NAME_SET: { name: text(16) },
  LOBBY_STATE: { tables: list(object({ game, playing: counter, queued: counter }), 10) },
  QUEUE_STATUS: { game, state: oneOf('waiting', 'idle'), bot_at: optional(finite) },
  ROOM_STATE: { code: text(16), game, players: list(text(16), 2) },
  MATCH_FOUND: { match_id: id, game, seat, opponent: object({ name: text(16), elo: integer, is_bot: bool }) },
  STATE_UPDATE: { match_id: id, phase: oneOf('WAITING', 'ACTIVE', 'PAUSED', 'FINISHED', 'ABORTED'), match_time: finite, server_time: finite, state: record, events: list(record, 100) },
  PLAYER_STATUS: { match_id: id, seat, status: oneOf('online', 'hidden', 'offline'), grace_until: optional(finite) },
  GAME_OVER: { match_id: id, winner: optional(seat), reason: text(32), elo: optional(object({ before: integer, after: integer })), wins: optional(counter) },
  REMATCH_STATUS: { match_id: id, accepted: list(bool, 2), open: bool },
  HEARTBEAT: { client_time: finite, server_time: finite },
  ERROR: {
    code: oneOf(
      'BAD_MESSAGE', 'UNSUPPORTED_VERSION', 'UNAUTHORIZED', 'RATE_LIMITED', 'INVALID_ACTION', 'NOT_YOUR_TURN',
      'ROOM_NOT_FOUND', 'ROOM_FULL', 'NAME_INVALID', 'REPLACED', 'SERVER_RESTARTING', 'INTERNAL',
    ),
    message: text(200),
    fatal: bool,
  },
} satisfies Record<string, Shape>;

export type ClientMessage = Messages<typeof CLIENT>;
export type ServerMessage = Messages<typeof SERVER>;
export type ServerData<T extends ServerMessage['t']> = Extract<ServerMessage, { t: T }>['d'];
export type ErrorCode = ServerData<'ERROR'>['code'];

/** Only these keys: unknown fields are rejected, and so are missing ones unless they are optional. */
function matches(value: unknown, shape: Shape): boolean {
  if (!record(value)) return false;
  return Object.keys(value).every((k) => Object.hasOwn(shape, k) && shape[k]!(value[k]))
    && Object.keys(shape).every((k) => Object.hasOwn(value, k) || 'optional' in shape[k]!);
}

export type ParseResult<T> = { ok: true; msg: T } | { ok: false; code: 'BAD_MESSAGE' | 'UNSUPPORTED_VERSION' };

const ENVELOPE = { v: counter, t: text(32), seq: counter, d: record };

function parse<T>(raw: string, shapes: Record<string, Shape>): ParseResult<T> {
  const bad = { ok: false, code: 'BAD_MESSAGE' } as const;
  let value: any;
  try { value = JSON.parse(raw); } catch { return bad; }
  if (!matches(value, ENVELOPE)) return bad;
  // Version goes first, so an old client gets a clear "reload" instead of a generic error.
  if (value.v !== PROTOCOL_VERSION) return { ok: false, code: 'UNSUPPORTED_VERSION' };
  if (!Object.hasOwn(shapes, value.t) || !matches(value.d, shapes[value.t]!)) return bad;
  return { ok: true, msg: value as T };
}

export const parseClientMessage = (raw: string) => parse<ClientMessage>(raw, CLIENT);
export const parseServerMessage = (raw: string) => parse<ServerMessage>(raw, SERVER);
