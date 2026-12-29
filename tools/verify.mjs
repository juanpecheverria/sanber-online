// Runs every fast check at the same time. Any failure fails the whole command.
import { run } from './lib.mjs';

const node = process.execPath;
const MIN_SERVER_TESTS = 100;
const steps = {
  'repo limpio': ['tools/check-repo.mjs'],
  tipos: ['node_modules/typescript/bin/tsc', '-p', '.'],
  servidor: ['--test', 'server/test/**/*.test.ts'],
  godot: ['tools/test-godot.mjs'],
};
const results = await Promise.all(Object.entries(steps).map(async ([name, args]) => {
  const start = Date.now();
  let { code, out } = await run(node, args);
  // node --test succeeds when it finds no tests at all.
  if (name === 'servidor' && Number(out.match(/^(?:ℹ|#) pass (\d+)/m)?.[1] ?? 0) < MIN_SERVER_TESTS) {
    code = 1;
    out += `\nEsperaba al menos ${MIN_SERVER_TESTS} tests del servidor en verde.`;
  }
  console.log(`${code === 0 ? 'OK   ' : 'FALLA'} ${name} (${((Date.now() - start) / 1000).toFixed(1)} s)`);
  return { name, code, out };
}));
const failed = results.filter((r) => r.code !== 0);
for (const { name, out } of failed) console.error(`\n--- ${name} ---\n${out.trim()}`);
console.log(failed.length ? `\nVERIFY: falló ${failed.map((f) => f.name).join(', ')}` : '\nVERIFY: todo en verde');
process.exit(failed.length ? 1 : 0);
