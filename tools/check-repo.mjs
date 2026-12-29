// Fails if git has, or is about to add, private files or secrets.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib.mjs';

const FORBIDDEN = [
  [/\.md$/i, 'documento .md'],
  [/(^|\/)\.?claude/i, 'archivo del asistente'],
  [/(^|\/)(\.mcp\.json|prompt[^/]*|setup-github\.mjs)$/i, 'archivo del asistente'],
  [/(^|\/)\.env(rc|\.(?!example$)[^/]*)?$|\.env$/i, 'variables de entorno'],
  [/\.(pem|key|p12|pfx|kdbx)$|(^|\/)(id_(rsa|ed25519)[^/]*|credentials[^/]*|\.npmrc)$|(^|\/)(secrets|\.cloudflared)\//i, 'credencial'],
  [/\.sqlite[^/]*$|\.db(-[^/]*)?$|\.log$/i, 'base de datos o log'],
  [/^docs\/reference\//i, 'foto de referencia'],
];
const SECRETS = [
  /github_pat_\w{20,}/, /\bgh[pousr]_[A-Za-z0-9]{30,}/, /\bsk-[A-Za-z0-9_-]{20,}/, /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bxox[abprs]-[A-Za-z0-9-]{10,}/, /\bAIza[\w-]{35}\b/,
];

function git(...args) {
  const r = spawnSync('git', args, { cwd: ROOT, maxBuffer: 64e6 });
  if (r.status !== 0) { console.error(`FALLA: no pude leer git: ${r.stderr}`); process.exit(1); }
  return r.stdout;
}
const list = (...args) => git(...args).toString('utf8').split('\0').filter(Boolean);
// UTF-16 files (PowerShell writes them) have a zero byte between letters.
const hasSecret = (body) => { const text = body.toString('latin1').replaceAll('\0', ''); return SECRETS.some((s) => s.test(text)); };
// What git add already saved can differ from the file on disk, and that is what gets committed.
const changedAfterAdd = new Set(list('diff', '--name-only', '-z'));
const problems = [];
for (const file of new Set(list('ls-files', '-z', '--cached', '--others', '--exclude-standard'))) {
  for (const [pattern, why] of FORBIDDEN) if (pattern.test(file)) { problems.push(`${file} (${why})`); break; }
  const full = path.join(ROOT, file);
  // Names the file only: the secret itself never reaches the output.
  if (existsSync(full) && statSync(full).size < 5e6 && hasSecret(readFileSync(full))) problems.push(`${file} (parece tener un secreto adentro)`);
  else if (changedAfterAdd.has(file) && hasSecret(git('show', `:${file}`))) problems.push(`${file} (la versión agregada con git add parece tener un secreto: volvé a agregarlo)`);
}
if (problems.length) {
  console.error(`FALLA: esto no puede estar en git:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('Repo limpio: sin .md, archivos del asistente ni secretos');
