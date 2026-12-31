// Everything, slow checks included. What shares files goes in order; the rest runs at the same time.
import { capture, run } from './lib.mjs';

const node = process.execPath;
let failed = 0;
async function step(name, args, timeout) {
  const start = Date.now();
  const { code, out } = await run(node, args, { timeout });
  const ok = code === 0;
  console.log(`${ok ? 'OK   ' : 'FALLA'} ${name} (${((Date.now() - start) / 1000).toFixed(1)} s)`);
  if (!ok) { failed++; console.error(`\n--- ${name} ---\n${out.trim().slice(-6000)}\n`); }
  return ok;
}
const docker = capture('docker', ['info', '--format', '{{.ServerVersion}}']) !== null;

// The builds and the Godot tests write in the same cache folder, so they never overlap.
// The bots use almost every core, so they go alone.
const ready = await step('verify', ['tools/verify.mjs'], 180_000)
  && await step('bots', ['server/test/bots.ts', 'pool'], 300_000)
  && await step('export de prueba', ['tools/build-web.mjs', 'debug'], 180_000)
  && await step('export final', ['tools/build-web.mjs', 'release'], 300_000);
if (ready) {
  await Promise.all([
    step('navegadores', ['node_modules/@playwright/test/cli.js', 'test'], 480_000),
    step('mala red', ['server/test/badnet.ts'], 60_000),
    docker && step('docker', ['tools/test-docker.mjs'], 360_000),
  ]);
}
if (!ready) console.log('SALTEADO navegadores, mala red y docker: primero hay que arreglar lo anterior');
else if (!docker) console.log('SALTEADO docker: no está abierto. Lo demás sí corrió');
console.log(failed ? '\nVERIFY FULL: hay fallas' : `\nVERIFY FULL: todo en verde${docker ? '' : ', sin probar docker'}`);
process.exit(failed ? 1 : 0);
