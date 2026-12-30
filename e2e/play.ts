import { expect, type Browser, type Page } from '@playwright/test';

export const DEBUG = 'http://127.0.0.1:8181/';
export const hook = (page: Page) => page.evaluate(() => JSON.parse((window as any).__barTest ?? 'null') ?? {});
export const on = (page: Page, key: string, timeout = 15_000) => expect.poll(async () => (await hook(page))[key], { timeout });

/** Touches a button drawn by the game, where the player sees it. */
export async function press(page: Page, id: string) {
  let at: [number, number] | undefined;
  await expect.poll(async () => Boolean(at = (await hook(page)).buttons?.[id]), { message: `botón ${id}`, timeout: 15_000 }).toBe(true);
  const [x, y] = at!;
  await page.mouse.move(x, y);
  await page.waitForTimeout(60);
  await page.mouse.down();
  await page.waitForTimeout(60);
  await page.mouse.up();
}

/** Touches to enter, and once more to skip the intro. */
export async function enter(page: Page) {
  await on(page, 'screen', 45_000).toBe('intro');
  await press(page, 'enter');
  await expect.poll(async () => 'enter' in ((await hook(page)).buttons ?? {}), { message: 'el toque entra', timeout: 15_000 }).toBe(false);
  await page.mouse.down();
  await page.mouse.up();
}

/** Another person: a context of its own, with the same screen. */
export async function person(browser: Browser, use: object, url = DEBUG) {
  const page = await (await browser.newContext(use)).newPage();
  await page.addInitScript(() => {
    const w = window as any;
    w.__sockets = [];
    w.__sent = [];
    w.WebSocket = class extends WebSocket { constructor(...args: [string, string[]?]) { super(...args); w.__sockets.push(this); } send(data: string) { w.__sent.push(data); super.send(data); } };
  });
  await page.goto(url);
  await enter(page);
  return page;
}
