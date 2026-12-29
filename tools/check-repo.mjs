// Fails if git has, or is about to add, private files or secrets.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib.mjs';

const FORBIDDEN = [
  [/\.md$/i, 'documento .md'],
  [/(^|\/)\.?claude/i, 'archivo del asistente'],
  [/(^|\/)(\.mcp\.json|prompt[^/]*|setup-github\.mjs)$/i, 'archivo del asistente'],
  [/(^|\/)\.env(\.(?!example$)[^/]*)?$/i, 'variables de entorno'],
  [/\.(pem|key|p12|pfx|kdbx)$|(^|\/)(id_(rsa|ed25519)[^/]*|credentials[^/]*|\.npmrc)$|(^|\/)(secrets|\.cloudflared)\//i, 'credencial'],
  [/\.sqlite[^/]*$|\.log$/i, 'base de datos o log'],
  [/^docs\/reference\//i, 'foto de referencia'],
];
const SECRETS = [
  /github_pat_\w{20,}/, /\bgh[pousr]_[A-Za-z0-9]{30,}/, /\bsk-[A-Za-z0-9_-]{20,}/, /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bxox[abprs]-[A-Za-z0-9-]{10,}/, /\bAIza[\w-]{35}\b/,
];

const r = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64e6 });
if (r.status !== 0) { console.error(`FALLA: no pude leer git: ${r.stderr}`); process.exit(1); }
const problems = [];
for (const file of new Set(r.stdout.split('\0').filter(Boolean))) {
  for (const [pattern, why] of FORBIDDEN) if (pattern.test(file)) { problems.push(`${file} (${why})`); break; }
  const full = path.join(ROOT, file);
  // Names the file only: the secret itself never reaches the output.
  if (existsSync(full) && statSync(full).size < 5e6 && SECRETS.some((s) => s.test(readFileSync(full, 'utf8')))) problems.push(`${file} (parece tener un secreto adentro)`);
}
if (problems.length) {
  console.error(`FALLA: esto no puede estar en git:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('Repo limpio: sin .md, archivos del asistente ni secretos');
