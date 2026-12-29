/** Game values. Starting points: they get tuned by playing. */
export const SETTINGS = {
  match: { maxPauses: 2 },
  elo: { initial: 1200, provisionalGames: 5, provisionalK: 64, k: 32 },
  coin: { graceMs: 30_000, turnMs: 15_000, winScore: 3, maxTimeouts: 3 },
};
