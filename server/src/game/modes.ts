import { coinMode } from './coin.ts';
import type { GameMode } from './mode.ts';
import { poolMode } from './pool.ts';

/** Every game that can be played. The server and the worker of the bots share it. */
export const createModes = (): Record<'coin' | 'pool', GameMode<any, any, any>> => ({ coin: coinMode(), pool: poolMode() });
