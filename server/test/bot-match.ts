import { Match } from '../src/match.ts';
import { createModes } from '../src/game/modes.ts';
import type { Seat, Setup } from '../src/game/mode.ts';
import { nextRandom } from '../src/game/random.ts';

export interface BotMatch { winner: Seat; reason: string; turns: number; fouls: number; slowestMs: number }

/** Two bots play a whole match through the same door as people. Throws if one of them does something invalid or it never ends. */
export function playBots(game: 'coin' | 'pool', levels: [number, number], seed: number, setup?: Setup): BotMatch {
  const mode = createModes()[game];
  const match = new Match({ mode, seed, starter: (seed % 2) as Seat, waitUntil: 1, ...(setup ? { setup } : {}) });
  for (const seat of [0, 1] as const) match.setPresence(seat, 'online', 0);
  let random = seed;
  let now = 0;
  let turns = 0;
  let fouls = 0;
  let slowestMs = 0;
  while (!match.over) {
    if (++turns > 1000) throw new Error(`seed ${seed}: the match never ends`);
    const seat = ([0, 1] as const).find((s) => mode.bot.canAct(match.viewFor(s), s, now));
    if (seat === undefined) {
      now = match.viewFor(0).turn_starts_at;
      continue;
    }
    ({ state: random } = nextRandom(random));
    const start = performance.now();
    const actions = mode.bot.think(structuredClone(match.viewFor(seat)), seat, levels[seat], random);
    slowestMs = Math.max(slowestMs, performance.now() - start);
    for (const action of actions) {
      const result = match.act(seat, action, now);
      if (!result.ok) throw new Error(`seed ${seed}: level ${levels[seat]} did something invalid (${result.code}): ${JSON.stringify(action)}`);
    }
    fouls += match.drain().filter((e) => e.kind === 'game' && e.event.type === 'foul').length;
  }
  return { winner: match.winner!, reason: match.reason, turns, fouls, slowestMs };
}
