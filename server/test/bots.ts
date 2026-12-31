// Bot against bot: npm run test:bots -- pool [matches per pair]. Every level has to beat the one below.
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { SETTINGS } from '../src/settings.ts';
import { playBots, type BotMatch } from './bot-match.ts';

const MIN_SHARE = 0.6;
interface Job { level: number; seed: number }
type Done = Job & { won?: boolean; match?: BotMatch; error?: string };

if (!isMainThread) {
  const tables = Object.keys(SETTINGS.pool.tables);
  parentPort!.on('message', ({ level, seed }: Job) => {
    // The stronger one changes seat every two matches, and who starts every one.
    const strong = (seed >> 1) % 2;
    try {
      const match = playBots('pool', strong === 0 ? [level, level - 1] : [level - 1, level], seed, { table: tables[(seed >> 2) % tables.length]!, tools: ['bar', 'bar'] });
      parentPort!.postMessage({ level, seed, won: match.winner === strong, match });
    } catch (error) { parentPort!.postMessage({ level, seed, error: (error as Error).message }); }
  });
} else {
  const [game, count = '200'] = process.argv.slice(2);
  if (game !== 'pool' || !(Number(count) > 0)) {
    console.error('Uso: npm run test:bots -- pool [partidas por nivel]');
    process.exit(1);
  }
  const start = Date.now();
  const jobs: Job[] = [];
  for (let seed = 0; seed < Number(count); seed++) for (let level = 2; level <= SETTINGS.pool.bot.levels.length; level++) jobs.push({ level, seed });
  const total = jobs.length;
  const done: Done[] = [];
  // Two free cores, so the computer can still be used.
  await Promise.all(Array.from({ length: Math.max(1, availableParallelism() - 2) }, () => new Promise<void>((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url));
    const next = () => {
      const job = jobs.shift();
      if (job) worker.postMessage(job);
      else { void worker.terminate(); resolve(); }
    };
    worker.on('message', (result: Done) => { done.push(result); next(); });
    worker.on('error', reject);
    next();
  })));
  const errors = done.filter((d) => d.error);
  let ok = errors.length === 0 && done.length === total;
  for (let level = 2; level <= SETTINGS.pool.bot.levels.length; level++) {
    const played = done.filter((d) => d.level === level && d.match);
    const share = played.filter((d) => d.won).length / played.length;
    const mean = (of: (m: BotMatch) => number) => (played.reduce((sum, d) => sum + of(d.match!), 0) / played.length).toFixed(1);
    if (!(share >= MIN_SHARE)) ok = false;
    console.log(`${share >= MIN_SHARE ? 'OK   ' : 'FALLA'} nivel ${level} le gana al ${level - 1}: ${(share * 100).toFixed(0)}% de ${played.length} | ${mean((m) => m.turns)} tiros, ${mean((m) => m.fouls)} faltas, ${played.filter((d) => d.match!.reason === 'eight').length} ganadas con la 8 | pensar un tiro: hasta ${Math.max(...played.map((d) => d.match!.slowestMs)).toFixed(0)} ms`);
  }
  for (const { level, seed, error } of errors.slice(0, 5)) console.error(`nivel ${level}, semilla ${seed}: ${error}`);
  console.log(`${done.length} partidas, ${errors.length} con error o trabadas (${((Date.now() - start) / 1000).toFixed(0)} s)`);
  process.exit(ok ? 0 : 1);
}
