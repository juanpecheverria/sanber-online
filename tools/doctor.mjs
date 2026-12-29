import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { capture, findCloudflared, findGodot, GODOT_VERSION } from './lib.mjs';

const dataDir = process.platform === 'win32' ? path.join(process.env.APPDATA ?? '', 'Godot') : path.join(os.homedir(), '.local/share/godot');
const templates = path.join(dataDir, 'export_templates', GODOT_VERSION);
const godot = capture(findGodot(), ['--version']);
const checks = [
  ['Node 26', process.version.startsWith('v26.'), process.version, true],
  ['Dependencias', existsSync('node_modules/ws'), 'npm ci', true],
  [`Godot ${GODOT_VERSION}`, godot?.startsWith(GODOT_VERSION) ?? false, godot ?? 'no encontrado (o definí GODOT_BIN)', true],
  ['Plantillas Web', existsSync(templates) && readdirSync(templates).includes('web_nothreads_release.zip'), templates, true],
  ['Docker', capture('docker', ['info', '--format', '{{.ServerVersion}}']) !== null, 'solo para test:docker', false],
  ['cloudflared', capture(findCloudflared(), ['--version']) !== null, 'solo para tunnel', false],
];
for (const [name, ok, detail, required] of checks) console.log(`${ok ? 'OK   ' : required ? 'FALTA' : 'aviso'} ${name}${ok ? '' : `: ${detail}`}`);
process.exit(checks.every(([, ok, , required]) => ok || !required) ? 0 : 1);
