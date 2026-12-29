// Temporary public link to this computer. Anyone with the link can open it. Ctrl+C closes it.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { startApp } from '../server/src/app.ts';
import { loadConfig } from '../server/src/config.ts';

const PORT = Number(process.env.PORT ?? 8090);
const config = loadConfig({ PORT: String(PORT) });
if (!existsSync(`${config.webDir}/index.html`)) { console.error('Falta el export. Corré antes: npm run build'); process.exit(1); }
const tunnel = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`], { stdio: ['ignore', 'ignore', 'pipe'] });
let app;
let log = '';
const stop = async (code = 0) => { tunnel.kill(); await app?.close(); process.exit(code); };
const timer = setTimeout(() => { console.error(`cloudflared no dio un link en 40 s:\n${log.slice(-1500)}`); stop(1); }, 40000);
tunnel.on('error', () => { console.error('No encontré cloudflared.'); process.exit(1); });
tunnel.on('exit', (code) => { console.error('El túnel se cerró.'); stop(code ?? 1); });
tunnel.stderr.on('data', async (chunk) => {
  if (app) return;
  log += chunk;
  const link = log.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];
  if (!link) return;
  clearTimeout(timer);
  app = {};
  app = await startApp({ ...config, allowedOrigins: [link] });
  console.log(`\nLink para tus amigos (puede tardar unos segundos en andar):\n\n  ${link}\n\nCtrl+C para cerrarlo.`);
});
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
