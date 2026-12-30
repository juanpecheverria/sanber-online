import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { parseServerMessage } from '../../protocol/src/index.ts';

/** A client that keeps everything it receives, and checks it against the protocol. */
export async function join(port: number, greeting: object = {}, origin = `http://127.0.0.1:${port}`) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin });
  const got: any[] = [];
  let seq = 0;
  let read = 0;
  let wake = () => {};
  const closed = once(ws, 'close').then(([code]) => { wake(); return code as number; });
  ws.on('error', () => {});
  ws.on('message', (m) => { assert.equal(parseServerMessage(m.toString()).ok, true, m.toString()); got.push(JSON.parse(m.toString())); wake(); });
  const send = (type: string, d: object = {}) => ws.send(JSON.stringify({ v: 1, t: type, seq: ++seq, d }));
  // Like the real client: proves that somebody is looking.
  ws.on('message', () => { if (got.at(-1).t === 'MATCH_FOUND') send('HEARTBEAT', { client_time: 1 }); });
  /** The next message of that type, skipping the others. */
  const next = async (type: string, test: (d: any) => boolean = () => true): Promise<any> => {
    for (;;) {
      while (read < got.length) { const m = got[read++]; if (m.t === type && test(m.d)) return m.d; }
      if (ws.readyState === ws.CLOSED) throw new Error(`se cerró esperando ${type}`);
      await new Promise<void>((resolve) => { wake = resolve; });
    }
  };
  const ask = (type: string, d: object, answer: string) => { read = got.length; send(type, d); return next(answer); };
  await Promise.race([once(ws, 'open'), closed.then(() => { throw new Error('no se pudo conectar'); })]);
  send('HELLO', { client: 'test', ...greeting });
  const welcome = await next('WELCOME');
  /** The server gives it only once, so it has to be kept. */
  const token: string = welcome.token ?? (greeting as { token?: string }).token;
  return { ws, got, send, next, ask, closed, welcome, token };
}
export type TestClient = Awaited<ReturnType<typeof join>>;

/** Two friends in a room, with the match already started. */
export async function friends(port: number) {
  const a = await join(port, { name: 'Ana' });
  const b = await join(port, { name: 'Beto' });
  const { code } = await a.ask('CREATE_ROOM', { game: 'coin' }, 'ROOM_STATE');
  b.send('JOIN_ROOM', { code });
  const [found] = await Promise.all([a.next('MATCH_FOUND'), b.next('MATCH_FOUND')]);
  return { a, b, code, id: found.match_id as string };
}

/** Plays coin until the match ends. */
export async function play(client: TestClient, id: string, seat: number) {
  for (;;) {
    const turn = client.next('STATE_UPDATE', (d) => d.phase === 'FINISHED' || d.phase === 'ABORTED' || (d.phase === 'ACTIVE' && d.state.turn === seat));
    const { phase } = await turn;
    if (phase !== 'ACTIVE') return client.next('GAME_OVER');
    // As fast as the limit allows; nobody plays faster.
    await new Promise((r) => setTimeout(r, 120));
    client.send('PLAYER_ACTION', { match_id: id, action: { type: 'pick', side: 'heads' } });
  }
}
