import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coinMode } from '../src/game/coin.ts';
import type { Seat } from '../src/game/mode.ts';
import { Match } from '../src/match.ts';

const rules = { graceMs: 30_000, turnMs: 15_000, winScore: 3, maxTimeouts: 3, botDelayMs: { min: 800, max: 2000 } };
const pick = { type: 'pick', side: 'heads' };

function create({ ready = true, pauseWhenHidden = false } = {}) {
  const match = new Match({ mode: { ...coinMode(rules), pauseWhenHidden }, seed: 5, starter: 0, waitUntil: 60_000 });
  if (ready) for (const seat of [0, 1] as const) match.setPresence(seat, 'online', 0);
  return match;
}
/** A match where the first flip already happened, at 1 s. */
function started(options = {}) {
  const match = create(options);
  assert.deepEqual(match.act(0, pick, 1000), { ok: true });
  return match;
}
const outcome = (m: { phase: string; winner: Seat | null; reason: string }) => [m.phase, m.winner, m.reason];

test('match: starts only when both players are here and looking', () => {
  const match = create({ ready: false });
  match.setPresence(0, 'online', 0);
  match.setPresence(0, 'hidden', 10);
  match.setPresence(1, 'online', 5000);
  assert.equal(match.phase, 'WAITING');
  assert.deepEqual(match.act(0, pick, 5000), { ok: false, code: 'INVALID_ACTION' });
  match.setPresence(0, 'online', 20_000);
  assert.equal(match.phase, 'ACTIVE');
  assert.equal(match.matchTime(20_000), 0);
});

test('match: is voided if somebody never shows up', () => {
  const match = create({ ready: false });
  match.setPresence(0, 'online', 0);
  match.advance(59_999);
  assert.equal(match.phase, 'WAITING');
  match.advance(60_000);
  assert.deepEqual(outcome(match), ['ABORTED', null, 'no_show']);
});

test('match: plays to the end and ignores everything after', () => {
  const match = create();
  for (let i = 1; !match.over; i++) {
    assert.ok(i < 1000);
    match.act(match.viewFor(0).turn, pick, i);
  }
  const end = outcome(match);
  assert.equal(end[0], 'FINISHED');
  assert.equal(end[2], 'score');
  match.leave(0, 2000);
  match.setPresence(1, 'offline', 2000);
  match.abort('restart', 2000);
  match.advance(1e9);
  assert.deepEqual(outcome(match), end);
});

test('match: a disconnection pauses the clock and coming back resumes it', () => {
  const match = started();
  const deadline = match.viewFor(1).turn_ends_at;
  match.setPresence(1, 'offline', 2000);
  assert.equal(match.phase, 'PAUSED');
  assert.deepEqual(match.act(1, pick, 2500), { ok: false, code: 'INVALID_ACTION' });
  match.setPresence(1, 'online', 31_999);
  assert.equal(match.phase, 'ACTIVE');
  assert.equal(match.matchTime(31_999), 2000);
  assert.equal(match.viewFor(1).turn_ends_at, deadline);
  assert.deepEqual(match.viewFor(1).timeouts, [0, 0]);
  assert.deepEqual(match.act(1, pick, 32_000), { ok: true });
});

test('match: the rival wins when the grace period ends, even if the timer ran late', () => {
  const match = started();
  match.setPresence(1, 'offline', 2000);
  match.setPresence(1, 'online', 32_000);
  assert.deepEqual(outcome(match), ['FINISHED', 0, 'disconnect']);
});

test('match: is voided if it was cut before really starting', () => {
  const cut = create();
  cut.setPresence(1, 'offline', 100);
  cut.advance(30_100);
  assert.deepEqual(outcome(cut), ['ABORTED', null, 'disconnect']);
  const left = create();
  left.leave(0, 100);
  assert.deepEqual(outcome(left), ['ABORTED', null, 'left']);
});

test('match: is voided if both are gone when the first grace period ends', () => {
  const match = started();
  match.setPresence(0, 'offline', 2000);
  match.setPresence(1, 'offline', 10_000);
  match.advance(31_999);
  assert.equal(match.phase, 'PAUSED');
  match.advance(32_000);
  assert.deepEqual(outcome(match), ['ABORTED', null, 'both_disconnected']);
});

test('match: with both gone, one coming back is not enough to resume', () => {
  const match = started();
  match.setPresence(0, 'offline', 2000);
  match.setPresence(1, 'offline', 3000);
  match.setPresence(0, 'online', 4000);
  assert.equal(match.phase, 'PAUSED');
  match.advance(33_000);
  assert.deepEqual(outcome(match), ['FINISHED', 0, 'disconnect']);
});

test('match: the third disconnection loses', () => {
  const match = started();
  for (const at of [2000, 4000]) {
    match.setPresence(1, 'offline', at);
    match.setPresence(1, 'online', at + 1000);
  }
  assert.equal(match.phase, 'ACTIVE');
  match.setPresence(1, 'offline', 6000);
  assert.deepEqual(outcome(match), ['FINISHED', 0, 'too_many_disconnects']);
});

test('match: leaving gives the win to the rival, also while paused', () => {
  const match = started();
  match.setPresence(1, 'offline', 2000);
  match.leave(0, 3000);
  assert.deepEqual(outcome(match), ['FINISHED', 1, 'left']);
});

test('match: a hidden tab pauses only the games that ask for it', () => {
  const turns = started();
  turns.setPresence(1, 'hidden', 2000);
  assert.equal(turns.phase, 'ACTIVE');
  turns.advance(16_000);
  assert.deepEqual(turns.viewFor(0).timeouts, [0, 1]);

  const realTime = started({ pauseWhenHidden: true });
  realTime.setPresence(1, 'hidden', 2000);
  assert.equal(realTime.phase, 'PAUSED');
  // Going from hidden to disconnected is the same absence: no extra time.
  realTime.setPresence(1, 'offline', 20_000);
  realTime.advance(32_000);
  assert.deepEqual(outcome(realTime), ['FINISHED', 0, 'disconnect']);
});

test('match: a restart voids it', () => {
  const match = started();
  match.abort('restart', 2000);
  assert.deepEqual(outcome(match), ['ABORTED', null, 'restart']);
});

test('match: records what happened, for the client and the logs', () => {
  const match = started();
  match.setPresence(1, 'offline', 2000);
  const events = match.drain();
  assert.deepEqual(events.map((e) => e.kind), ['presence', 'presence', 'phase', 'game', 'presence', 'phase']);
  assert.deepEqual(events[4], { kind: 'presence', at: 2000, seat: 1, status: 'offline', graceUntil: 32_000 });
  assert.deepEqual(events[5], { kind: 'phase', at: 2000, from: 'ACTIVE', to: 'PAUSED', reason: 'player_away' });
  assert.deepEqual(match.drain(), []);
});
