import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { CLIENT, godot } from './lib.mjs';

const dir = path.join(CLIENT, 'test');
const expected = readdirSync(dir).filter((f) => /^test_.*\.gd$/.test(f))
  .reduce((n, f) => n + (readFileSync(path.join(dir, f), 'utf8').match(/^func test_/gm)?.length ?? 0), 0);

const fail = (why, out) => { console.error(`${out}\nFALLA: ${why}`); process.exit(1); };
const imported = await godot(['--import']);
if (!imported.ok) fail(`la importación de Godot dio errores: ${imported.errors[0] ?? imported.code}`, imported.out);
const result = await godot(['-s', 'addons/gut/gut_cmdln.gd', '-gdir=res://test', '-gexit'], { timeout: 60000 });
const count = (label) => Number(result.out.match(new RegExp(`^${label}\\s+(\\d+)`, 'm'))?.[1] ?? 0);
if (!result.ok) fail(result.errors[0] ?? `código ${result.code}`, result.out);
if (!expected || count('Tests') !== expected || count('Passing Tests') !== expected) fail(`esperaba ${expected} tests en verde y pasaron ${count('Passing Tests')} de ${count('Tests')}`, result.out);
console.log(`Godot: ${expected} tests en verde`);
