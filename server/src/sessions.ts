import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { transaction } from './db.ts';
import { cleanName, suggestName } from './names.ts';
import { SETTINGS } from './settings.ts';

export interface User { id: string; name: string }

// The token is 32 random bytes, so a fast hash is enough: there is nothing to guess.
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export function createSessions(db: DatabaseSync, now: () => number = Date.now) {
  const find = db.prepare('SELECT users.id, users.name, last_seen_at AS lastSeen FROM sessions JOIN users ON users.id = sessions.user_id WHERE token_hash = ?');
  const touch = db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?');
  const leave = db.prepare('UPDATE sessions SET last_seen_at = ? WHERE user_id = ?');
  const addUser = db.prepare('INSERT INTO users (id, name, created_at) VALUES (?, ?, ?)');
  const addSession = db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at) VALUES (?, ?, ?, ?)');
  const setName = db.prepare('UPDATE users SET name = ? WHERE id = ?');

  return {
    /** Finds who owns the token. Without a known one, creates a guest and returns its token, only this time. */
    open(token = '', name = ''): { user: User; token?: string; newVisit: boolean } {
      const at = now();
      const found = find.get(hash(token)) as { id: string; name: string; lastSeen: number } | undefined;
      if (found) {
        touch.run(at, hash(token));
        // Every reconnection says hello again, but it is still the same visit.
        return { user: { id: found.id, name: found.name }, newVisit: at - found.lastSeen > SETTINGS.metrics.visitMs };
      }
      const user = { id: randomUUID(), name: cleanName(name) ?? suggestName() };
      const fresh = randomBytes(32).toString('base64url');
      transaction(db, () => {
        addUser.run(user.id, user.name, at);
        addSession.run(hash(fresh), user.id, at, at);
      });
      return { user, token: fresh, newVisit: true };
    },
    /** The connection ended: being away counts from now, not from when they arrived. */
    left: (userId: string): void => { leave.run(now(), userId); },
    /** Returns the name as it was saved, or null if it is not acceptable. */
    rename(userId: string, raw: string): string | null {
      const name = cleanName(raw);
      if (name !== null) setName.run(name, userId);
      return name;
    },
  };
}
export type Sessions = ReturnType<typeof createSessions>;
