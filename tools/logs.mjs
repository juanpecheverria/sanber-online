// Shows what happened to both players of a match, in a single timeline.
// npm run logs -- <match_id>   (the first characters are enough)   |   without one, lists the last matches
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const AROUND_MS = 60_000;
const dir = process.env.LOG_DIR || 'logs';
const wanted = process.argv[2];
const files = existsSync(dir) ? readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.log$/.test(f)).sort() : [];
const lines = files.flatMap((f) => readFileSync(path.join(dir, f), 'utf8').split('\n')).flatMap((l) => {
  // The last line can be cut short if the server died while writing.
  try { const e = JSON.parse(l); return [{ ...e, ms: Date.parse(e.client_at ?? e.at) }]; } catch { return []; }
});
const starts = lines.filter((l) => l.event === 'match_start');
const when = (ms) => new Date(ms).toLocaleString('es-AR', { hour12: false });

if (!wanted) {
  const last = [...new Map(starts.map((s) => [s.match_id, s])).values()].slice(-10);
  console.log(last.length ? `Últimas partidas:\n${last.map((s) => `  ${s.match_id.slice(0, 8)}  ${when(s.ms)}  ${s.game}`).join('\n')}\n\nDetalle: npm run logs -- <código>` : `No hay partidas en ${dir}`);
  process.exit(0);
}
const ids = [...new Set(starts.map((s) => s.match_id).filter((id) => id.startsWith(wanted)))];
if (ids.length !== 1) {
  console.error(ids.length ? `Hay ${ids.length} partidas que empiezan así. Usá más caracteres.` : `No encontré la partida ${wanted} en ${dir}`);
  process.exit(1);
}
const own = lines.filter((l) => l.match_id === ids[0]);
// What browsers report can be older than the match, so only the server's own lines set the limits.
const times = own.filter((l) => !l.client_at).map((l) => l.ms);
const from = Math.min(...times) - AROUND_MS;
const to = Math.max(...times) + AROUND_MS;
const seats = new Map(own.filter((l) => l.event === 'match_start').map((s) => [s.user_id ?? 'bot', s.seat]));
// The connection is known before the player is, so it links the first lines.
const near = lines.filter((l) => l.ms >= from && l.ms <= to);
const conns = new Map(near.filter((l) => l.conn_id && seats.has(l.user_id)).map((l) => [l.conn_id, seats.get(l.user_id)]));
const seatOf = (l) => seats.get(l.user_id) ?? l.seat ?? conns.get(l.conn_id);
const shown = near.filter((l) => l.match_id === ids[0] || ((!l.match_id || l.client_at) && (seatOf(l) !== undefined || l.event.startsWith('server_')))).sort((a, b) => a.ms - b.ms);

const HIDDEN = new Set(['at', 'client_at', 'ms', 'event', 'match_id', 'user_id', 'seat']);
console.log(`Partida ${ids[0]}\n${when(from + AROUND_MS)}\n`);
for (const l of shown) {
  const seat = seatOf(l);
  // Browsers write some of these texts: quotes and escapes keep them from faking lines or moving the cursor.
  const show = (v) => (typeof v === 'string' && !/^[\w.:-]*$/.test(v) ? JSON.stringify(v).replace(/[\u007f-\u009f\u2028\u2029]/g, '?') : v);
  const details = Object.entries(l).filter(([k]) => !HIDDEN.has(k)).map(([k, v]) => `${k}=${show(v)}`).join(' ');
  const time = new Date(l.ms);
  console.log(`${time.toLocaleTimeString('es-AR', { hour12: false })}.${String(time.getMilliseconds()).padStart(3, '0')}  ${seat === undefined ? '--' : `J${seat + 1}`}  ${l.event.padEnd(14)} ${details}`);
}
