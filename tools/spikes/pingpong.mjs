// Exports the prototype and opens it in the browser.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { startApp } from '../../server/src/app.ts';
import { loadConfig } from '../../server/src/config.ts';
import { findGodot, ROOT, run } from '../lib.mjs';

const project = path.join(ROOT, 'tools/spikes/pingpong');
const webDir = path.join(ROOT, 'build/spike-pingpong');
mkdirSync(webDir, { recursive: true });
console.log('Preparando el prototipo...');
for (const args of [['--import'], ['--export-debug', 'Web', path.join(webDir, 'index.html')]]) {
  const { code, out } = await run(findGodot(), ['--headless', '--path', project, ...args]);
  const error = out.split('\n').find((l) => /SCRIPT ERROR|Parse Error|^\s*ERROR\b|TIMEOUT/.test(l));
  if (code !== 0 || error) { console.error(`${out}\nFALLA: ${error ?? code}`); process.exit(1); }
}
const app = await startApp({ ...loadConfig({ PORT: process.env.PORT ?? '8095' }), webDir });
const url = `http://localhost:${app.port}`;
console.log(`\nPrototipo en ${url}\nCtrl+C para cerrarlo.`);
if (process.platform === 'win32' && !process.env.NO_OPEN) spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore' });
