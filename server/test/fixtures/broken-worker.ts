import { parentPort } from 'node:worker_threads';

/** A worker that does what the question says. */
parentPort!.on('message', ({ game }: { game: string }) => {
  if (game === 'crash') throw new Error('boom');
  if (game === 'hang') for (;;);
  if (game === 'slow') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
  parentPort!.postMessage(['fine']);
});
