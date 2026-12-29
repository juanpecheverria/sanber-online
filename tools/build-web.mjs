// Exports the client to build/web-<mode>, with hashed paths and precompressed files.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { godot, mb, ROOT } from './lib.mjs';

const mode = process.argv[2];
if (mode !== 'release' && mode !== 'debug') { console.error('Uso: node tools/build-web.mjs release|debug'); process.exit(1); }
const out = path.join(ROOT, `build/web-${mode}`);
const tmp = path.join(ROOT, `build/.tmp-${mode}`);
const cache = path.join(ROOT, 'build/.cache');
for (const d of [tmp, out]) rmSync(d, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });
mkdirSync(cache, { recursive: true });

for (const args of [['--import'], [`--export-${mode}`, 'Web', path.join(tmp, 'index.html')]]) {
  const r = await godot(args);
  if (!r.ok) { console.error(`${r.out}\nFALLA: ${r.errors[0] ?? r.code}`); process.exit(1); }
}

const files = readdirSync(tmp).filter((f) => f !== 'index.html' && !/icon|index\.png$/.test(f)).sort();
if (!files.includes('index.wasm') || !files.includes('index.pck')) { console.error('FALLA: el export está incompleto'); process.exit(1); }
const hash = createHash('sha256');
for (const f of files) hash.update(f).update(readFileSync(path.join(tmp, f)));
const base = `v/${hash.digest('hex').slice(0, 12)}/`;
mkdirSync(path.join(out, base), { recursive: true });
writeFileSync(path.join(out, 'index.html'), readFileSync(path.join(tmp, 'index.html'), 'utf8').replaceAll('__BASE__', base));
for (const f of files) renameSync(path.join(tmp, f), path.join(out, base, f));
rmSync(tmp, { recursive: true });

// The engine file rarely changes and is slow to compress, so results are cached by content.
const c = zlib.constants;
const codecs = {
  br: (b) => promisify(zlib.brotliCompress)(b, { params: { [c.BROTLI_PARAM_QUALITY]: 10, [c.BROTLI_PARAM_LGWIN]: 24, [c.BROTLI_PARAM_SIZE_HINT]: b.length } }),
  gz: (b) => promisify(zlib.gzip)(b, { level: 9 }),
};
const total = { raw: 0, br: 0, gz: 0 };
const targets = ['index.html', ...files.map((f) => base + f)];
await Promise.all(targets.flatMap((f) => {
  const file = path.join(out, f);
  const body = readFileSync(file);
  total.raw += body.length;
  if (mode === 'debug') return [];
  const key = createHash('sha256').update(body).digest('hex').slice(0, 32);
  return Object.entries(codecs).map(async ([ext, compress]) => {
    const cached = path.join(cache, `${key}.${ext}`);
    if (!existsSync(cached)) { writeFileSync(`${cached}.tmp`, await compress(body)); renameSync(`${cached}.tmp`, cached); }
    copyFileSync(cached, `${file}.${ext}`);
    total[ext] += readFileSync(cached).length;
  });
}));
console.log(`build/web-${mode}: ${mb(total.raw)}${mode === 'release' ? `, Brotli ${mb(total.br)}, gzip ${mb(total.gz)}` : ''}`);
