// When and how much each table is used. npm run stats -- [days]   (30 without a number)
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const file = process.env.DB_FILE || 'data/bar.sqlite';
const days = Number(process.argv[2] ?? 30);
const stop = (why) => { console.error(why); process.exit(1); };
if (!Number.isInteger(days) || days < 1 || days > 3650) stop('Decime cuántos días mirar, por ejemplo: npm run stats -- 7');
if (!existsSync(file)) stop(`Todavía no hay base de datos en ${file}. Se crea al arrancar el servidor.`);
// Read only: it can run while people play.
const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'events'").get()) stop('La base es de una versión anterior. Arrancá una vez el servidor nuevo y probá de nuevo.');

const since = Date.now() - days * 86_400_000;
const all = (sql) => db.prepare(sql).all(since);
const NAMES = { coin: 'Cara o ceca', pool: 'Pool', pingpong: 'Ping Pong' };
const REASONS = {
  score: 'por puntos', left: 'alguien se fue', disconnect: 'no volvió', too_many_disconnects: 'demasiados cortes', timeouts: 'dejó pasar sus turnos',
  no_show: 'no arrancó', both_disconnected: 'se cortaron los dos', restart: 'reinicio del servidor',
};
const list = (reasons) => reasons.map((r) => `${REASONS[r.reason] ?? r.reason} ${r.n}`).join(', ');
const percent = (part, total) => (total ? `${Math.round((part / total) * 100)}%` : '-');
const time = (ms) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const totals = Object.fromEntries(all('SELECT type, count(*) AS n FROM events WHERE at >= ? GROUP BY type').map((r) => [r.type, r.n]));
const n = (type) => totals[type] ?? 0;

console.log(`Últimos ${days} días\n`);
const [{ people }] = all("SELECT count(DISTINCT user_id) AS people FROM events WHERE type = 'session_start' AND at >= ?");
console.log(`Visitas: ${n('session_start')} de ${people} jugadores`);

const games = all(`SELECT game, count(*) AS n, sum(is_bot) AS bots, avg(ended_at - started_at) AS ms FROM matches WHERE started_at >= ? AND winner_seat IS NOT NULL GROUP BY game ORDER BY n DESC`);
if (!games.length) console.log('Partidas terminadas: ninguna');
for (const g of games) {
  console.log(`\n${NAMES[g.game] ?? g.game}: ${g.n} partidas terminadas (${g.n - g.bots} entre personas, ${g.bots} con bot), ${time(g.ms)} en promedio`);
  const reasons = db.prepare('SELECT reason, count(*) AS n FROM matches WHERE started_at >= ? AND winner_seat IS NOT NULL AND game = ? GROUP BY reason ORDER BY n DESC').all(since, g.game);
  console.log(`  Final: ${list(reasons)}`);
  const hours = db.prepare(`SELECT CAST(strftime('%H', started_at / 1000, 'unixepoch', 'localtime') AS INTEGER) AS hour, count(*) AS n
    FROM matches WHERE started_at >= ? AND winner_seat IS NOT NULL AND game = ? GROUP BY hour ORDER BY hour`).all(since, g.game);
  const most = Math.max(...hours.map((h) => h.n));
  for (const h of hours) console.log(`  ${String(h.hour).padStart(2, '0')} h  ${'█'.repeat(Math.ceil((h.n / most) * 30))} ${h.n}`);
}

// Nobody won, so they say nothing about how long a match takes.
const voided = all('SELECT reason, count(*) AS n FROM matches WHERE started_at >= ? AND winner_seat IS NULL GROUP BY reason ORDER BY n DESC');
if (voided.length) console.log(`\nAnuladas: ${list(voided)}`);

const [{ rtt }] = all('SELECT avg(rtt_avg) AS rtt FROM match_players JOIN matches ON matches.id = match_id WHERE started_at >= ?');
console.log(`
Partidas empezadas: ${n('game_start')}
Cola: ${n('queue_join')} entradas, ${n('queue_cancel')} abandonos (${percent(n('queue_cancel'), n('queue_join'))})
Pedidos de revancha: ${n('rematch_click')}
Cortes en partida: ${n('disconnect')}, volvieron ${n('reconnect_ok')} (${percent(n('reconnect_ok'), n('disconnect'))})
Demora promedio de la conexión: ${rtt === null ? '-' : `${Math.round(rtt)} ms`}
Errores en el navegador: ${n('client_error')}`);
db.close();
