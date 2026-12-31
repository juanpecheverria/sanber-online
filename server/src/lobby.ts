import { randomInt, randomUUID } from 'node:crypto';
import type { ErrorCode, ServerData, ServerMessage } from '../../protocol/src/index.ts';
import { other, type GameEvent, type GameMode, type Gear, type Seat, type Setup } from './game/mode.ts';
import { createModes } from './game/modes.ts';
import type { Log, LogData } from './log.ts';
import { Match, type MatchEvent } from './match.ts';
import type { Count } from './metrics.ts';
import { suggestName } from './names.ts';
import type { Results } from './results.ts';
import type { User } from './sessions.ts';
import { SETTINGS } from './settings.ts';
import type { Think } from './thinker.ts';

export type Game = ServerData<'MATCH_FOUND'>['game'];
export type Send = <T extends ServerMessage['t']>(t: T, d: ServerData<T>) => void;
/** One connection, seen from the lobby. */
export interface Client {
  send: Send;
  warn: (code: ErrorCode) => void;
  /** The same player connected from somewhere else. */
  replaced: () => void;
}

interface Player { user: User; client: Client | null; hidden: boolean; lastSeen: number; place: Place | null; missed: Missed | null; lastTable: string }
/** How a match ended, for somebody who was not there to see it. */
interface Missed { told: ServerData<'GAME_OVER'>; until: number }
/** A player is in one place at a time: entering another leaves the previous one. */
type Place = Queue | Room | Table;
interface Queue { kind: 'queue'; game: Game; gear: Gear; botAt: number }
interface Room { kind: 'room'; code: string; game: Game; gear: Gear; host: Player; expiresAt: number; table: Table | null }
interface Chair { player: Player | null; bot: string; elo: number; knowsEnd: boolean; rtt: { sum: number; count: number } }
/** A bot deciding, or waiting to look like a person. `actions` is null while it thinks. */
interface BotTurn { actsAt: number; actions: unknown[] | null }
interface Table {
  kind: 'table';
  id: string;
  game: Game;
  mode: GameMode<any, any, any>;
  match: Match<any, any, any>;
  chairs: [Chair, Chair];
  room: Room | null;
  setup: Setup;
  startedAt: number;
  /** Null when nobody here is a bot. */
  botLevel: number | null;
  botTurn: BotTurn | null;
  accepted: [boolean, boolean];
  /** Once the match is over: what each player was told, and until when a rematch can be accepted. */
  over: { closesAt: number; told: [ServerData<'GAME_OVER'>, ServerData<'GAME_OVER'>] } | null;
}

const SEATS = [0, 1] as const;
/** Without letters and numbers that look alike. */
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const GAMES: Game[] = ['coin', 'pool', 'pingpong'];
/** For the games where there is nothing to choose. */
const NO_GEAR: Gear = { table: '', tool: '' };

export interface LobbyOptions {
  results: Results;
  log: Log;
  count?: Count;
  now?: () => number;
  modes?: Partial<Record<Game, GameMode<any, any, any>>>;
  /** Without it, bots think right here: fine for tests, but it stops everything else. */
  think?: Think;
  rules?: typeof SETTINGS.lobby;
}

