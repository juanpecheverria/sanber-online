// Compares the release build against the budgets, over a simulated 20 Mbps connection.
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { startApp } from '../server/src/app.ts';
import { loadConfig } from '../server/src/config.ts';
import { mb, ROOT } from './lib.mjs';

const webDir = path.join(ROOT, 'build/web-release');
let download = 0;
for (const e of readdirSync(webDir, { recursive: true, withFileTypes: true })) {
  const f = path.join(e.parentPath, e.name);
  if (e.isFile() && existsSync(`${f}.br`)) download += statSync(`${f}.br`).size;
}
const app = await startApp({ ...loadConfig({}), port: 0, webDir, dbFile: ':memory:', logDir: null });
const browser = await chromium.launch();
const times = [];
let sky = 0;
try {
  for (let i = 0; i < 3; i++) {
    const page = await (await browser.newContext()).newPage();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 40, downloadThroughput: 20e6 / 8, uploadThroughput: 5e6 / 8 });
    const start = Date.now();
    await page.goto(`http://127.0.0.1:${app.port}/`, { waitUntil: 'commit' });
    await page.waitForSelector('body[data-state="ready"]', { state: 'attached', timeout: 30000 });
    times.push(Date.now() - start);
    sky = Math.max(sky, await page.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? Infinity));
    await page.context().close();
  }
} finally { await browser.close(); await app.close(); }
const slowest = Math.max(...times);
const rows = [
  ['Descarga (Brotli)', mb(download), '12 MB', download <= 12e6],
  ['Cielo visible, peor de 3', `${Math.round(sky)} ms`, '1000 ms', sky <= 1000],
  ['Juego listo a 20 Mbps, peor de 3', `${slowest} ms`, '10000 ms', slowest <= 10000],
];
for (const [name, value, limit, ok] of rows) console.log(`${ok ? 'OK   ' : 'FALLA'} ${name}: ${value} (límite ${limit})`);
process.exit(rows.every((r) => r[3]) ? 0 : 1);
