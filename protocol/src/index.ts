export const PROTOCOL_VERSION = 1;
export const MAX_MESSAGE_BYTES = 4096;

export type ErrorCode = 'BAD_MESSAGE' | 'UNSUPPORTED_VERSION' | 'UNAUTHORIZED' | 'SERVER_RESTARTING';

export type ClientMessage =
  | { v: number; t: 'HELLO'; seq: number; d: { client: string } }
  | { v: number; t: 'HEARTBEAT'; seq: number; d: { client_time: number } };

export type ServerMessage =
  | { v: number; t: 'WELCOME'; seq: number; d: { server_time: number; env: string; version: string } }
  | { v: number; t: 'HEARTBEAT'; seq: number; d: { client_time: number; server_time: number } }
  | { v: number; t: 'ERROR'; seq: number; d: { code: ErrorCode; message: string; fatal: boolean } };

type Check = (value: unknown) => boolean;
type Shape = Record<string, Check>;

const text = (max: number): Check => (x) => typeof x === 'string' && x.length > 0 && x.length <= max;
const finite: Check = (x) => typeof x === 'number' && Number.isFinite(x);
const counter: Check = (x) => Number.isSafeInteger(x) && (x as number) >= 0;
const bool: Check = (x) => typeof x === 'boolean';

const CLIENT: Record<ClientMessage['t'], Shape> = {
  HELLO: { client: text(32) },
  HEARTBEAT: { client_time: finite },
};
const SERVER: Record<ServerMessage['t'], Shape> = {
  WELCOME: { server_time: finite, env: text(32), version: text(32) },
  HEARTBEAT: { client_time: finite, server_time: finite },
  ERROR: { code: text(32), message: text(200), fatal: bool },
};

/** Exactly these keys: missing or unknown fields are rejected. */
function matches(value: unknown, shape: Shape): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  const expected = Object.keys(shape);
  return keys.length === expected.length
    && expected.every((k) => Object.hasOwn(value, k) && shape[k]!((value as Record<string, unknown>)[k]));
}

export type ParseResult<T> = { ok: true; msg: T } | { ok: false; code: 'BAD_MESSAGE' | 'UNSUPPORTED_VERSION' };

function parse<T>(raw: string, shapes: Record<string, Shape>): ParseResult<T> {
  const bad = { ok: false, code: 'BAD_MESSAGE' } as const;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return bad; }
  if (!matches(value, { v: counter, t: text(32), seq: counter, d: () => true })) return bad;
  // Version goes first, so an old client gets a clear "reload" instead of a generic error.
  if (value.v !== PROTOCOL_VERSION) return { ok: false, code: 'UNSUPPORTED_VERSION' };
  const type = value.t as string;
  if (!Object.hasOwn(shapes, type) || !matches(value.d, shapes[type]!)) return bad;
  return { ok: true, msg: value as T };
}

export const parseClientMessage = (raw: string) => parse<ClientMessage>(raw, CLIENT);
export const parseServerMessage = (raw: string) => parse<ServerMessage>(raw, SERVER);