/** Rooms, queue, matches and rematches. It does not know which game is played, nor about sockets. */
export function createLobby({ results, log, count = () => {}, now = Date.now, modes = createModes(), think, rules = SETTINGS.lobby }: LobbyOptions) {
  const ask: Think = think ?? (({ game, view, seat, level, seed }, answer) => answer(modes[game as Game]!.bot.think(view, seat, level, seed)));
  const players = new Map<string, Player>();
  const rooms = new Map<string, Room>();
  const tables = new Set<Table>();
  let queue: Player[] = [];
  let lastCounts = '';
  let countsAt = -Infinity;

  const seatOf = (table: Table, player: Player): Seat => (table.chairs[0].player === player ? 0 : 1);
  const nameOf = ({ player, bot }: Chair) => player?.user.name ?? bot;
  const isPlaying = (player: Player) => player.place?.kind === 'table' && !player.place.match.over;
  const isLooking = (player: Player) => player.client !== null && !player.hidden;
  const presenceOf = (player: Player) => (!player.client ? 'offline' : player.hidden ? 'hidden' : 'online');
  const toSeat = <T extends ServerMessage['t']>(table: Table, seat: Seat, t: T, d: ServerData<T>) => table.chairs[seat].player?.client?.send(t, d);
  const toBoth = <T extends ServerMessage['t']>(table: Table, t: T, d: ServerData<T>) => { for (const seat of SEATS) toSeat(table, seat, t, d); };

  function counts(): ServerData<'LOBBY_STATE'> {
    const playing = (game: Game) => [...tables].filter((t) => t.game === game && !t.match.over)
      .reduce((sum, t) => sum + t.chairs.filter((c) => c.player).length, 0);
    return { tables: GAMES.map((game) => ({ game, playing: playing(game), queued: queue.filter((p) => (p.place as Queue).game === game).length })) };
  }

  function sendCountsTo(player: Player): void {
    player.client?.send('LOBBY_STATE', counts());
    // They may have seen something newer than the last broadcast, so the next one cannot be skipped.
    lastCounts = '';
  }

  function ratingOf(player: Player, game: Game): number {
    try { return results.rating(player.user.id, game).elo; } catch (error) {
      // Only what is shown: the real change is computed when saving. Playing matters more.
      console.error(error);
      log('internal_error', { user_id: player.user.id, reason: (error as Error).message });
      return SETTINGS.elo.initial;
    }
  }

  function botLevelOf(player: Player, game: Game): number {
    const { levels } = modes[game]!.bot;
    if (levels === 1) return 1;
    try { return results.botLevel(player.user.id, game, levels); } catch (error) {
      console.error(error);
      log('internal_error', { user_id: player.user.id, reason: (error as Error).message });
      return 1;
    }
  }

  /** Null if it could not be read. */
  function winsOf(userId: string, game: Game): number | null {
    try { return results.wins(userId, game); } catch (error) {
      console.error(error);
      log('internal_error', { user_id: userId, reason: (error as Error).message });
      return null;
    }
  }

  /** What a player will use, or null when they asked for something that is still closed. */
  function gearOf(player: Player, game: Game, asked?: Gear): Gear | null {
    const gear = modes[game]!.gear;
    if (!gear) return NO_GEAR;
    return !asked || gear.isOpen(asked, winsOf(player.user.id, game) ?? 0) ? asked ?? gear.first : null;
  }

  /** Players that are gone and hold no place are forgotten. */
  function forget(player: Player): void {
    if (!player.client && !player.place && !player.missed && players.get(player.user.id) === player) players.delete(player.user.id);
  }

  function leavePlace(player: Player): void {
    const { place } = player;
    if (place?.kind === 'table') return closeTable(place, player);
    player.place = null;
    if (place?.kind === 'queue') {
      queue = queue.filter((p) => p !== player);
      count('queue_cancel', { userId: player.user.id, game: place.game });
      player.client?.send('QUEUE_STATUS', { game: place.game, state: 'idle' });
    } else if (place) rooms.delete(place.code);
  }

  /** Ends the wait for a rematch. */
  function closeTable(table: Table, leaver?: Player): void {
    tables.delete(table);
    if (table.room) rooms.delete(table.room.code);
    for (const seat of SEATS) {
      const { player, knowsEnd } = table.chairs[seat];
      if (!player) continue;
      player.place = null;
      player.lastTable = table.id;
      if (table.over && !knowsEnd && player !== leaver) player.missed = { told: table.over.told[seat], until: now() + rules.missedMs };
      if (player !== leaver) player.client?.send('REMATCH_STATUS', { match_id: table.id, accepted: table.accepted, open: false });
      forget(player);
    }
  }

  /**
   * Somebody opened the link and left before starting, for example from the browser inside WhatsApp.
   * Whoever comes with the link now takes that chair, so the room is never blocked.
   */
  function freeChair(room: Room): boolean {
    const table = room.table!;
    const guest = table.chairs.find((c) => c.player && c.player !== room.host)?.player;
    if (table.match.phase !== 'WAITING' || !guest || isLooking(guest)) return false;
    log('phase', { match_id: table.id, status: 'ABORTED', reason: 'guest_replaced' });
    tables.delete(table);
    guest.place = null;
    guest.lastTable = table.id;
    // They may be back later, and would wait forever for a match that is no longer theirs.
    guest.client?.send('GAME_OVER', { match_id: table.id, reason: 'seat_taken' });
    forget(guest);
    return true;
  }

  function startTable(game: Game, seated: [Player | string, Player | string], starter: Seat, room: Room | null, setup: Setup): void {
    const at = now();
    const chair = (who: Player | string): Chair => ({
      player: typeof who === 'string' ? null : who,
      bot: typeof who === 'string' ? who : '',
      elo: typeof who === 'string' ? SETTINGS.elo.initial : ratingOf(who, game),
      knowsEnd: false,
      rtt: { sum: 0, count: 0 },
    });
    const mode = modes[game]!;
    const human = seated.find((who) => typeof who !== 'string');
    const botLevel = human && seated.some((who) => typeof who === 'string') ? botLevelOf(human, game) : null;
    const table: Table = {
      kind: 'table', id: randomUUID(), game, mode, room, setup,
      match: new Match({ mode, setup, seed: randomInt(2 ** 32), starter, waitUntil: at + (room ? rules.roomTtlMs : rules.readyMs) }),
      chairs: [chair(seated[0]), chair(seated[1])],
      startedAt: at, botLevel, botTurn: null, accepted: [false, false], over: null,
    };
    tables.add(table);
    if (room) room.table = table;
    for (const seat of SEATS) {
      const { player } = table.chairs[seat];
      if (player) {
        player.place = table;
        // Only who spoke just now is surely there. The rest confirm it by answering MATCH_FOUND.
        if (at - player.lastSeen > rules.freshMs) player.hidden = true;
      }
      log('match_start', { match_id: table.id, seat, game, ...(player ? { user_id: player.user.id } : { bot: true, level: botLevel! }) });
    }
    for (const seat of SEATS) {
      const { player } = table.chairs[seat];
      table.match.setPresence(seat, player ? presenceOf(player) : 'online', at);
    }
    count('game_start', { matchId: table.id, game });
    writeEvents(table, table.match.drain());
    for (const seat of SEATS) sync(table, seat);
  }

  function sendState(table: Table, seat: Seat, events: GameEvent[]): void {
    const { match } = table;
    toSeat(table, seat, 'STATE_UPDATE', { match_id: table.id, phase: match.phase, match_time: match.matchTime(now()), server_time: now(), state: match.viewFor(seat), events });
  }

  /** Everything a player needs to draw the table from zero. */
  function sync(table: Table, seat: Seat): void {
    const rival = table.chairs[other(seat)];
    toSeat(table, seat, 'MATCH_FOUND', {
      match_id: table.id, game: table.game, seat, opponent: { name: nameOf(rival), elo: rival.elo, is_bot: !rival.player },
    });
    sendState(table, seat, []);
    const status = rival.player ? presenceOf(rival.player) : 'online';
    if (status !== 'online') toSeat(table, seat, 'PLAYER_STATUS', playerStatus(table, other(seat), status, table.match.graceUntil(other(seat))));
    if (!table.over) return;
    if (table.chairs[seat].player?.client) table.chairs[seat].knowsEnd = true;
    toSeat(table, seat, 'GAME_OVER', table.over.told[seat]);
    toSeat(table, seat, 'REMATCH_STATUS', { match_id: table.id, accepted: table.accepted, open: true });
  }

  const playerStatus = (table: Table, seat: Seat, status: ServerData<'PLAYER_STATUS'>['status'], graceUntil: number | null): ServerData<'PLAYER_STATUS'> =>
    ({ match_id: table.id, seat, status, ...(graceUntil === null ? {} : { grace_until: graceUntil }) });

  function writeEvents(table: Table, events: MatchEvent[]): void {
    for (const event of events) {
      if (event.kind === 'presence') {
        const userId = table.chairs[event.seat].player?.user.id;
        if (userId) log('presence', { match_id: table.id, seat: event.seat, user_id: userId, status: event.status });
      } else if (event.kind === 'phase') log('phase', { match_id: table.id, status: event.to, reason: event.reason });
    }
  }

  /** Tells both players, and the log, what just happened in the match. */
  function flush(table: Table): void {
    const events = table.match.drain();
    if (!events.length) return;
    writeEvents(table, events);
    for (const e of events) if (e.kind === 'presence') toBoth(table, 'PLAYER_STATUS', playerStatus(table, e.seat, e.status, e.graceUntil));
    if (events.some((e) => e.kind !== 'presence')) {
      const happened = events.flatMap((e) => (e.kind === 'game' ? [e.event] : []));
      for (const seat of SEATS) sendState(table, seat, happened);
    }
    if (table.match.over && !table.over) finish(table);
  }

  function finish(table: Table): void {
    const { match, chairs } = table;
    const at = now();
    let elo: ReturnType<Results['save']> = null;
    try {
      elo = results.save({
        id: table.id, game: table.game, reason: match.reason, winner: match.winner, startedAt: table.startedAt, endedAt: at,
        players: [0, 1].map((seat) => {
          const { player, rtt } = chairs[seat as Seat];
          return { userId: player?.user.id ?? null, rtt: rtt.count ? Math.round(rtt.sum / rtt.count) : null };
        }) as Parameters<Results['save']>[0]['players'],
        ...(table.botLevel !== null && table.mode.bot.levels > 1 ? { bot: { level: table.botLevel, levels: table.mode.bot.levels } } : {}),
      });
    } catch (error) {
      // The players still have to know how it ended.
      console.error(error);
      log('internal_error', { match_id: table.id, reason: (error as Error).message });
    }
    const wins = SEATS.map((seat) => {
      const { player } = chairs[seat];
      return player && table.mode.gear ? winsOf(player.user.id, table.game) : null;
    });
    const tell = (seat: Seat): ServerData<'GAME_OVER'> => ({
      match_id: table.id, reason: match.reason,
      ...(match.winner === null ? {} : { winner: match.winner }), ...(elo ? { elo: elo[seat] } : {}),
      ...(wins[seat] == null ? {} : { wins: wins[seat] }),
    });
    table.over = { closesAt: at + rules.rematchMs, told: [tell(0), tell(1)] };
    // A bot always wants another one.
    table.accepted = [!chairs[0].player, !chairs[1].player];
    // Sending it is not enough: the connection may be dead. They know once they say something, see `seen`.
    for (const seat of SEATS) toSeat(table, seat, 'GAME_OVER', table.over.told[seat]);
  }

  function setPresence(player: Player): void {
    if (player.place?.kind !== 'table') return;
    const table = player.place;
    if (table.over) {
      // The match no longer cares, but the rival is deciding whether to wait for a rematch.
      const seat = seatOf(table, player);
      toSeat(table, other(seat), 'PLAYER_STATUS', playerStatus(table, seat, presenceOf(player), null));
      if (player.client || !table.accepted[seat]) return;
      table.accepted[seat] = false;
      return toSeat(table, other(seat), 'REMATCH_STATUS', { match_id: table.id, accepted: table.accepted, open: true });
    }
    table.match.setPresence(seatOf(table, player), presenceOf(player), now());
    flush(table);
  }

  function playBot(table: Table, at: number): void {
    const seat = table.chairs[0].player ? 1 : 0;
    if (table.chairs[seat].player) return;
    const { bot } = table.mode;
    const view = table.match.viewFor(seat);
    if (table.match.phase !== 'ACTIVE' || !bot.canAct(view, seat, table.match.matchTime(at))) return void (table.botTurn = null);
    const wait = () => randomInt(bot.delayMs.min, bot.delayMs.max + 1);
    const turn = table.botTurn;
    if (!turn) {
      const started: BotTurn = table.botTurn = { actsAt: at + wait(), actions: null };
      // An answer that comes when the turn is over goes to `started`, and nobody looks at it.
      ask({ game: table.game, view, seat, level: table.botLevel!, seed: randomInt(2 ** 32) }, (actions) => { started.actions = actions ?? []; });
      return;
    }
    if (!turn.actions || at < turn.actsAt) return;
    const action = turn.actions.shift();
    // Nothing left and it can still act: it thinks again.
    if (action === undefined) table.botTurn = null;
    else {
      const result = table.match.act(seat, action, at);
      if (!result.ok) log('internal_error', { match_id: table.id, seat, code: result.code, reason: 'bot: invalid action' });
      if (turn.actions.length) turn.actsAt = at + wait();
      else table.botTurn = null;
    }
  }

  function runQueue(at: number): void {
    for (const game of GAMES) {
      // Somebody who is not looking would leave the other one waiting.
      const ready = queue.filter((p) => (p.place as Queue).game === game && isLooking(p));
      while (ready.length) {
        const [first, second] = ready.splice(0, 2) as [Player, Player?];
        if (!second && at < (first.place as Queue).botAt) break;
        queue = queue.filter((p) => p !== first && p !== second);
        const mine = (first.place as Queue).gear;
        const { first: start = NO_GEAR, easier } = modes[game]!.gear ?? {};
        const theirs = second ? (second.place as Queue).gear : { ...start, table: mine.table };
        startTable(game, [first, second ?? suggestName()], randomInt(2) as Seat, null, {
          table: easier ? easier(mine.table, theirs.table) : mine.table, tools: [mine.tool, theirs.tool],
        });
      }
    }
  }

  function sendCounts(at: number): void {
    if (at - countsAt < rules.countsEveryMs) return;
    const state = counts();
    const text = JSON.stringify(state);
    if (text === lastCounts) return;
    lastCounts = text;
    countsAt = at;
    // A hidden tab reads nothing, so it would only pile up. It gets the state when it comes back.
    for (const player of players.values()) if (isLooking(player)) player.client!.send('LOBBY_STATE', state);
  }

  /** Finds a player's own table, or tells them the message makes no sense now. */
  function tableFor(userId: string, matchId: string, type: string): { player: Player; table: Table; seat: Seat } | null {
    const player = players.get(userId)!;
    const { place } = player;
    if (place?.kind === 'table' && place.id === matchId) return { player, table: place, seat: seatOf(place, player) };
    refuse(player, 'INVALID_ACTION', type);
    return null;
  }

  function refuse(player: Player, code: ErrorCode, type: string): void {
    log('rejected', { user_id: player.user.id, ...where(player.user.id), type, code });
    player.client?.warn(code);
  }

  /** For the log: the match the player is in, if any. */
  function where(userId: string): Pick<LogData, 'match_id' | 'seat'> {
    const player = players.get(userId);
    return player?.place?.kind === 'table' ? { match_id: player.place.id, seat: seatOf(player.place, player) } : {};
  }

  return {
    where,

    /** What a page that just connected has to show. */
    placeOf(userId: string): ServerData<'WELCOME'>['place'] {
      const kind = players.get(userId)?.place?.kind;
      return kind === 'table' ? 'match' : kind ?? 'hub';
    },

    winsOf: (userId: string): ServerData<'WELCOME'>['wins'] =>
      GAMES.filter((game) => modes[game]?.gear).map((game) => ({ game, wins: winsOf(userId, game) ?? 0 })),

    connect(user: User, client: Client): void {
      let player = players.get(user.id);
      if (!player) players.set(user.id, player = { user, client: null, hidden: false, lastSeen: now(), place: null, missed: null, lastTable: '' });
      if (player.client) {
        log('replaced', { user_id: user.id, ...where(user.id) });
        player.client.replaced();
      }
      const wasAway = !player.client;
      player.user = user;
      player.client = null;
      if (player.place?.kind === 'table') {
        // What expired while they were away goes first, and only to the rival.
        player.place.match.advance(now());
        flush(player.place);
      }
      if (wasAway && isPlaying(player)) count('reconnect_ok', { userId: user.id, matchId: where(user.id).match_id });
      Object.assign(player, { client, hidden: false, lastSeen: now() });
      sendCountsTo(player);
      if (player.missed) client.send('GAME_OVER', player.missed.told);
      player.missed = null;
      if (player.place?.kind === 'table') {
        // The table goes first: a page that just loaded cannot place a change in a match it does not know.
        sync(player.place, seatOf(player.place, player));
        setPresence(player);
      } else if (player.place?.kind === 'room') client.send('ROOM_STATE', roomState(player.place));
      else if (player.place) client.send('QUEUE_STATUS', { game: player.place.game, state: 'waiting', bot_at: player.place.botAt });
    },

    disconnect(userId: string, client: Client): void {
      const player = players.get(userId);
      // A connection that was replaced no longer speaks for the player.
      if (!player || player.client !== client) return;
      player.client = null;
      if (isPlaying(player)) count('disconnect', { userId, matchId: where(userId).match_id });
      if (player.place?.kind === 'queue') leavePlace(player);
      setPresence(player);
      forget(player);
    },

    /** Any message proves that the tab is running. */
    seen(userId: string): void {
      const player = players.get(userId)!;
      player.lastSeen = now();
      player.missed = null;
      if (player.place?.kind === 'table' && player.place.over) player.place.chairs[seatOf(player.place, player)].knowsEnd = true;
      if (!player.hidden) return;
      player.hidden = false;
      log('visible', { user_id: userId, ...where(userId) });
      sendCountsTo(player);
      setPresence(player);
    },

    addRtt(userId: string, ms: number): void {
      const player = players.get(userId);
      if (!player || !isPlaying(player)) return;
      const table = player.place as Table;
      const { rtt } = table.chairs[seatOf(table, player)];
      rtt.sum += ms;
      rtt.count++;
    },

    canRename: (userId: string): boolean => !isPlaying(players.get(userId)!),

    joinQueue(userId: string, game: Game, asked?: Gear): void {
      const player = players.get(userId)!;
      if (isPlaying(player) || player.place?.kind === 'queue' || !modes[game]) return refuse(player, 'INVALID_ACTION', 'JOIN_QUEUE');
      const gear = gearOf(player, game, asked);
      if (!gear) return refuse(player, 'INVALID_ACTION', 'JOIN_QUEUE');
      leavePlace(player);
      player.place = { kind: 'queue', game, gear, botAt: now() + rules.botAfterMs };
      queue.push(player);
      count('queue_join', { userId, game });
      player.client?.send('QUEUE_STATUS', { game, state: 'waiting', bot_at: player.place.botAt });
      runQueue(now());
    },

    leaveQueue(userId: string): void {
      const player = players.get(userId)!;
      // Not an error: the match may have been found while the message was on its way.
      if (player.place?.kind === 'queue') leavePlace(player);
    },

    createRoom(userId: string, game: Game, asked?: Gear): void {
      const player = players.get(userId)!;
      if (isPlaying(player) || !modes[game]) return refuse(player, 'INVALID_ACTION', 'CREATE_ROOM');
      const gear = gearOf(player, game, asked);
      if (!gear) return refuse(player, 'INVALID_ACTION', 'CREATE_ROOM');
      leavePlace(player);
      let code: string;
      do code = Array.from({ length: 5 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join(''); while (rooms.has(code));
      const room: Room = { kind: 'room', code, game, gear, host: player, expiresAt: now() + rules.roomTtlMs, table: null };
      rooms.set(code, room);
      player.place = room;
      player.client?.send('ROOM_STATE', roomState(room));
    },

    joinRoom(userId: string, raw: string, asked?: Gear): void {
      const player = players.get(userId)!;
      const room = rooms.get(raw.trim().toUpperCase());
      if (!room) return refuse(player, 'ROOM_NOT_FOUND', 'JOIN_ROOM');
      // Reloading the page with the link brings you back to your own place.
      if (room === player.place) return void player.client?.send('ROOM_STATE', roomState(room));
      if (room.table && room.table === player.place) return sync(room.table, seatOf(room.table, player));
      if (isPlaying(player)) return refuse(player, 'INVALID_ACTION', 'JOIN_ROOM');
      const gear = gearOf(player, room.game, asked);
      if (!gear) return refuse(player, 'INVALID_ACTION', 'JOIN_ROOM');
      if (room.table && !freeChair(room)) return refuse(player, 'ROOM_FULL', 'JOIN_ROOM');
      leavePlace(player);
      startTable(room.game, [room.host, player], randomInt(2) as Seat, room, { table: room.gear.table, tools: [room.gear.tool, gear.tool] });
    },

    leaveRoom(userId: string): void {
      const player = players.get(userId)!;
      if (player.place?.kind === 'room') leavePlace(player);
    },

    act(userId: string, matchId: string, action: unknown): void {
      const found = tableFor(userId, matchId, 'PLAYER_ACTION');
      if (!found) return;
      const { player, table, seat } = found;
      const result = table.match.act(seat, action, now());
      flush(table);
      if (!result.ok) refuse(player, result.code, 'PLAYER_ACTION');
    },

    leaveMatch(userId: string, matchId: string): void {
      // Not an error: the table may have closed while the message was on its way.
      if (players.get(userId)!.lastTable === matchId) return;
      const found = tableFor(userId, matchId, 'LEAVE_MATCH');
      if (!found) return;
      found.table.match.leave(found.seat, now());
      flush(found.table);
      closeTable(found.table, found.player);
    },

    rematch(userId: string, matchId: string, accept: boolean): void {
      const found = tableFor(userId, matchId, 'REMATCH');
      if (!found) return;
      const { player, table, seat } = found;
      if (!table.over) return refuse(player, 'INVALID_ACTION', 'REMATCH');
      if (!accept) return closeTable(table, player);
      if (!table.accepted[seat]) count('rematch_click', { userId, matchId, game: table.game });
      table.accepted[seat] = true;
      toBoth(table, 'REMATCH_STATUS', { match_id: table.id, accepted: table.accepted, open: true });
      if (!table.accepted.every(Boolean)) return;
      tables.delete(table);
      const [a, b] = table.chairs;
      for (const { player: seated } of table.chairs) if (seated) seated.lastTable = table.id;
      startTable(table.game, [a.player ?? a.bot, b.player ?? b.bot], other(table.match.starter), table.room, table.setup);
    },

    /** Applies everything that expired. Call it often. */
    tick(): void {
      const at = now();
      for (const player of players.values()) {
        if (player.missed && at >= player.missed.until) {
          player.missed = null;
          forget(player);
        }
        if (!isLooking(player) || at - player.lastSeen < rules.hiddenAfterMs) continue;
        player.hidden = true;
        log('hidden', { user_id: player.user.id, ...where(player.user.id) });
        setPresence(player);
      }
      for (const table of [...tables]) {
        if (table.over) {
          if (at >= table.over.closesAt) closeTable(table);
          continue;
        }
        table.match.advance(at);
        playBot(table, at);
        flush(table);
      }
      for (const room of [...rooms.values()]) {
        if (room.table) continue;
        // The time only runs while the host is away: sharing the link hides the game.
        if (isLooking(room.host)) room.expiresAt = at + rules.roomTtlMs;
        else if (at >= room.expiresAt) {
          leavePlace(room.host);
          room.host.client?.warn('ROOM_NOT_FOUND');
          forget(room.host);
        }
      }
      runQueue(at);
      sendCounts(at);
    },

    /** The server is stopping: matches are voided and nobody loses Elo. */
    close(): void {
      for (const table of tables) {
        table.match.abort('restart', now());
        flush(table);
      }
    },

    /** For tests: nothing may be left behind once everybody is gone. */
    sizes: () => ({ players: players.size, rooms: rooms.size, tables: tables.size, queue: queue.length }),
  };

  function roomState({ code, game, host }: Room): ServerData<'ROOM_STATE'> { return { code, game, players: [host.user.name] }; }
}
export type Lobby = ReturnType<typeof createLobby>;
