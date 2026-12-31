import { expect, test, type Page } from '@playwright/test';
import { simulateShot, type Balls } from '../server/src/game/pool-physics.ts';
import { measures, type CueId, type TableId } from '../server/src/game/pool.ts';
import { enter, hook, on, person, press } from './play.ts';

/** From PoolScreen: pixels per metre, and what it takes to pull for full power. */
const SCALE = 272;
const PULL = 126;
type Spot = [number, number];
interface Pool { table: TableId; cues: [CueId, CueId]; balls: (Spot | null)[]; rolling: boolean; can_play: boolean; angle: number; power: number; field: [number, number, number, number]; bar: [number, number, number, number]; spin: Spot; choosing: boolean; spin_button: Spot; big_ball: [number, number, number] }
const pool = async (page: Page): Promise<Pool> => (await hook(page)).pool ?? {};

/** A finger. WebKit cannot drag one from here, so the page gets the same event a phone would send. */
const touch = async (page: Page, type: string, [x, y]: Spot) => {
  await page.evaluate(([type, x, y]) => {
    const point = { identifier: 1, clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y };
    const event = new Event(type as string, { bubbles: true, cancelable: true });
    const now = type === 'touchend' ? [] : [point];
    for (const [key, value] of Object.entries({ changedTouches: [point], touches: now, targetTouches: now })) Object.defineProperty(event, key, { value });
    document.getElementById('canvas')!.dispatchEvent(event);
  }, [type, x, y] as const);
  await page.waitForTimeout(60);
};
const drag = async (page: Page, finger: boolean, points: Spot[]) => {
  const [first, ...rest] = points as [Spot, ...Spot[]];
  if (finger) {
    await touch(page, 'touchstart', first);
    for (const point of rest) await touch(page, 'touchmove', point);
    return touch(page, 'touchend', points.at(-1)!);
  }
  await page.mouse.move(...first);
  await page.waitForTimeout(60);
  await page.mouse.down();
  for (const point of rest) { await page.mouse.move(...point); await page.waitForTimeout(60); }
  await page.mouse.up();
};

const toBalls = (balls: Pool['balls']): Balls => balls.map((b) => (b ? { x: b[0], y: b[1] } : null));

/** Where to point: at the 8 going in if some place does it, because that ends the match. */
function choose({ table: id, balls, field: [left, top, width, height] }: Pool, view: { width: number; height: number }): { at: Spot; back: Spot } {
  const scale = width / 1.98;
  const zoom = scale / SCALE;
  const cue = balls[0]!;
  const [cx, cy] = [left + cue[0] * scale, top + cue[1] * scale];
  const options: { at: Spot; back: Spot; angle: number }[] = [];
  for (let i = 0; i < 40; i++) {
    for (let j = 0; j < 20; j++) {
      const at: Spot = [Math.round(left + ((i + 0.5) * width) / 40), Math.round(top + ((j + 0.5) * height) / 20)];
      const angle = Math.atan2(at[1] - cy, at[0] - cx);
      const back: Spot = [at[0] - Math.cos(angle) * PULL * zoom, at[1] - Math.sin(angle) * PULL * zoom];
      const seen = back[0] > 2 && back[1] > 2 && back[0] < view.width - 2 && back[1] < view.height - 2;
      if (seen && Math.hypot(at[0] - cx, at[1] - cy) > 20 * zoom) options.push({ at, back, angle });
    }
  }
  const start = toBalls(balls);
  // Both players use the first cue.
  const tryOut = (angle: number) => simulateShot(start, { angle, power: 1, spin: { x: 0, y: 0 } }, { table: measures(id), record: false });
  return options.find(({ angle }) => tryOut(angle).events.some((e) => e.type === 'pocket' && e.ball === 8))
    ?? options.find(({ angle }) => tryOut(angle).firstHit !== null)!;
}

/** With a finger, by pulling the cue itself or the bar on the left. */
async function shoot(page: Page, finger: boolean, byCue = false): Promise<void> {
  const now = await pool(page);
  const { at, back } = choose(now, page.viewportSize()!);
  if (!finger) return drag(page, false, [at, back]);
  await drag(page, true, [at]);
  if (byCue) {
    const { angle, balls, field: [left, top, wide] } = await pool(page);
    const scale = wide / 1.98;
    const view = page.viewportSize()!;
    const behind = (units: number): Spot => {
      const away = (units / SCALE) * scale;
      const inside = (value: number, max: number) => Math.min(max - 3, Math.max(3, value));
      return [inside(left + balls[0]![0] * scale - Math.cos(angle) * away, view.width), inside(top + balls[0]![1] * scale - Math.sin(angle) * away, view.height)];
    };
    return drag(page, true, [behind(40), behind(100), behind(166)]);
  }
  const [x, y, width, height] = now.bar;
  await drag(page, true, [[x + width / 2, y + 4], [x + width / 2, y + height - 4]]);
}

