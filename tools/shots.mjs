// Draws every screen with example data, in seconds and without a browser. npm run shots -- [part of a name]
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { CLIENT, findGodot, godot, ROOT, run } from './lib.mjs';

const out = path.join(ROOT, 'artifacts/shots');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const imported = await godot(['--import']);
if (!imported.ok) { console.error(`${imported.out}\nFALLA: la importación dio errores`); process.exit(1); }
// It needs a real window to draw: it opens outside the screen for a moment.
const result = await run(findGodot(), ['--path', CLIENT, '--windowed', '--position', '-3000,-3000', '--audio-driver', 'Dummy', '-s', 'test/shots.gd', '--', out, ...process.argv.slice(2, 3)], { timeout: 60_000 });
const names = [...result.out.matchAll(/^SHOT (\S+)/gm)].map((m) => m[1]);
if (result.code !== 0 || !names.length || /SCRIPT ERROR|Parse Error|^\s*ERROR\b/m.test(result.out)) {
  console.error(`${result.out}\nFALLA: ${names.length ? 'Godot dio errores' : 'no salió ninguna captura'}`);
  process.exit(1);
}
console.log(`${names.length} capturas en artifacts/shots: ${names.join(', ')}\nTodas juntas: artifacts/shots/all.png`);
