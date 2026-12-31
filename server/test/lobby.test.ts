import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDatabase } from '../src/db.ts';
import { coinMode } from '../src/game/coin.ts';
import { poolMode } from '../src/game/pool.ts';
import { createLobby, type Client } from '../src/lobby.ts';
import { createMetrics } from '../src/metrics.ts';
import { createResults } from '../src/results.ts';
import { SETTINGS } from '../src/settings.ts';
import type { Seat } from '../src/game/mode.ts';
import type { Question, Think } from '../src/thinker.ts';
import { aimStraight } from './pool-player.ts';

const rules = SETTINGS.lobby;

/** A whole bar with a clock that only moves when told. */
function bar(options: { failingSave?: boolean; think?: Think } = {}) {
  let now = 1_000_000;
  const db = openDatabase(':memory:');
  const results = createResults(db);
  if (options.failingSave) results.save = () => { throw new Error('disk full'); };
  const logs: any[] = [];
  const lobby = createLobby({ results, now: () => now, count: createMetrics(db, () => now), log: (event, data) => { logs.push({ event, ...data }); }, modes: { coin: coinMode(), pool: poolMode() }, ...(options.think ? { think: options.think } : {}) });
  const people: any[] = [];
  const enter = (id: string) => {
    if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(id)) db.prepare('INSERT INTO users VALUES (?, ?, 1)').run(id, id);
    const got: any[] = [];
    const client: Client = {
      send: (t, d) => { got.push({ t, ...structuredClone(d) }); }, warn: (code) => { got.push({ t: 'ERROR', code }); }, replaced: () => { got.push({ t: 'REPLACED' }); },
    };
    const person = {
      id, got, awake: true, client,
      last: (t: string) => got.findLast((m) => m.t === t),
      out: () => { person.awake = false; lobby.disconnect(id, client); },
    };
    people.push(person);
    lobby.connect({ id, name: id }, client);
    return person;
  };
  /** Time passes with every awake tab sending its heartbeat. */
  const pass = (ms: number) => {
    for (const end = now + ms; now < end;) {
      now = Math.min(end, now + 1000);
      for (const p of people) if (p.awake) lobby.seen(p.id);
      lobby.tick();
    }
  };
  const table = () => {
    const a = enter('ana');
    const b = enter('beto');
    lobby.createRoom('ana', 'coin');
    lobby.joinRoom('beto', a.last('ROOM_STATE').code);
    return { a, b, id: a.last('MATCH_FOUND').match_id as string };
  };
  const turn = (p: any) => (p.last('STATE_UPDATE').state.turn === 0 ? 'ana' : 'beto');
  const pick = (id: string, who: string) => lobby.act(who, id, { type: 'pick', side: 'heads' });
  const playOut = (a: any, id: string) => { while (a.last('STATE_UPDATE').phase === 'ACTIVE') pick(id, turn(a)); };
  /** Time passes in silence, without heartbeats or ticks. */
  const silence = (ms: number) => { now += ms; };
  return { lobby, db, results, logs, enter, pass, silence, table, turn, pick, playOut, clock: () => now };
}
type Person = ReturnType<ReturnType<typeof bar>['enter']>;
const phase = (p: Person) => p.last('STATE_UPDATE').phase;

test('lobby: two friends play in a room, the Elo moves once and the rematch swaps who starts', () => {
  const { lobby, db, table, playOut } = bar();
  const { a, b, id } = table();
  assert.deepEqual(b.last('MATCH_FOUND').opponent, { name: 'ana', elo: 1200, is_bot: false });
  const starter = a.last('STATE_UPDATE').state.turn;
  playOut(a, id);
  const over = a.last('GAME_OVER');
  assert.equal(over.reason, 'score');
  assert.deepEqual([a, b].map((p) => p.last('GAME_OVER').elo.after).sort(), [1168, 1232]);
  assert.equal(a.last('GAME_OVER').elo.after, over.winner === 0 ? 1232 : 1168);
  lobby.rematch('ana', id, true);
  assert.deepEqual([b.last('REMATCH_STATUS').accepted, b.last('REMATCH_STATUS').open], [[true, false], true]);
  lobby.rematch('beto', id, true);
  assert.notEqual(a.last('MATCH_FOUND').match_id, id);
  assert.equal(a.last('STATE_UPDATE').state.turn, starter === 0 ? 1 : 0);
  assert.equal(a.last('MATCH_FOUND').opponent.elo, b.last('GAME_OVER').elo.after);
  assert.equal(db.prepare('SELECT count(*) AS n FROM matches').get()!.n, 1);
});

