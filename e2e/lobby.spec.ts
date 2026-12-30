import { expect, test, type Browser, type Page } from '@playwright/test';

const DEBUG = 'http://127.0.0.1:8181/';
/** Twice the size of the game, to test the scale too. */
const DESKTOP = { width: 1280, height: 720 };
const hook = (page: Page) => page.evaluate(() => JSON.parse((window as any).__barTest ?? 'null') ?? {});
const on = (page: Page, key: string, timeout = 15_000) => expect.poll(async () => (await hook(page))[key], { timeout });

/** Touches a button drawn by the game, where the player sees it. */
async function press(page: Page, id: string) {
  let at: [number, number] | undefined;
  await expect.poll(async () => Boolean(at = (await hook(page)).buttons?.[id]), { message: `botón ${id}`, timeout: 15_000 }).toBe(true);
  const [x, y] = at!;
  await page.mouse.move(x, y);
  await page.waitForTimeout(60);
  await page.mouse.down();
  await page.waitForTimeout(60);
  await page.mouse.up();
}

/** Another person: a context of its own, with the same screen. */
async function person(browser: Browser, use: object, url = DEBUG) {
  const page = await (await browser.newContext(use)).newPage();
  await page.addInitScript(() => {
    const w = window as any;
    w.__sockets = [];
    w.WebSocket = class extends WebSocket { constructor(...args: [string, string[]?]) { super(...args); w.__sockets.push(this); } };
  });
  await page.goto(url);
  return page;
}

/** Plays until somebody wins. */
async function play(pages: Page[]) {
  for (;;) {
    for (const page of pages) {
      const { over, buttons } = await hook(page);
      if (over.reason) return over;
      if ('heads' in buttons) await press(page, 'heads').catch(() => {});
    }
    await pages[0]!.waitForTimeout(50);
  }
}

test('dos amigos: link, partida, corte, vuelta y revancha', async ({ browser }, info) => {
  test.setTimeout(120_000);
  const { viewport, userAgent, deviceScaleFactor, hasTouch } = info.project.use;
  const use = { viewport, userAgent, deviceScaleFactor, hasTouch };
  const shot = (page: Page, name: string) => page.screenshot({ path: `artifacts/${name}-${info.project.name}.png` });
  const ana = await person(browser, use);
  await on(ana, 'screen', 45_000).toBe('hub');
  await shot(ana, 'hub');
  await press(ana, 'friend_coin');
  await on(ana, 'screen').toBe('room');
  const { code } = await hook(ana);
  await expect(ana.locator('#share')).toBeVisible();
  await shot(ana, 'room');

  const beto = await person(browser, use, `${DEBUG}?sala=${code}`);
  await on(beto, 'screen', 45_000).toBe('match');
  await Promise.all([on(ana, 'phase').toBe('ACTIVE'), on(beto, 'phase').toBe('ACTIVE')]);
  await expect(ana.locator('#share')).toBeHidden();
  const { match } = await hook(ana);

  await beto.evaluate(() => (window as any).__sockets.at(-1).close());
  await expect.poll(() => beto.evaluate(() => (window as any).__sockets.length), { timeout: 15_000 }).toBe(2);
  await on(beto, 'status').toBe('welcome');
  await Promise.all([on(ana, 'phase').toBe('ACTIVE'), on(beto, 'phase').toBe('ACTIVE')]);
  expect((await hook(beto)).match).toBe(match);
  await shot(ana, 'match');

  expect((await play([ana, beto])).reason).toBe('score');
  await press(ana, 'rematch');
  await press(beto, 'rematch');
  await Promise.all([ana, beto].map((p) => expect.poll(async () => { const s = await hook(p); return s.phase === 'ACTIVE' && s.match !== match; }, { timeout: 15_000 }).toBe(true)));

  // Leaving takes two touches, and the one who stays wins or the match is voided.
  await press(beto, 'leave');
  expect((await hook(beto)).screen).toBe('match');
  await press(beto, 'leave');
  await on(beto, 'screen').toBe('hub');
  expect(beto.url()).toBe(DEBUG);
  await expect.poll(async () => (await hook(ana)).over.reason).toBe('left');
  await press(ana, 'back');
  await on(ana, 'screen').toBe('hub');
  await ana.context().close();
  await beto.context().close();
});

/** Transparent pixels in what the player sees: something kept the canvas from being drawn. */
async function holes(page: Page) {
  const png = (await page.screenshot()).toString('base64');
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    Object.assign(canvas, { width: image.width, height: image.height });
    const c = canvas.getContext('2d')!;
    c.drawImage(image, 0, 0);
    const pixels = c.getImageData(0, 0, image.width, image.height).data;
    let count = 0;
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i]! < 250) count++;
    return count;
  }, png);
}

test('nombre, código equivocado, cola y copiar el link', async ({ page, context }, info) => {
  if (info.project.name !== 'iphone') await page.setViewportSize(DESKTOP);
  await page.goto(`${DEBUG}?sala=XXXXX`);
  await on(page, 'notice', 45_000).toContain('Esa sala no existe');
  expect(page.url()).toBe(DEBUG);
  await press(page, 'name');
  await page.locator('#answer').fill('Ñandú 7');
  await page.getByRole('button', { name: 'Aceptar' }).click();
  await on(page, 'name').toBe('Ñandú 7');
  await press(page, 'code');
  await page.locator('#answer').fill('zzzzz');
  await page.locator('#answer').press('Enter');
  await on(page, 'screen').toBe('hub');
  await press(page, 'quick_coin');
  await on(page, 'screen').toBe('queue');
  await press(page, 'cancel');
  await on(page, 'screen').toBe('hub');

  await press(page, 'friend_coin');
  await on(page, 'screen').toBe('room');
  const { code } = await hook(page);
  await expect(page.locator('#share')).toBeVisible();
  await page.waitForTimeout(300);
  expect(await holes(page), 'el botón de compartir no rompe el dibujo').toBe(0);
  if (info.project.name === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.locator('#share').click();
    await expect(page.locator('#share')).toHaveText('¡Link copiado!');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${DEBUG}?sala=${code}`);
  }
  // Without permission to share or copy, the link stays in sight.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });
  await page.locator('#share').click();
  await expect(page.locator('#link')).toHaveValue(`${DEBUG}?sala=${code}`);
});
