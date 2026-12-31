import { parentPort } from 'node:worker_threads';
import { createModes } from './game/modes.ts';
import type { Question } from './thinker.ts';

const modes = createModes();
parentPort!.on('message', ({ game, view, seat, level, seed }: Question) => {
  parentPort!.postMessage(modes[game as keyof typeof modes].bot.think(view, seat, level, seed));
});