test('lobby: the queue pairs two people at once, and offers a bot after 20 s without moving the Elo', () => {
  const { lobby, db, enter, pass, clock, logs } = bar();
  const a = enter('ana');
  lobby.joinQueue('ana', 'coin');
  assert.equal(a.last('QUEUE_STATUS').bot_at, clock() + 20_000);
  const b = enter('beto');
  lobby.joinQueue('beto', 'coin');
  assert.equal(a.last('MATCH_FOUND').match_id, b.last('MATCH_FOUND').match_id);

  const c = enter('caro');
  lobby.joinQueue('caro', 'coin');
  pass(19_000);
  assert.equal(c.last('MATCH_FOUND'), undefined);
  pass(1000);
  const found = c.last('MATCH_FOUND');
  assert.equal(found.opponent.is_bot, true);
  for (let i = 0; i < 200 && !c.last('GAME_OVER'); i++) {
    if (c.last('STATE_UPDATE').state.turn === 0) lobby.act('caro', found.match_id, { type: 'pick', side: 'tails' });
    pass(1000);
  }
  assert.equal(c.last('GAME_OVER').reason, 'score');
  assert.equal('elo' in c.last('GAME_OVER'), false);
  assert.equal(db.prepare('SELECT count(*) AS n FROM ratings').get()!.n, 0);
  assert.equal(logs.filter((l) => l.bot).length, 1);
  lobby.rematch('caro', found.match_id, true);
  assert.equal(c.last('MATCH_FOUND').opponent.name, found.opponent.name);
});

test('lobby: leaving the queue or closing the tab cancels the wait', () => {
  const { lobby, enter, pass } = bar();
  const a = enter('ana');
  lobby.joinQueue('ana', 'coin');
  lobby.leaveQueue('ana');
  assert.equal(a.last('QUEUE_STATUS').state, 'idle');
  lobby.joinQueue('ana', 'coin');
  a.out();
  pass(30_000);
  assert.deepEqual(lobby.sizes(), { players: 0, rooms: 0, tables: 0, queue: 0 });
});

test('lobby: whoever is in a hidden tab does not get a rival from the queue', () => {
  const { lobby, enter, pass } = bar();
  const a = enter('ana');
  lobby.joinQueue('ana', 'coin');
  a.awake = false;
  pass(13_000);
  const b = enter('beto');
  lobby.joinQueue('beto', 'coin');
  assert.equal(b.last('MATCH_FOUND'), undefined);
  a.awake = true;
  pass(1000);
  assert.equal(b.last('MATCH_FOUND').opponent.name, 'ana');
});

test('lobby: sharing the link can hide or even cut the host, and the match waits', () => {
  const { lobby, enter, pass } = bar();
  const a = enter('ana');
  lobby.createRoom('ana', 'coin');
  const { code } = a.last('ROOM_STATE');
  a.out();
  pass(5 * 60_000);
  const b = enter('beto');
  lobby.joinRoom('beto', ` ${code.toLowerCase()} `);
  assert.equal(phase(b), 'WAITING');
  assert.equal(b.last('PLAYER_STATUS').status, 'offline');
  const back = enter('ana');
  assert.equal(back.last('MATCH_FOUND').opponent.name, 'beto');
  assert.equal(phase(back), 'ACTIVE');
  assert.equal(phase(b), 'ACTIVE');
});

test('lobby: a room lasts while its host is looking, and 10 minutes without them', () => {
  const { lobby, enter, pass } = bar();
  const a = enter('ana');
  lobby.createRoom('ana', 'coin');
  pass(15 * 60_000);
  assert.equal(lobby.sizes().rooms, 1);
  a.out();
  pass(rules.roomTtlMs - 1000);
  assert.equal(lobby.sizes().rooms, 1);
  pass(1000);
  assert.deepEqual(lobby.sizes(), { players: 0, rooms: 0, tables: 0, queue: 0 });
});

test('lobby: a third friend is told the room is full, and a wrong code does not exist', () => {
  const { lobby, enter, table } = bar();
  const { a } = table();
  const c = enter('caro');
  lobby.joinRoom('caro', 'ZZZZZ');
  assert.equal(c.last('ERROR').code, 'ROOM_NOT_FOUND');
  lobby.joinRoom('caro', a.last('ROOM_STATE').code);
  assert.equal(c.last('ERROR').code, 'ROOM_FULL');
  assert.equal(lobby.sizes().tables, 1);
});

test('lobby: a cut pauses, coming back restores everything and the grace period decides', () => {
  const { table, pass, pick, turn, enter } = bar();
  const { a, b, id } = table();
  pick(id, turn(a));
  const { state } = b.last('STATE_UPDATE');
  b.out();
  assert.equal(phase(a), 'PAUSED');
  assert.deepEqual([a.last('PLAYER_STATUS').seat, a.last('PLAYER_STATUS').status], [1, 'offline']);
  assert.ok(a.last('PLAYER_STATUS').grace_until);
  pass(29_000);
  const back = enter('beto');
  // First the table, then what changes in it.
  assert.deepEqual(back.got.slice(0, 3).map((m) => m.t), ['LOBBY_STATE', 'MATCH_FOUND', 'STATE_UPDATE']);
  assert.deepEqual(back.last('STATE_UPDATE').state, state);
  assert.equal(phase(a), 'ACTIVE');
  back.out();
  pass(30_000);
  assert.deepEqual([a.last('GAME_OVER').winner, a.last('GAME_OVER').reason], [0, 'disconnect']);
  // Coming back late still shows how it ended, and the rematch.
  const late = enter('beto');
  assert.equal(late.last('GAME_OVER').winner, 0);
  assert.equal(late.last('REMATCH_STATUS').open, true);
});

