import { Worker } from 'node:worker_threads';
import type { Seat } from './game/mode.ts';
import { SETTINGS } from './settings.ts';

export interface Question { game: string; view: unknown; seat: Seat; level: number; seed: number }
type Answer = (actions: unknown[] | null) => void;
/** Calls back with the actions in order, or null if it could not think: asking again is fine. */
export type Think = (question: Question, answer: Answer) => void;

/** Bots think in another thread, so the rest of the bar never waits for them. */
export function createThinker({ onError, file = new URL('./thinker-worker.ts', import.meta.url), limitMs = SETTINGS.lobby.botThinkMs }: {
  onError: (reason: string) => void; file?: URL; limitMs?: number;
}) {
  let worker: Worker | null = null;
  let current: { answer: Answer; timer: NodeJS.Timeout } | null = null;
  let waiting: { question: Question; answer: Answer }[] = [];
  let closed = false;

  /** One at a time, so the limit counts only its own thinking. */
  function next(): void {
    if (current || closed) return;
    const first = waiting.shift();
    if (!first) return;
    const thread = worker ??= start();
    current = { answer: first.answer, timer: setTimeout(() => drop(thread, 'bot: took too long to think'), limitMs) };
    thread.postMessage(first.question);
  }

  function settle(actions: unknown[] | null): void {
    const done = current;
    current = null;
    if (done) clearTimeout(done.timer);
    done?.answer(actions);
    next();
  }

  /** Drops the thread, and only the question it had. The next one starts another. */
  function drop(failed: Worker, reason: string): void {
    if (worker !== failed) return;
    worker = null;
    void failed.terminate();
    onError(reason);
    settle(null);
  }

  function start(): Worker {
    const started = new Worker(file);
    started.on('message', (actions: unknown[]) => { if (worker === started) settle(actions); });
    started.on('error', (error) => drop(started, `bot: ${(error as Error).message}`));
    started.on('exit', (code) => drop(started, `bot: the thread ended with code ${code}`));
    return started;
  }

  return {
    think: ((question, answer) => { waiting.push({ question, answer }); next(); }) satisfies Think,
    close: async (): Promise<void> => {
      closed = true;
      const last = worker;
      worker = null;
      if (current) clearTimeout(current.timer);
      current = null;
      waiting = [];
      await last?.terminate();
    },
  };
}