/** Low and to the right: with the right button, or touching the cue ball on the left. */
async function chooseSpin(page: Page, finger: boolean): Promise<void> {
  const { spin_button: button, big_ball: [x, y, size], field: [left, top] } = await pool(page);
  if (finger) {
    await drag(page, true, [button]);
    await expect.poll(async () => (await pool(page)).choosing).toBe(true);
    await drag(page, true, [[x, y], [x + size * 0.15, y + size * 0.2]]);
    await drag(page, true, [button]);
  } else {
    const from: Spot = [left + 60, top + 60];
    await page.mouse.move(...from);
    await page.waitForTimeout(60);
    await page.mouse.down({ button: 'right' });
    await page.waitForTimeout(60);
    await page.mouse.move(from[0] + size * 0.15, from[1] + size * 0.2);
    await page.waitForTimeout(100);
    await page.screenshot({ path: `artifacts/pool-spin-${test.info().project.name}.png` });
    await page.mouse.up({ button: 'right' });
  }
  await expect.poll(async () => { const { spin, choosing } = await pool(page); return !choosing && Math.hypot(spin[0] - 0.15, spin[1] + 0.2) < 0.03; }, { message: 'efecto elegido' }).toBe(true);
}
const lastShot = (page: Page) => page.evaluate(() => (window as any).__sent.map((raw: string) => JSON.parse(raw)).filter((m: any) => m.d.action?.type === 'shot').at(-1).d.action);

const near = (a: Pool['balls'], b: Pool['balls']) => a.length === 16 && a.every((ball, id) => {
  const twin = b[id]!;
  return ball && twin ? Math.hypot(ball[0] - twin[0], ball[1] - twin[1]) < 1e-3 : ball === twin;
});

test('pool: nadie llega a la cola, aparece un bot y juega su turno', async ({ browser }, info) => {
  test.setTimeout(150_000);
  const { viewport, userAgent, hasTouch } = info.project.use;
  const ana = await person(browser, { viewport, userAgent, hasTouch, deviceScaleFactor: 1 });
  await on(ana, 'screen', 45_000).toBe('hub');
  await press(ana, 'quick_pool');
  await on(ana, 'phase', 45_000).toBe('ACTIVE');
  const still = async () => {
    await expect.poll(async () => (await pool(ana)).rolling, { timeout: 40_000 }).toBe(false);
    return pool(ana);
  };
  // Ana may keep the turn if something goes in.
  for (let shots = 0; (await still()).can_play; shots++) {
    expect(shots).toBeLessThan(10);
    await shoot(ana, info.project.name === 'iphone');
    await expect.poll(async () => (await pool(ana)).rolling).toBe(true);
  }
  expect((await hook(ana)).over.reason, 'la partida sigue').toBeFalsy();
  const before = (await pool(ana)).balls;
  await expect.poll(async () => (await pool(ana)).rolling, { message: 'el bot tira', timeout: 15_000 }).toBe(true);
  await ana.screenshot({ path: `artifacts/pool-bot-${info.project.name}.png` });
  expect(near((await still()).balls, before), 'las bolas se movieron').toBe(false);
  await ana.context().close();
});