test('lobby: a new connection replaces the old one without pausing the match', () => {
  const { lobby, table, enter, logs } = bar();
  const { a, b, id } = table();
  const second = enter('beto');
  assert.ok(b.last('REPLACED'));
  assert.equal(second.last('MATCH_FOUND').match_id, id);
  lobby.disconnect('beto', b.client);
  assert.equal(phase(a), 'ACTIVE');
  assert.ok(logs.some((l) => l.event === 'replaced' && l.match_id === id && l.seat === 1));
});

test('lobby: refuses other matches, other turns and cheating after the end', () => {
  const { lobby, enter, table, pick, turn, playOut } = bar();
  const { a, b, id } = table();
  const c = enter('caro');
  pick(id, 'caro');
  assert.equal(c.last('ERROR').code, 'INVALID_ACTION');
  const waiting = turn(a) === 'ana' ? b : a;
  pick(id, waiting.id);
  assert.equal(waiting.last('ERROR').code, 'NOT_YOUR_TURN');
  const errors = () => b.got.filter((m) => m.t === 'ERROR').length;
  const before = errors();
  lobby.act('beto', id, { type: 'pick', side: 'heads', score: [0, 3] });
  lobby.rematch('beto', id, true);
  lobby.joinQueue('beto', 'coin');
  lobby.createRoom('beto', 'coin');
  assert.equal(errors(), before + 4);
  assert.equal(lobby.canRename('beto'), false);
  playOut(a, id);
  const { score } = b.last('STATE_UPDATE').state;
  pick(id, 'ana');
  pick(id, 'beto');
  assert.deepEqual(b.last('STATE_UPDATE').state.score, score);
  assert.equal(lobby.canRename('beto'), true);
});

test('lobby: games that are not ready cannot be chosen', () => {
  const { lobby, enter } = bar();
  const a = enter('ana');
  lobby.joinQueue('ana', 'pingpong');
  assert.equal(a.last('ERROR').code, 'INVALID_ACTION');
});

test('lobby: pool against the bot goes on until somebody wins, and the bot waits for the balls to stop', () => {
  const { lobby, enter, pass, logs } = bar();
  const a = enter('ana');
  lobby.joinQueue('ana', 'pool');
  pass(20_000);
  const { match_id: id, opponent } = a.last('MATCH_FOUND');
  assert.equal(opponent.is_bot, true);
  for (let i = 0; i < 5000 && !a.last('GAME_OVER'); i++) {
    const { state, match_time } = a.last('STATE_UPDATE');
    if (state.turn === 0) {
      if (match_time < state.turn_starts_at) pass(state.turn_starts_at - match_time);
      lobby.act('ana', id, aimStraight(state, 0, (i % 97) / 97));
    }
    pass(1000);
  }
  assert.ok(a.last('GAME_OVER'), 'it never ended');
  const shots = a.got.flatMap((m) => (m.t === 'STATE_UPDATE' ? m.events.filter((e: any) => e.type === 'shot').map((e: any) => ({ seat: e.seat, at: m.match_time, ends: m.match_time + e.duration_ms })) : []));
  assert.ok(shots.some((s) => s.seat === 1), 'the bot never shot');
  for (const [i, shot] of shots.entries()) assert.ok(i === 0 || shot.at >= shots[i - 1]!.ends, `shot ${i} came before the balls stopped`);
  assert.equal(logs.some((l) => l.event === 'rejected'), false);
});

test('lobby: whoever comes back in the middle of a shot sees the balls at rest, and the turn loses no time', () => {
  const { lobby, enter, silence } = bar();
  const a = enter('ana');
  enter('beto');
  lobby.createRoom('ana', 'pool');
  lobby.joinRoom('beto', a.last('ROOM_STATE').code);
  const id = a.last('MATCH_FOUND').match_id;
  const shooter = a.last('STATE_UPDATE').state.turn === 0 ? 'ana' : 'beto';
  lobby.act(shooter, id, { type: 'shot', angle: 0, power: 1, spin: { x: 0, y: 0 } });
  const after = a.last('STATE_UPDATE');
  assert.equal(after.events[0].type, 'shot');
  silence(500);
  a.out();
  silence(5000);
  const back = enter('ana');
  const seen = back.last('STATE_UPDATE');
  assert.equal(seen.phase, 'ACTIVE');
  assert.deepEqual(seen.state, after.state);
  assert.deepEqual(seen.events, []);
  assert.equal(seen.match_time, after.match_time + 500);
});

