import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const CLIENT = path.join(ROOT, 'client_godot');
export const GODOT_VERSION = '4.7.2.stable';
export const mb = (n) => `${(n / 1e6).toFixed(2)} MB`;

/** GODOT_BIN, then the winget folder, then PATH. */
export function findGodot() {
  if (process.env.GODOT_BIN) return process.env.GODOT_BIN;
  const packages = path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft/WinGet/Packages');
  if (process.env.LOCALAPPDATA && existsSync(packages)) {
    for (const dir of readdirSync(packages).filter((d) => d.startsWith('GodotEngine.GodotEngine_'))) {
      const exe = readdirSync(path.join(packages, dir)).find((f) => /^Godot_v4\.7\.2.*_console\.exe$/.test(f));
      if (exe) return path.join(packages, dir, exe);
    }
  }
  return 'godot';
}

/** CLOUDFLARED_BIN, then the Windows installer folder (terminals opened before installing miss it), then PATH. */
export function findCloudflared() {
  if (process.env.CLOUDFLARED_BIN) return process.env.CLOUDFLARED_BIN;
  const folders = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean);
  return folders.map((f) => path.join(f, 'cloudflared/cloudflared.exe')).find((f) => existsSync(f)) ?? 'cloudflared';
}

export function capture(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 20000 });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** Runs a command with a time limit and returns its exit code and clean output. */
export function run(cmd, args, { timeout = 120000, env = {} } = {}) {
  return new Promise((resolve) => {
    let out = '';
    const child = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { out += `\nTIMEOUT: ${timeout} ms`; child.kill('SIGKILL'); }, timeout);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: 1, out: String(e) }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? 1, out: out.replace(/\x1b\[[0-9;]*m/g, '') }); });
  });
}

/** Godot can exit with 0 after script errors, so the log decides too. */
export async function godot(args, options) {
  const { code, out } = await run(findGodot(), ['--headless', '--path', CLIENT, ...args], options);
  const errors = out.split('\n').filter((l) => /SCRIPT ERROR|Parse Error|^\s*ERROR\b|TIMEOUT/.test(l));
  return { ok: code === 0 && errors.length === 0, code, out, errors };
}
