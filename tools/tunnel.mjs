// Temporary public link to this computer. Anyone with the link can open it. Ctrl+C closes it.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { startApp } from '../server/src/app.ts';
import { loadConfig } from '../server/src/config.ts';
import { findCloudflared } from './lib.mjs';

const MAX_WAIT_MINUTES = 20;
const config = loadConfig({ PORT: process.env.PORT ?? '8090', TRUST_PROXY: '1' });
if (!existsSync(`${config.webDir}/index.html`)) { console.error('Falta el export. Corré antes: npm run build'); process.exit(1); }

const tunnel = spawn(findCloudflared(), ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${config.port}`], { stdio: ['ignore', 'ignore', 'pipe'] });
let app;
let log = '';
let stopping = false;
const stop = async (code = 0) => {
  if (stopping) return;
  stopping = true;
  tunnel.kill();
  await app?.close();
  process.exit(code);
};
process.on('exit', (code) => console.log(`Túnel cerrado (código ${code}).`));
tunnel.on('error', () => { console.error('No encontré cloudflared. Instalalo con: winget install Cloudflare.cloudflared'); process.exit(1); });
tunnel.on('exit', (code) => {
  if (stopping) return;
  console.error(`cloudflared se cerró solo (código ${code}). Lo último que dijo:\n${log.slice(-1500)}`);
  stop(1);
});
tunnel.stderr.on('data', (chunk) => { log = (log + chunk).slice(-20000); });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
  process.on(signal, () => { console.log(`Cerrando: llegó ${signal}${signal === 'SIGINT' ? ' (Ctrl+C)' : ''}.`); stop(); });
}

let link;
for (let i = 0; i < 200 && !link; i++) {
  await sleep(200);
  link = log.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/)?.[0];
}
if (!link) { console.error(`cloudflared no dio un link:\n${log.slice(-1500)}`); await stop(1); }
app = await startApp({ ...config, allowedOrigins: [link] });

// Cloudflare can take minutes to publish the name (cloudflared issue 1835). Asking public DNS over
// HTTPS keeps this computer from remembering "does not exist".
const published = async () => {
  const url = `https://1.1.1.1/dns-query?name=${new URL(link).host}&type=A`;
  const r = await fetch(url, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(8000) }).then((x) => x.json(), () => null);
  return Boolean(r?.Answer?.length);
};
console.log('Túnel conectado. Cloudflare puede tardar varios minutos en activar el link. No lo cierres: si reiniciás, empieza de cero.');
const start = Date.now();
while (!(await published())) {
  const minutes = (Date.now() - start) / 60000;
  if (minutes > MAX_WAIT_MINUTES) { console.error(`Cloudflare no activó el link en ${MAX_WAIT_MINUTES} minutos.`); await stop(1); }
  console.log(`  esperando... ${minutes.toFixed(1)} min`);
  await sleep(20000);
}
console.log(`\nListo. Link para tus amigos:\n\n  ${link}\n\nCtrl+C para cerrarlo.`);
