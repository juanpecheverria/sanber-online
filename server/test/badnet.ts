// Plays coin matches through a proxy that delays, freezes and cuts the connection. npm run test:badnet
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { startApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { friends, join, play, type TestClient } from './client.ts';

const PROFILES = [
  { name: 'buena', rtt: 30, jitter: 0, freezeEvery: 0, cutEvery: 0 },
  { name: 'normal', rtt: 60, jitter: 15, freezeEvery: 0, cutEvery: 0 },
  { name: 'mala', rtt: 150, jitter: 40, freezeEvery: 2000, cutEvery: 0 },
  { name: 'mala con cortes', rtt: 150, jitter: 40, freezeEvery: 2000, cutEvery: 700 },
];
const FREEZE_MS = 200;
const MATCHES = 6;
const LIMIT_MS = 40_000;

/** TCP keeps the order, so nothing can arrive before what was sent earlier. */
function pipe(from: Socket, to: Socket, p: (typeof PROFILES)[number]) {
  let free = 0;
  from.on('data', (chunk) => {
    const now = Date.now();
    const frozen = p.freezeEvery && now % p.freezeEvery < FREEZE_MS ? FREEZE_MS - (now % p.freezeEvery) : 0;
    free = Math.max(free, now + frozen + p.rtt / 2 + (Math.random() - 0.5) * p.jitter);
    setTimeout(() => { if (!to.destroyed) to.write(chunk); }, free - now);
  });
  from.on('error', () => {});
  from.on('close', () => to.destroy());
}

async function run(profile: (typeof PROFILES)[number]) {
  const config = { ...loadConfig({}), port: 0, dbFile: ':memory:', logDir: null };
  const errors: string[] = [];
  let returns = 0;
  await Promise.all(Array.from({ length: MATCHES }, async () => {
    const proxy = createServer((client) => {
      const server = connect(app.port, '127.0.0.1');
      pipe(client, server, profile);
      pipe(server, client, profile);
    });
    proxy.listen(0, '127.0.0.1');
    await new Promise((r) => proxy.once('listening', r));
    const { port } = proxy.address() as AddressInfo;
    const app = await startApp({ ...config, allowedOrigins: [`http://127.0.0.1:${port}`] });
    try {
      const { a, b, id } = await friends(port);
      // Plays, and comes back every time the connection drops.
      const persist = async (client: TestClient, seat: number, cuts: number): Promise<any> => {
        const cut = cuts > 0 && profile.cutEvery ? setTimeout(() => client.ws.terminate(), profile.cutEvery) : undefined;
        try { return await play(client, id, seat); } catch {
          returns++;
          return persist(await join(port, { token: client.token }), seat, cuts - 1);
        } finally { clearTimeout(cut); }
      };
      // Two cuts is what the rules allow each player.
      const [one, two] = await Promise.all([persist(a, 0, 2), persist(b, 1, 2)]);
      if (one.reason !== 'score' || one.winner !== two.winner) errors.push(JSON.stringify([one, two]));
    } catch (error) { errors.push(String(error)); } finally { await app.close(); proxy.close(); }
  }));
  if (profile.cutEvery && returns === 0) errors.push('no hubo ningún corte: la prueba no probó nada');
  console.log(`${errors.length ? 'FALLA' : 'OK   '} ${profile.name}: ${MATCHES} partidas, ${returns} reconexiones${errors.length ? `\n${errors.join('\n')}` : ''}`);
  return errors.length === 0;
}

setTimeout(() => { console.error(`FALLA: alguna partida se trabó (más de ${LIMIT_MS / 1000} s)`); process.exit(1); }, LIMIT_MS).unref();
const ok = await Promise.all(PROFILES.map(run));
process.exit(ok.every(Boolean) ? 0 : 1);
