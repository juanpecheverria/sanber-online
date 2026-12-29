import { SETTINGS } from './settings.ts';

export interface Rating { elo: number; gamesPlayed: number }

/** Returns the new Elo of both players, computed from the ratings before the match. */
export function updateElo(winner: Rating, loser: Rating, rules = SETTINGS.elo): { winner: number; loser: number } {
  const k = (player: Rating) => (player.gamesPlayed < rules.provisionalGames ? rules.provisionalK : rules.k);
  const expected = 1 / (1 + 10 ** ((loser.elo - winner.elo) / 400));
  return {
    winner: Math.round(winner.elo + k(winner) * (1 - expected)),
    loser: Math.round(loser.elo - k(loser) * (1 - expected)),
  };
}
