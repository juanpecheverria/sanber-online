import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm',
  '.png': 'image/png', '.pck': 'application/octet-stream',
};
interface Asset { type: string; body: Buffer; br?: Buffer; gzip?: Buffer }

/** Loads the whole export at startup. Only these exact URLs exist, so paths cannot escape the folder. */
function loadAssets(dir: string): Map<string, Asset> {
  const assets = new Map<string, Asset>();
  if (!existsSync(dir)) return assets;
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const type = MIME[path.extname(entry.name)];
    if (!entry.isFile() || !type) continue;
    const file = path.join(entry.parentPath, entry.name);
    const asset: Asset = { type, body: readFileSync(file) };
    if (existsSync(`${file}.br`)) asset.br = readFileSync(`${file}.br`);
    if (existsSync(`${file}.gz`)) asset.gzip = readFileSync(`${file}.gz`);
    assets.set(`/${path.relative(dir, file).replaceAll('\\', '/')}`, asset);
  }
  return assets;
}

export function createHandler(webDir: string, health: () => object) {
  const assets = loadAssets(webDir);
  return (req: IncomingMessage, res: ServerResponse): void => {
    const send = (status: number, type: string, body: string | Buffer, headers: Record<string, string> = {}) => {
      res.writeHead(status, {
        'content-type': type, 'content-length': Buffer.byteLength(body),
        'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...headers,
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'text/plain', 'Method not allowed');
    const url = (req.url ?? '/').split('?')[0]!;
    if (url === '/healthz') return send(200, 'application/json', JSON.stringify(health()), { 'cache-control': 'no-store' });
    const asset = assets.get(url === '/' ? '/index.html' : url);
    if (!asset) {
      if (url === '/') return send(503, 'text/plain; charset=utf-8', 'Falta el export web. Corré: npm run build');
      return send(404, 'text/plain', 'Not found');
    }
    const accepted = String(req.headers['accept-encoding'] ?? '').split(',').map((s) => s.split(';')[0]!.trim());
    const encoding = asset.br && accepted.includes('br') ? 'br' : asset.gzip && accepted.includes('gzip') ? 'gzip' : null;
    send(200, asset.type, (encoding === 'br' ? asset.br : encoding === 'gzip' ? asset.gzip : null) ?? asset.body, {
      vary: 'accept-encoding',
      // Files under /v/<hash>/ never change; the HTML always gets checked again.
      'cache-control': url.startsWith('/v/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      ...(encoding ? { 'content-encoding': encoding } : {}),
    });
  };
}
