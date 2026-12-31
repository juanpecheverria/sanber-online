import { closeSync, fstatSync, mkdirSync, openSync, readdirSync, rmSync, writeSync } from 'node:fs';
import path from 'node:path';
import { SETTINGS } from './settings.ts';

export type LogEvent =
  | 'server_start' | 'server_stop' | 'connect' | 'hello' | 'close' | 'replaced' | 'hidden' | 'visible' | 'high_rtt'
  | 'ip_limit' | 'rate_limit' | 'rejected' | 'client_error' | 'client_net' | 'internal_error'
  | 'log_full' | 'match_start' | 'presence' | 'phase';

/** A closed list on purpose: tokens, player names and IP addresses must never get here. */
export interface LogData {
  conn_id?: string;
  user_id?: string | undefined;
  match_id?: string;
  seat?: 0 | 1;
  /** Message type. */
  type?: string;
  code?: string | number;
  reason?: string;
  status?: string;
  rtt?: number;
  game?: string;
  bot?: boolean;
  /** Of the bot. */
  level?: number;
  /** When it happened in the browser, by the server's clock. */
  client_at?: string;
  version?: string;
  new_user?: boolean;
}
export type Log = (event: LogEvent, data?: LogData) => void;

/** One JSON line per event and one file per day (UTC). Without a folder, it writes nothing. */
export function openLog(dir: string | null, now: () => number = Date.now, maxBytes = SETTINGS.log.maxBytesPerDay): { log: Log; close: () => void } {
  let day = '';
  let file: number | null = null;
  let size = 0;
  const close = () => { if (file !== null) closeSync(file); file = null; day = ''; };

  const openDay = (today: string, folder: string) => {
    close();
    mkdirSync(folder, { recursive: true });
    file = openSync(path.join(folder, `${today}.log`), 'a');
    size = fstatSync(file).size;
    day = today;
    const oldest = new Date(now() - (SETTINGS.log.keepDays - 1) * 86_400_000).toISOString().slice(0, 10);
    for (const name of readdirSync(folder)) {
      if (/^\d{4}-\d{2}-\d{2}\.log$/.test(name) && name.slice(0, 10) < oldest) rmSync(path.join(folder, name));
    }
  };
  const log: Log = (event, data = {}) => {
    if (dir === null) return;
    const at = new Date(now()).toISOString();
    // A full disk must not stop the matches being played.
    try {
      if (at.slice(0, 10) !== day) openDay(at.slice(0, 10), dir);
      if (size >= maxBytes) return;
      size += writeSync(file!, `${JSON.stringify({ at, event, ...data })}\n`);
      // Somebody could fill the disk on purpose. The rest of the day is lost, but the game goes on.
      if (size >= maxBytes) writeSync(file!, `${JSON.stringify({ at, event: 'log_full' })}\n`);
    } catch (error) { console.error(`No se pudo escribir el log: ${(error as Error).message}`); }
  };
  return { log, close };
}
