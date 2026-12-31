import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** Version N is entry N-1. Never edit one that was already released: add another. */
export const MIGRATIONS = [
  `CREATE TABLE users (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     created_at INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE sessions (
     token_hash TEXT PRIMARY KEY,
     user_id TEXT NOT NULL REFERENCES users (id),
     created_at INTEGER NOT NULL,
     last_seen_at INTEGER NOT NULL
   ) STRICT;`,
  `CREATE TABLE ratings (
     user_id TEXT NOT NULL REFERENCES users (id),
     game TEXT NOT NULL,
     elo INTEGER NOT NULL,
     games_played INTEGER NOT NULL,
     PRIMARY KEY (user_id, game)
   ) STRICT;
   CREATE TABLE matches (
     id TEXT PRIMARY KEY,
     game TEXT NOT NULL,
     reason TEXT NOT NULL,
     winner_seat INTEGER,
     is_bot INTEGER NOT NULL,
     started_at INTEGER NOT NULL,
     ended_at INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE match_players (
     match_id TEXT NOT NULL REFERENCES matches (id),
     seat INTEGER NOT NULL,
     user_id TEXT REFERENCES users (id),
     elo_before INTEGER,
     elo_after INTEGER,
     rtt_avg INTEGER,
     PRIMARY KEY (match_id, seat)
   ) STRICT;`,
  `CREATE TABLE events (
     id INTEGER PRIMARY KEY,
     type TEXT NOT NULL,
     at INTEGER NOT NULL,
     user_id TEXT,
     match_id TEXT,
     game TEXT
   ) STRICT;
   CREATE INDEX events_by_type ON events (type, user_id, at);`,
  'CREATE INDEX sessions_by_user ON sessions (user_id);',
  'CREATE INDEX match_players_by_user ON match_players (user_id);',
  // Null until the first match against a bot.
  'ALTER TABLE ratings ADD COLUMN bot_level INTEGER;',
];

/** All or nothing. */
export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    // Some failures, like a full disk, already undo it on their own.
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

export function migrate(db: DatabaseSync, migrations = MIGRATIONS): void {
  // Inside one transaction, so two servers starting together do not apply it twice.
  transaction(db, () => {
    db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL) STRICT');
    const { current } = db.prepare('SELECT coalesce(max(version), 0) AS current FROM schema_migrations').get() as { current: number };
    if (current > migrations.length) throw new Error(`La base es de una versión más nueva (${current}) que este servidor (${migrations.length})`);
    for (let version = current + 1; version <= migrations.length; version++) {
      db.exec(migrations[version - 1]!);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(version, Date.now());
    }
  });
}

export function openDatabase(file: string): DatabaseSync {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file, { timeout: 5000 });
  try {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    migrate(db);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}
