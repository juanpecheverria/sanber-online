import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate, MIGRATIONS, openDatabase, transaction } from '../src/db.ts';
import { openLog } from '../src/log.ts';
import { cleanName, suggestName } from '../src/names.ts';
import { createSessions } from '../src/sessions.ts';

const dir = mkdtempSync(path.join(os.tmpdir(), 'bar-db-'));
after(() => rmSync(dir, { recursive: true, force: true }));

test('db: creates the folder, uses WAL and keeps the data after reopening', () => {
  const file = path.join(dir, 'new/bar.sqlite');
  const first = openDatabase(file);
  assert.equal(first.prepare('PRAGMA journal_mode').get()!.journal_mode, 'wal');
  const { user, token } = createSessions(first).open();
  first.close();
  const second = openDatabase(file);
  assert.deepEqual(createSessions(second).open(token), { user, newVisit: false });
  assert.equal(second.prepare('SELECT count(*) AS n FROM schema_migrations').get()!.n, MIGRATIONS.length);
  second.close();
});

test('db: applies only what is missing, and a broken migration changes nothing', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, ['CREATE TABLE a (x)']);
  assert.throws(() => migrate(db, ['CREATE TABLE a (x)', 'CREATE TABLE b (x)', 'CREATE TABLE oops (']));
  assert.throws(() => db.exec('SELECT * FROM b'), /no such table/);
  migrate(db, ['CREATE TABLE a (x)', 'CREATE TABLE b (x)']);
  db.exec('SELECT * FROM b');
  assert.throws(() => migrate(db, ['CREATE TABLE a (x)']), /más nueva/);
  db.close();
});

test('db: a failed transaction leaves no trace', () => {
  const db = openDatabase(':memory:');
  assert.throws(() => transaction(db, () => {
    db.exec("INSERT INTO users VALUES ('u', 'Ana', 1)");
    throw new Error('boom');
  }), /boom/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM users').get()!.n, 0);
  db.close();
});

test('sessions: the token recovers the user and is saved only as a hash', () => {
  let now = 1000;
  const db = openDatabase(':memory:');
  const sessions = createSessions(db, () => now);
  const { user, token } = sessions.open('', 'Ñandú 7');
  assert.equal(user.name, 'Ñandú 7');
  assert.match(token!, /^[\w-]{43}$/);
  now = 2000;
  assert.deepEqual(sessions.open(token, 'Otro'), { user, newVisit: false });
  const row = db.prepare('SELECT * FROM sessions').get()!;
  assert.equal(row.last_seen_at, 2000);
  assert.ok(!JSON.stringify(row).includes(token!));
  // Somebody who steals the database cannot log in with what is stored there.
  assert.notEqual(sessions.open(String(row.token_hash)).user.id, user.id);
  db.close();
});

test('sessions: an unknown token gets a new guest, and a bad name a suggested one', () => {
  const db = openDatabase(':memory:');
  const sessions = createSessions(db);
  const { user, token } = sessions.open('x'.repeat(43), '<b>');
  assert.ok(token);
  assert.equal(cleanName(user.name), user.name);
  assert.equal(sessions.rename(user.id, 'x'), null);
  assert.equal(sessions.rename(user.id, '  La   Tana '), 'La Tana');
  assert.equal(sessions.open(token).user.name, 'La Tana');
  db.close();
});

test('names: accepts normal ones and normalizes them', () => {
  for (const name of ['Ana', 'Ñandú', 'El Tano 10', 'juan_p', 'Diputado', 'Computadora', 'J.P. Gómez-Paz']) assert.equal(cleanName(name), name);
  assert.equal(cleanName('Jose\u0301'), 'José');
});
test('names: rejects length, symbols, tricks and insults', () => {
  const bad = ['', 'ab', '  a  ', 'x'.repeat(17), '...', '[b]hola[/b]', 'a\nbcd', 'abc\u202Edef', 'аdmin', 'hola😀', 'Puta', 'p u t o', 'm1erda', 'Los_Putos', 'Názi'];
  for (const name of bad) assert.equal(cleanName(name), null, JSON.stringify(name));
});
test('names: every suggestion is valid', () => {
  for (let i = 0; i < 500; i++) { const name = suggestName(); assert.equal(cleanName(name), name); }
});

test('log: one file per day, and only the last 14 stay', () => {
  const folder = path.join(dir, 'logs');
  let now = Date.parse('2026-12-29T23:59:59Z');
  const { log, close } = openLog(folder, () => now);
  log('connect', { conn_id: 'a' });
  for (const name of ['2026-12-16.log', '2026-12-17.log', 'notas.txt']) writeFileSync(path.join(folder, name), '');
  now += 1000;
  log('close', { conn_id: 'a', code: 1000 });
  close();
  assert.deepEqual(readdirSync(folder).sort(), ['2026-12-17.log', '2026-12-29.log', '2026-12-30.log', 'notas.txt']);
  assert.equal(readFileSync(path.join(folder, '2026-12-30.log'), 'utf8'), '{"at":"2026-12-30T00:00:00.000Z","event":"close","conn_id":"a","code":1000}\n');
});
test('log: a failure to write does not stop the server', (t) => {
  const file = path.join(dir, 'not-a-folder');
  writeFileSync(file, '');
  const complaint = t.mock.method(console, 'error', () => {});
  openLog(file).log('connect');
  assert.equal(complaint.mock.callCount(), 1);
});

test('log: one day cannot fill the disk, not even after reopening', () => {
  const folder = path.join(dir, 'full');
  for (let round = 0; round < 2; round++) {
    const { log, close } = openLog(folder, () => 0, 1000);
    for (let i = 0; i < 100; i++) log('connect', { conn_id: 'abcdefgh' });
    close();
  }
  const text = readFileSync(path.join(folder, '1970-01-01.log'), 'utf8');
  assert.ok(text.length < 1300, `${text.length} bytes`);
  assert.match(text, /"event":"log_full"/);
});
