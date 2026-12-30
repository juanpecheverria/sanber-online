import type { DatabaseSync } from 'node:sqlite';
import { SETTINGS } from './settings.ts';

/** How matches end, how long they take, bots and RTT are not here: they are already in `matches`. */
export type Metric =
  | 'session_start' | 'queue_join' | 'queue_cancel' | 'game_start' | 'rematch_click'
  | 'disconnect' | 'reconnect_ok' | 'client_error';
/** A closed list on purpose: no names, addresses or texts written by anybody. */
export interface MetricData { userId?: string | undefined; matchId?: string | undefined; game?: string }
export type Count = (type: Metric, data?: MetricData) => void;

export function createMetrics(db: DatabaseSync, now: () => number = Date.now): Count {
  const add = db.prepare('INSERT INTO events (type, at, user_id, match_id, game) VALUES (?, ?, ?, ?, ?)');
  const recent = db.prepare("SELECT 1 FROM events WHERE type = 'session_start' AND user_id = ? AND at > ?");
  return (type, { userId, matchId, game } = {}) => {
    // Counting must never stop a match.
    try {
      const at = now();
      // Every reconnection says hello again, but it is still the same visit.
      if (type === 'session_start' && recent.get(userId ?? null, at - SETTINGS.metrics.visitMs)) return;
      add.run(type, at, userId ?? null, matchId ?? null, game ?? null);
    } catch (error) { console.error(`No se pudo guardar la métrica: ${(error as Error).message}`); }
  };
}