test('lobby: leaving gives the win to the rival and closes the rematch', () => {
  const { lobby, table, pick, turn } = bar();
  const { a, b, id } = table();
  pick(id, turn(a));
  lobby.leaveMatch('ana', id);
  assert.deepEqual([b.last('GAME_OVER').winner, b.last('GAME_OVER').reason], [1, 'left']);
  assert.equal(b.last('REMATCH_STATUS').open, false);
  assert.equal(a.last('GAME_OVER').winner, 1);
  lobby.rematch('beto', id, true);
  assert.equal(b.last('ERROR').code, 'INVALID_ACTION');
});

test('lobby: going somewhere else, saying no or letting time pass turns the rematch down', () => {
  for (const decline of ['queue', 'no', 'time']) {
    const { lobby, table, playOut, pass } = bar();
    const { a, b, id } = table();
    playOut(a, id);
    if (decline === 'queue') lobby.joinQueue('ana', 'coin');
    if (decline === 'no') lobby.rematch('ana', id, false);
    if (decline === 'time') pass(rules.rematchMs);
    assert.equal(b.last('REMATCH_STATUS').open, false, decline);
    assert.equal(lobby.sizes().tables, 0, decline);
    assert.equal(lobby.sizes().rooms, 0, decline);
    lobby.createRoom('beto', 'coin');
    assert.ok(b.last('ROOM_STATE'), decline);
  }
});

