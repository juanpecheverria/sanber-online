import type { DatabaseSync } from 'node:sqlite';
import { transaction } from './db.ts';
import { updateElo, type Rating } from './elo.ts';
import { other, type Seat } from './game/mode.ts';
import { SETTINGS } from './settings.ts';

interface PlayerResult { userId: string | null; rtt: number | null }
export interface MatchResult {
  id: string;
  game: string;
  reason: string;
  /** Null if it was voided. */
  winner: Seat | null;
  startedAt: number;
  endedAt: number;
  /** By seat. Bots have no user. */
  players: [PlayerResult, PlayerResult];
  /** Only against a bot that has levels: which one it played at, and how many there are. */
  bot?: { level: number; levels: number };
}
export interface EloChange { before: number; after: number }

export function createResults(db: DatabaseSync) {
  const findRating = db.prepare('SELECT elo, games_played AS gamesPlayed FROM ratings WHERE user_id = ? AND game = ?');
  const countWins = db.prepare(`SELECT count(*) AS wins FROM match_players p JOIN matches m ON m.id = p.match_id
    WHERE p.user_id = ? AND m.game = ? AND m.winner_seat = p.seat`);
  const addMatch = db.prepare(`INSERT INTO matches (id, game, reason, winner_seat, is_bot, started_at, ended_at)
    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`);
  const addPlayer = db.prepare('INSERT INTO match_players (match_id, seat, user_id, elo_before, elo_after, rtt_avg) VALUES (?, ?, ?, ?, ?, ?)');
  const setRating = db.prepare(`INSERT INTO ratings (user_id, game, elo, games_played) VALUES (?, ?, ?, 1)
    ON CONFLICT (user_id, game) DO UPDATE SET elo = excluded.elo, games_played = games_played + 1`);
  const findBotLevel = db.prepare('SELECT bot_level AS level FROM ratings WHERE user_id = ? AND game = ?');
  const setBotLevel = db.prepare(`INSERT INTO ratings (user_id, game, elo, games_played, bot_level) VALUES (?, ?, ?, 0, ?)
    ON CONFLICT (user_id, game) DO UPDATE SET bot_level = excluded.bot_level`);
  const rating = (userId: string, game: string): Rating =>
    (findRating.get(userId, game) as Rating | undefined) ?? { elo: SETTINGS.elo.initial, gamesPlayed: 0 };

  return {
    rating,
    /** Against bots too. */
    wins: (userId: string, game: string): number => (countWins.get(userId, game) as { wins: number }).wins,
    /** Of the next bot this player gets. */
    botLevel(userId: string, game: string, levels: number): number {
      const saved = (findBotLevel.get(userId, game) as { level: number | null } | undefined)?.level;
      const { elo } = rating(userId, game);
      return Math.min(levels, saved ?? 1 + SETTINGS.bot.startAt.filter((from) => elo >= from).length);
    },
    /** Saves the match once, however many times it is called. Returns the Elo by seat, or null if it did not move. */
    save(match: MatchResult): [EloChange, EloChange] | null {
      const [a, b] = match.players;
      const isBot = a.userId === null || b.userId === null;
      return transaction(db, () => {
        const { changes } = addMatch.run(match.id, match.game, match.reason, match.winner, isBot ? 1 : 0, match.startedAt, match.endedAt);
        if (changes === 0) return null;
        let elo: [EloChange, EloChange] | null = null;
        if (match.winner !== null && a.userId !== null && b.userId !== null) {
          const before = [rating(a.userId, match.game), rating(b.userId, match.game)] as const;
          const after = updateElo(before[match.winner], before[other(match.winner)]);
          const change = (seat: Seat) => ({ before: before[seat].elo, after: seat === match.winner ? after.winner : after.loser });
          elo = [change(0), change(1)];
          setRating.run(a.userId, match.game, elo[0].after);
          setRating.run(b.userId, match.game, elo[1].after);
        }
        const human = a.userId ?? b.userId;
        if (match.bot && match.winner !== null && isBot && human !== null) {
          const { level, levels } = match.bot;
          const won = match.players[match.winner].userId !== null;
          setBotLevel.run(human, match.game, SETTINGS.elo.initial, Math.max(1, Math.min(levels, level + (won ? 1 : -1))));
        }
        for (const seat of [0, 1] as const) {
          const { userId, rtt } = match.players[seat];
          addPlayer.run(match.id, seat, userId, elo?.[seat].before ?? null, elo?.[seat].after ?? null, rtt);
        }
        return elo;
      });
    },
  };
}
export type Results = ReturnType<typeof createResults>;
