import assert from 'node:assert/strict';
import { test } from 'node:test';
import { poolMode } from '../src/game/pool.ts';
import { SETTINGS } from '../src/settings.ts';
import { createThinker, type Question } from '../src/thinker.ts';

const mode = poolMode();
const first = mode.init({ seed: 3, starter: 0 });
// A table in the middle of a match: the break takes no thinking.
const question: Question = { game: 'pool', view: { ...mode.viewFor(first, 0), breaking: false }, seat: 0, level: SETTINGS.pool.bot.levels.length, seed: 4 };
const file = new URL('./fixtures/broken-worker.ts', import.meta.url);

test('thinker: the server goes on while the bot thinks, and the answer is the same as thinking here', { timeout: 20_000 }, async (t) => {
  const thinker = createThinker({ onError: assert.fail });
  t.after(thinker.close);
  const ask = () => new Promise<unknown[] | null>((resolve) => thinker.think(question, resolve));
  await ask();
  let turns = 0;
  let thinking = true;
  const count = () => { turns++; if (thinking) setImmediate(count); };
  setImmediate(count);
  const actions = await ask();
  thinking = false;
  assert.deepEqual(actions, mode.bot.think(question.view as never, 0, question.level, question.seed));
  assert.ok(turns > 20, `the server only moved ${turns} times`);
});

test('thinker: a thread that breaks or hangs answers null, and the ones behind and the next still work', { timeout: 20_000 }, async (t) => {
  const errors: string[] = [];
  const thinker = createThinker({ onError: (reason) => { errors.push(reason); }, file, limitMs: 1500 });
  t.after(thinker.close);
  const ask = (game: string) => new Promise((resolve) => thinker.think({ ...question, game }, resolve));
  assert.deepEqual(await Promise.all([ask('crash'), ask('fine')]), [null, ['fine']]);
  assert.deepEqual(await ask('fine'), ['fine']);
  assert.equal(await ask('hang'), null);
  assert.deepEqual(await ask('fine'), ['fine']);
  assert.deepEqual(errors, ['bot: boom', 'bot: took too long to think']);
});

test('thinker: the time limit is for each question, not for the ones waiting behind', { timeout: 20_000 }, async (t) => {
  const thinker = createThinker({ onError: assert.fail, file, limitMs: 1500 });
  t.after(thinker.close);
  const answers = await Promise.all(Array.from({ length: 8 }, () => new Promise((resolve) => thinker.think({ ...question, game: 'slow' }, resolve))));
  assert.deepEqual(answers, Array.from({ length: 8 }, () => ['fine']));
});