test('lobby: a restart voids the matches and nobody loses Elo', () => {
  const { lobby, db, table, pick, turn } = bar();
  const { a, id } = table();
  pick(id, turn(a));
  lobby.close();
  assert.deepEqual([a.last('GAME_OVER').reason, 'winner' in a.last('GAME_OVER'), 'elo' in a.last('GAME_OVER')], ['restart', false, false]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM ratings').get()!.n, 0);
});

test('lobby: if the result cannot be saved, the players still see how it ended', (t) => {
  t.mock.method(console, 'error', () => {});
  const { table, playOut, logs } = bar({ failingSave: true });
  const { a, id } = table();
  playOut(a, id);
  assert.equal(a.last('GAME_OVER').reason, 'score');
  assert.ok(logs.some((l) => l.event === 'internal_error' && l.match_id === id));
});

test('lobby: the counters show who plays and who waits, once per second at most', () => {
  const { lobby, enter, table, pass, silence } = bar();
  table();
  const c = enter('caro');
  lobby.joinQueue('caro', 'coin');
  pass(2000);
  assert.deepEqual(c.last('LOBBY_STATE').tables[0], { game: 'coin', playing: 2, queued: 1 });
  const before = c.got.length;
  pass(5000);
  assert.equal(c.got.length, before);
  const sent = () => c.got.filter((m) => m.t === 'LOBBY_STATE').length;
  const start = sent();
  for (let i = 0; i < 20; i++) {
    if (i % 2) lobby.joinQueue('caro', 'coin'); else lobby.leaveQueue('caro');
    silence(100);
    lobby.tick();
  }
  assert.ok(sent() - start >= 1 && sent() - start <= 2, `${sent() - start} in 2 s`);
});

test('lobby: nothing is left behind when everybody goes away', () => {
  const { lobby, table, enter, pass } = bar();
  const { a, b } = table();
  const c = enter('caro');
  lobby.createRoom('caro', 'coin');
  for (const p of [a, b, c]) p.out();
  pass(rules.roomTtlMs + rules.rematchMs + 60_000);
  assert.deepEqual(lobby.sizes(), { players: 0, rooms: 0, tables: 0, queue: 0 });
});

test('results: saving the same match twice moves the Elo only once', () => {
  const db = openDatabase(':memory:');
  db.exec("INSERT INTO users VALUES ('a', 'a', 1), ('b', 'b', 1)");
  const results = createResults(db);
  const match = { id: 'm', game: 'coin', reason: 'score', winner: 0 as const, startedAt: 1, endedAt: 2, players: [{ userId: 'a', rtt: 40 }, { userId: 'b', rtt: null }] as [any, any] };
  assert.deepEqual(results.save(match), [{ before: 1200, after: 1232 }, { before: 1200, after: 1168 }]);
  assert.equal(results.save(match), null);
  assert.deepEqual({ ...results.rating('a', 'coin') }, { elo: 1232, gamesPlayed: 1 });
  assert.deepEqual({ ...results.rating('a', 'pool') }, { elo: 1200, gamesPlayed: 0 });
});

test('lobby: whoever arrives late sees the right counters', () => {
  const { lobby, enter, pass } = bar();
  enter('ana');
  pass(2000);
  lobby.joinQueue('ana', 'coin');
  const late = enter('nico');
  assert.equal(late.last('LOBBY_STATE').tables[0].queued, 1);
  lobby.leaveQueue('ana');
  pass(2000);
  assert.equal(late.last('LOBBY_STATE').tables[0].queued, 0);
});

test('lobby: a host who has been silent for a few seconds has to show up before the match starts', () => {
  const { lobby, enter, silence } = bar();
  const a = enter('ana');
  lobby.createRoom('ana', 'coin');
  silence(4000);
  const b = enter('beto');
  lobby.joinRoom('beto', a.last('ROOM_STATE').code);
  assert.equal(phase(b), 'WAITING');
  assert.equal(b.last('PLAYER_STATUS').status, 'hidden');
  // The client answers MATCH_FOUND with a heartbeat, if it is running.
  lobby.seen('ana');
  assert.equal(phase(b), 'ACTIVE');
  assert.equal(b.last('PLAYER_STATUS').status, 'online');
});

test('lobby: a guest who opened the link and left does not block the room', () => {
  const { lobby, enter, pass, logs } = bar();
  const a = enter('ana');
  lobby.createRoom('ana', 'coin');
  const { code } = a.last('ROOM_STATE');
  a.out();
  const first = enter('beto');
  lobby.joinRoom('beto', code);
  first.out();
  const second = enter('beto2');
  lobby.joinRoom('beto2', code);
  assert.equal(second.last('ERROR'), undefined);
  const back = enter('ana');
  assert.equal(back.last('MATCH_FOUND').opponent.name, 'beto2');
  assert.equal(phase(back), 'ACTIVE');
  assert.ok(logs.some((l) => l.reason === 'guest_replaced'));
  // Once it started, nobody can take a chair.
  second.out();
  const third = enter('caro');
  lobby.joinRoom('caro', code);
  assert.equal(third.last('ERROR').code, 'ROOM_FULL');
  pass(rules.roomTtlMs);
  assert.equal(lobby.sizes().rooms, 0);
});

test('lobby: a hidden guest who loses the chair is told, instead of waiting forever', () => {
  const { lobby, enter, pass } = bar();
  const a = enter('ana');
  lobby.createRoom('ana', 'coin');
  const { code } = a.last('ROOM_STATE');
  a.out();
  const first = enter('beto');
  lobby.joinRoom('beto', code);
  const { match_id } = first.last('MATCH_FOUND');
  first.awake = false;
  pass(rules.hiddenAfterMs + 1000);
  enter('caro');
  lobby.joinRoom('caro', code);
  assert.deepEqual(first.last('GAME_OVER'), { t: 'GAME_OVER', match_id, reason: 'seat_taken' });
});

test('lobby: if the Elo cannot be read, people still get to play', () => {
  const { lobby, results, enter, pass, logs } = bar();
  const a = enter('ana');
  lobby.joinQueue('ana', 'coin');
  results.rating = () => { throw new Error('disk error'); };
  pass(20_000);
  assert.equal(a.last('MATCH_FOUND').opponent.is_bot, true);
  assert.ok(logs.some((l) => l.event === 'internal_error'));
});

test('lobby: after the end, each one knows if the rival is still there', () => {
  const { lobby, table, playOut, enter } = bar();
  const { a, b, id } = table();
  playOut(a, id);
  lobby.rematch('ana', id, true);
  a.out();
  assert.equal(b.last('PLAYER_STATUS').status, 'offline');
  assert.deepEqual(b.last('REMATCH_STATUS').accepted, [false, false]);
  b.out();
  const ana = enter('ana');
  assert.equal(ana.last('PLAYER_STATUS').status, 'offline');
  const beto = enter('beto');
  assert.equal(ana.last('PLAYER_STATUS').status, 'online');
  assert.equal(beto.last('PLAYER_STATUS'), undefined);
});

test('lobby: whoever missed the end is told when they come back, once', () => {
  const { lobby, table, pick, turn, enter, pass } = bar();
  const { a, b, id } = table();
  pick(id, turn(a));
  b.out();
  lobby.leaveMatch('ana', id);
  assert.equal(lobby.placeOf('beto'), 'hub');
  const back = enter('beto');
  assert.deepEqual([back.last('GAME_OVER').winner, back.last('GAME_OVER').reason], [1, 'left']);
  back.out();
  assert.equal(enter('beto').last('GAME_OVER'), undefined);
  pass(rules.roomTtlMs);
  assert.equal(lobby.sizes().tables, 0);
});

test('lobby: the end nobody comes back to see is forgotten', () => {
  const { lobby, table, pick, turn, pass } = bar();
  const { a, b, id } = table();
  pick(id, turn(a));
  b.out();
  lobby.leaveMatch('ana', id);
  a.out();
  pass(rules.roomTtlMs + 1000);
  assert.equal(lobby.sizes().players, 0);
});

test('lobby: says where each player is, so a page that comes back knows what to show', () => {
  const { lobby, enter, table } = bar();
  table();
  enter('caro');
  assert.deepEqual([lobby.placeOf('ana'), lobby.placeOf('caro'), lobby.placeOf('nobody')], ['match', 'hub', 'hub']);
  lobby.joinQueue('caro', 'coin');
  assert.equal(lobby.placeOf('caro'), 'queue');
  lobby.createRoom('caro', 'coin');
  assert.equal(lobby.placeOf('caro'), 'room');
});

test('metrics: queue, cuts, returns and rematches are counted once each', () => {
  const { lobby, db, enter, pass, table, playOut } = bar();
  const counted = () => Object.fromEntries(db.prepare('SELECT type, count(*) AS n FROM events GROUP BY type').all().map((r) => [r.type, r.n]));
  const { a, b, id } = table();
  pass(1000);
  b.out();
  enter('beto');
  // Another tab takes the place of the first one: nobody was cut.
  enter('beto');
  pass(1000);
  assert.deepEqual(counted(), { game_start: 1, disconnect: 1, reconnect_ok: 1 });
  playOut(a, id);
  lobby.rematch('ana', id, true);
  lobby.rematch('ana', id, true);
  lobby.leaveMatch('ana', id);
  lobby.joinQueue('ana', 'coin');
  lobby.leaveQueue('ana');
  lobby.leaveQueue('ana');
  assert.deepEqual(counted(), { game_start: 1, disconnect: 1, reconnect_ok: 1, rematch_click: 1, queue_join: 1, queue_cancel: 1 });
});

test('lobby: going back to the bar after the rival left is not an error', () => {
  const { lobby, pass, table, playOut } = bar();
  const { a, b, id } = table();
  pass(1000);
  playOut(a, id);
  lobby.leaveMatch('beto', id);
  lobby.leaveMatch('ana', id);
  assert.equal(a.last('ERROR'), undefined);
  assert.equal(b.last('ERROR'), undefined);
});

test('lobby: an end sent to a dead connection is told again on coming back', () => {
  const { lobby, enter, pass, table, playOut } = bar();
  const { a, b, id } = table();
  pass(1000);
  // The phone lost the network, but the server has not noticed yet.
  b.awake = false;
  playOut(a, id);
  pass(3000);
  b.out();
  pass(rules.rematchMs + 1000);
  const back = enter('beto');
  assert.equal(back.last('GAME_OVER').match_id, id);
  // Once told, never again.
  lobby.seen('beto');
  back.out();
  assert.equal(enter('beto').last('GAME_OVER'), undefined);
});

test('lobby: whoever leaves already knows how it ended', () => {
  const { lobby, enter, pass, table, turn, pick } = bar();
  const { a, id } = table();
  pass(1000);
  pick(id, turn(a));
  lobby.leaveMatch('ana', id);
  assert.equal(a.last('GAME_OVER').reason, 'left');
  a.out();
  assert.equal(enter('ana').last('GAME_OVER'), undefined);
});

/** Matches of pool already won, against a bot. */
function winPool({ results }: Pick<ReturnType<typeof bar>, 'results'>, userId: string, wins: number) {
  for (let i = 0; i < wins; i++) {
    results.save({ id: `${userId}-${i}`, game: 'pool', reason: 'eight', winner: 1, startedAt: 1, endedAt: 2, players: [{ userId: null, rtt: null }, { userId, rtt: null }] });
  }
}
const chosen = (p: Person) => { const { table, cues } = p.last('STATE_UPDATE').state; return { table, cue: cues[p.last('MATCH_FOUND').seat] }; };

test('lobby: whoever creates the room chooses the table, and each one brings their own cue, also to the rematch', () => {
  const place = bar();
  const { lobby, enter } = place;
  const a = enter('ana');
  const b = enter('beto');
  winPool(place, 'ana', 5);
  winPool(place, 'beto', 1);
  lobby.createRoom('ana', 'pool', { table: 'worn', tool: 'breaker' });
  lobby.joinRoom('beto', a.last('ROOM_STATE').code, { table: 'back', tool: 'light' });
  for (let i = 0; i < 2; i++) {
    assert.deepEqual([chosen(a), chosen(b)], [{ table: 'worn', cue: 'breaker' }, { table: 'worn', cue: 'light' }]);
    const id = a.last('MATCH_FOUND').match_id;
    lobby.act(a.last('STATE_UPDATE').state.turn === 0 ? 'ana' : 'beto', id, { type: 'shot', angle: 0, power: 1, spin: { x: 0, y: 0 } });
    // Leaving would close the table, so somebody runs out of time.
    while (!a.last('GAME_OVER') || a.last('GAME_OVER').match_id !== id) place.pass(10_000);
    for (const who of ['ana', 'beto']) lobby.rematch(who, id, true);
  }
});

test('lobby: a quick match uses the easier table of the two, and against a bot the chosen one', () => {
  const place = bar();
  const { lobby, enter, pass } = place;
  const [a, b, c] = [enter('ana'), enter('beto'), enter('caro')];
  winPool(place, 'ana', 10);
  winPool(place, 'beto', 2);
  winPool(place, 'caro', 5);
  lobby.joinQueue('ana', 'pool', { table: 'tournament', tool: 'master' });
  lobby.joinQueue('beto', 'pool', { table: 'house', tool: 'light' });
  assert.deepEqual([chosen(a), chosen(b)], [{ table: 'house', cue: 'master' }, { table: 'house', cue: 'light' }]);
  lobby.joinQueue('caro', 'pool', { table: 'worn', tool: 'light' });
  pass(20_000);
  assert.deepEqual(c.last('STATE_UPDATE').state.cues, ['light', 'bar']);
  assert.equal(chosen(c).table, 'worn');
});

test('lobby: what is still closed is refused, and nobody loses their place for asking', () => {
  const place = bar();
  const { lobby, enter } = place;
  const a = enter('ana');
  const b = enter('beto');
  winPool(place, 'ana', 4);
  lobby.createRoom('ana', 'pool');
  const { code } = a.last('ROOM_STATE');
  lobby.createRoom('ana', 'pool', { table: 'worn', tool: 'bar' });
  lobby.joinQueue('ana', 'pool', { table: 'back', tool: 'master' });
  assert.equal(a.got.filter((m) => m.t === 'ERROR' && m.code === 'INVALID_ACTION').length, 2);
  lobby.joinRoom('beto', code, { table: 'back', tool: 'light' });
  assert.equal(b.last('ERROR').code, 'INVALID_ACTION');
  assert.equal(b.last('MATCH_FOUND'), undefined);
  // Without choosing, the first ones.
  lobby.joinRoom('beto', code);
  assert.deepEqual(chosen(b), { table: 'back', cue: 'bar' });
});

test('lobby: coin has nothing to choose, so a choice for pool does not get in the way', () => {
  const { lobby, enter } = bar();
  const a = enter('ana');
  const b = enter('beto');
  lobby.createRoom('ana', 'coin');
  lobby.joinRoom('beto', a.last('ROOM_STATE').code, { table: 'tournament', tool: 'master' });
  assert.equal(b.last('MATCH_FOUND').game, 'coin');
});

test('lobby: wins are told when entering and when a match ends, only the own ones and of that game', () => {
  const place = bar();
  const { lobby, results, enter } = place;
  const a = enter('ana');
  const b = enter('beto');
  winPool(place, 'ana', 2);
  results.save({ id: 'void', game: 'pool', reason: 'no_show', winner: null, startedAt: 1, endedAt: 2, players: [{ userId: 'ana', rtt: null }, { userId: 'beto', rtt: null }] });
  results.save({ id: 'coin', game: 'coin', reason: 'score', winner: 0, startedAt: 1, endedAt: 2, players: [{ userId: 'ana', rtt: null }, { userId: 'beto', rtt: null }] });
  assert.deepEqual([lobby.winsOf('ana'), lobby.winsOf('beto')], [[{ game: 'pool', wins: 2 }], [{ game: 'pool', wins: 0 }]]);
  lobby.createRoom('ana', 'pool');
  lobby.joinRoom('beto', a.last('ROOM_STATE').code);
  const id = a.last('MATCH_FOUND').match_id;
  lobby.act(a.last('STATE_UPDATE').state.turn === 0 ? 'ana' : 'beto', id, { type: 'shot', angle: 0, power: 1, spin: { x: 0, y: 0 } });
  lobby.leaveMatch('beto', id);
  assert.deepEqual([a, b].map((p) => p.last('GAME_OVER').wins), [3, 0]);
});

test('lobby: if the wins cannot be read, the first table and cue still work', () => {
  const { lobby, results, enter, pass } = bar();
  const a = enter('ana');
  results.wins = () => { throw new Error('disk error'); };
  assert.deepEqual(lobby.winsOf('ana'), [{ game: 'pool', wins: 0 }]);
  lobby.joinQueue('ana', 'pool', { table: 'back', tool: 'bar' });
  pass(20_000);
  lobby.leaveMatch('ana', a.last('MATCH_FOUND').match_id);
  assert.equal('wins' in a.last('GAME_OVER'), false);
});

/** Ana against a bot in pool, whoever starts. */
function againstBot(options: Parameters<typeof bar>[0] = {}) {
  const b = bar(options);
  const a = b.enter('ana');
  b.lobby.joinQueue('ana', 'pool');
  b.pass(20_000);
  const level = () => b.logs.findLast((l) => l.event === 'match_start' && l.bot).level;
  return { ...b, a, level, id: () => a.last('MATCH_FOUND').match_id as string };
}
/** Until somebody has shot: before that, leaving voids the match. */
function untilStarted({ a, lobby, pass, id }: ReturnType<typeof againstBot>) {
  for (let i = 0; i < 100 && a.last('STATE_UPDATE').state.breaking; i++) {
    const { state } = a.last('STATE_UPDATE');
    if (state.turn === 0) lobby.act('ana', id(), aimStraight(state, 0, 0.5));
    pass(1000);
  }
  assert.equal(a.last('STATE_UPDATE').state.breaking, false);
}

test('lobby: the bot starts at the level of the Elo, and each match moves it one, without moving the Elo', () => {
  const b = againstBot();
  assert.equal(b.level(), 2);
  untilStarted(b);
  b.lobby.leaveMatch('ana', b.id());
  assert.equal(b.results.botLevel('ana', 'pool', 5), 1);
  assert.deepEqual({ ...b.results.rating('ana', 'pool') }, { elo: 1200, gamesPlayed: 0 });
  b.lobby.joinQueue('ana', 'pool');
  b.pass(20_000);
  assert.equal(b.level(), 1);
});

test('lobby: a match against the bot that never started does not move its level', () => {
  const b = againstBot();
  b.lobby.close();
  assert.equal(b.a.last('GAME_OVER').reason, 'restart');
  assert.equal(b.results.botLevel('ana', 'pool', 5), 2);
});

test('results: the level of the bot goes by the Elo at first, then up and down one, between the first and the last, and only once per match', () => {
  const { results, db, enter } = bar();
  enter('ana');
  enter('beto');
  for (const [elo, level] of [[1099, 1], [1100, 2], [1249, 2], [1250, 3], [1399, 3], [1400, 4], [2000, 4]] as const) {
    db.prepare("INSERT OR REPLACE INTO ratings (user_id, game, elo, games_played) VALUES ('ana', 'pool', ?, 9)").run(elo);
    assert.equal(results.botLevel('ana', 'pool', 5), level, String(elo));
  }
  const play = (id: string, level: number, winner: Seat | null) => {
    results.save({ id, game: 'pool', reason: 'eight', winner, startedAt: 1, endedAt: 2, players: [{ userId: null, rtt: null }, { userId: 'ana', rtt: null }], bot: { level, levels: 5 } });
    return results.botLevel('ana', 'pool', 5);
  };
  assert.equal(play('a', 4, 1), 5);
  assert.equal(play('a', 4, 0), 5);
  assert.equal(play('b', 5, 1), 5);
  assert.equal(play('c', 5, null), 5);
  assert.equal(play('d', 5, 0), 4);
  assert.equal(play('e', 1, 0), 1);
  assert.deepEqual({ ...results.rating('ana', 'pool') }, { elo: 2000, gamesPlayed: 9 });
  // A match between people changes the Elo and keeps the level.
  results.save({ id: 'f', game: 'pool', reason: 'eight', winner: 0, startedAt: 1, endedAt: 2, players: [{ userId: 'ana', rtt: null }, { userId: 'beto', rtt: null }] });
  assert.equal(results.rating('ana', 'pool').gamesPlayed, 10);
  assert.equal(results.botLevel('ana', 'pool', 5), 1);
});

test('lobby: an answer that comes late, or never, does not break the match, and the bot asks again', () => {
  const asked: { question: Question; answer: (actions: unknown[] | null) => void }[] = [];
  const b = againstBot({ think: (question, answer) => { asked.push({ question, answer }); } });
  const { a, lobby, pass, id } = b;
  // It can be Ana's turn first.
  if (a.last('STATE_UPDATE').state.turn === 0) {
    lobby.act('ana', id(), { type: 'shot', angle: Math.PI, power: 0.1, spin: { x: 0, y: 0 } });
    pass(10_000);
  }
  // The match begins at the end of a tick, so the bot is asked in the next one.
  pass(1000);
  assert.equal(asked.length, 1);
  const { view, seat, level } = asked[0]!.question;
  assert.deepEqual([seat, level], [1, 2]);
  pass(10_000);
  assert.equal(asked.length, 1, 'it asks once and waits');
  asked[0]!.answer(null);
  pass(2000);
  assert.equal(asked.length, 2, 'it asks again');
  // The turn runs out while it thinks: what it wanted to do no longer counts.
  const seen = a.last('STATE_UPDATE').state;
  while (a.last('STATE_UPDATE').state.turn === 1) pass(1000);
  asked[1]!.answer([aimStraight(view as never, 1, 0.5)]);
  pass(2000);
  assert.deepEqual(a.last('STATE_UPDATE').state.balls, seen.balls);
  // Nor in its next turn, while it thinks about that one.
  while (a.last('STATE_UPDATE').state.turn === 0) pass(1000);
  pass(1000);
  assert.equal(asked.length, 3);
  asked[1]!.answer([aimStraight(view as never, 1, 0.5)]);
  pass(5000);
  assert.deepEqual(a.last('STATE_UPDATE').state.balls, seen.balls);
  assert.equal(b.logs.some((l) => l.event === 'internal_error'), false);
});