test('pool: apuntar, cancelar, tirar, cortarse en medio de un tiro, terminar y revancha', async ({ browser }, info) => {
  test.setTimeout(180_000);
  const { viewport, userAgent, hasTouch } = info.project.use;
  // Two phones at full resolution, drawn without a graphics card, slow down every other test.
  const use = { viewport, userAgent, hasTouch, deviceScaleFactor: 1 };
  const finger = info.project.name === 'iphone';
  const ana = await person(browser, use);
  await on(ana, 'screen', 45_000).toBe('hub');
  await press(ana, 'gear');
  await on(ana, 'screen').toBe('gear');
  expect(Object.keys((await hook(ana)).buttons).sort(), 'sin victorias solo está lo primero').toEqual(['gear_done', 'table_back', 'tool_bar']);
  await press(ana, 'gear_done');
  await press(ana, 'friend_pool');
  await on(ana, 'screen').toBe('room');
  const beto = await person(browser, use, `http://127.0.0.1:8181/?sala=${(await hook(ana)).code}`);
  await Promise.all([ana, beto].map((p) => on(p, 'phase', 45_000).toBe('ACTIVE')));
  const { match } = await hook(ana);
  const players = [ana, beto];
  /** Whoever can shoot, once the balls stop for both; or null at the end. */
  const next = async (): Promise<Page | null> => {
    let who: Page | null | undefined;
    await expect.poll(async () => {
      const states = await Promise.all(players.map(hook));
      if (states.some((s) => s.pool?.rolling !== false)) return false;
      if (states.every((s) => s.over.reason)) who = null;
      else who = players.find((_, i) => states[i].pool.can_play);
      return who !== undefined;
    }, { timeout: 40_000 }).toBe(true);
    return who!;
  };

  let shooter = (await next())!;
  const start = await pool(shooter);
  const [left, top, width, height] = start.field;
  const middle: Spot = [left + width / 2, top + height / 2];
  if (finger) {
    const [x, y, w] = start.bar;
    const grip: Spot = [x + w / 2, y + 10];
    await drag(shooter, true, [grip, [grip[0], grip[1] + 60], grip]);
  } else {
    await shooter.evaluate(() => window.addEventListener('contextmenu', (e) => { (window as any).__menu = e.defaultPrevented; }));
    await shooter.mouse.click(...middle, { button: 'right' });
    expect(await shooter.evaluate(() => (window as any).__menu), 'clic derecho sin menú').toBe(true);
    await drag(shooter, false, [middle, [middle[0] - 60, middle[1]], middle]);
  }
  await shooter.waitForTimeout(300);
  expect(await pool(shooter), 'volver a cero cancela').toMatchObject({ rolling: false, can_play: true, power: 0 });

  // The break, and the rival loses the connection while the balls roll.
  const rival = shooter === ana ? beto : ana;
  await chooseSpin(shooter, finger);
  const { spin } = await pool(shooter);
  await shoot(shooter, finger, true);
  await expect.poll(async () => (await pool(rival)).rolling).toBe(true);
  expect((await lastShot(shooter)).spin, 'el efecto elegido llega al servidor').toEqual({ x: spin[0], y: spin[1] });
  await shooter.screenshot({ path: `artifacts/pool-${info.project.name}.png` });
  await rival.evaluate(() => (window as any).__sockets.at(-1).close());
  await expect.poll(() => rival.evaluate(() => (window as any).__sockets.length), { timeout: 15_000 }).toBe(2);
  await on(rival, 'status').toBe('welcome');

  let shots = 1;
  for (;;) {
    const turn = await next();
    const [a, b] = await Promise.all(players.map(pool)) as [Pool, Pool];
    expect(near(a.balls, b.balls), `las mismas bolas en el mismo lugar tras el tiro ${shots}`).toBe(true);
    if (!turn) break;
    expect((await pool(turn)).spin, 'el efecto vuelve al centro').toEqual([0, 0]);
    shooter = turn;
    await shoot(shooter, finger);
    await expect.poll(async () => { const s = await hook(shooter); return s.pool.rolling || Boolean(s.over.reason); }, { message: `tiro ${shots + 1}` }).toBe(true);
    expect(++shots).toBeLessThan(15);
  }
  const { over } = await hook(ana);
  const seats = await Promise.all(players.map(async (p) => (await hook(p)).seat));
  expect(over.reason).toMatch(/^eight/);
  expect((await hook(beto)).over.winner).toBe(over.winner);
  await press(ana, 'rematch');
  await press(beto, 'rematch');
  await Promise.all(players.map((p) => expect.poll(async () => { const s = await hook(p); return s.phase === 'ACTIVE' && s.match !== match && s.pool.balls.filter(Boolean).length === 16; }, { timeout: 15_000 }).toBe(true)));

  // The first win opened a cue: it is chosen, and the browser remembers it.
  const winner = players.find((_, i) => seats[i] === over.winner)!;
  await press(winner, 'leave');
  await press(winner, 'leave');
  await on(winner, 'screen').toBe('hub');
  await press(winner, 'gear');
  await press(winner, 'tool_light');
  await winner.waitForTimeout(200);
  await winner.screenshot({ path: `artifacts/gear-${info.project.name}.png` });
  await press(winner, 'gear_done');
  await on(winner, 'screen').toBe('hub');
  await winner.reload();
  await enter(winner);
  await on(winner, 'screen').toBe('hub');
  await press(winner, 'friend_pool');
  await on(winner, 'screen').toBe('room');
  const asked = await winner.evaluate(() => (window as any).__sent.map((raw: string) => JSON.parse(raw)).find((m: any) => m.t === 'CREATE_ROOM').d);
  expect(asked).toEqual({ game: 'pool', gear: { table: 'back', tool: 'light' } });
  await ana.context().close();
  await beto.context().close();
});
