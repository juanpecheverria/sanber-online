// Builds the server image and checks that it starts, serves the game and refuses a missing setting.
import { run } from './lib.mjs';

const IMAGE = 'bar-8bit:test';
const NAME = `bar-8bit-test-${process.pid}`;
const check = (ok, what, detail = '') => { console.log(`${ok ? 'OK   ' : 'FALLA'} ${what}`); if (!ok) { console.error(detail); process.exitCode = 1; } return ok; };

const built = await run('docker', ['build', '-t', IMAGE, '.'], { timeout: 300000 });
if (check(built.code === 0, 'la imagen se arma', built.out)) {
  const refused = await run('docker', ['run', '--rm', IMAGE], { timeout: 20000 });
  check(refused.code === 1 && refused.out.includes('ALLOWED_ORIGINS'), 'sin ALLOWED_ORIGINS no arranca', refused.out);
  const started = await run('docker', ['run', '-d', '--rm', '--name', NAME, '-p', '127.0.0.1::8080', '-e', 'ALLOWED_ORIGINS=https://bar.example', '-e', 'TRUST_PROXY=0', IMAGE]);
  try {
    // Docker picks a free port, so an old container can never answer instead of this one.
    const base = `http://${(await run('docker', ['port', NAME, '8080'])).out.trim()}`;
    check(started.code === 0, 'el contenedor arranca', started.out);
    let health = null;
    for (let i = 0; i < 50 && !health; i++) {
      health = await fetch(`${base}/healthz`).then((r) => r.json(), () => null);
      if (!health) await new Promise((r) => setTimeout(r, 200));
    }
    check(health?.ok === true, 'responde /healthz', (await run('docker', ['logs', NAME])).out);
    check(/El Bar 8-bit/.test(await fetch(`${base}/`).then((r) => r.text(), () => '')), 'sirve el juego');
  } finally { await run('docker', ['stop', '-t', '5', NAME], { timeout: 20000 }); }
}
