import { expect, test, type Page } from '@playwright/test';

const DEBUG = 'http://127.0.0.1:8181/';
const RELEASE = 'http://127.0.0.1:8182/';
const hook = (page: Page) => page.evaluate(() => JSON.parse((window as any).__barTest ?? 'null'));
const ready = (page: Page) => expect(page.locator('body')).toHaveAttribute('data-state', 'ready', { timeout: 45_000 });

test('debug: el juego carga, saluda y mide la conexión', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  if (info.project.name !== 'iphone') await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(DEBUG);
  await ready(page);
  await expect.poll(async () => (await hook(page))?.rtt ?? -1, { timeout: 15_000 }).toBeGreaterThanOrEqual(0);
  expect((await hook(page)).status).toBe('welcome');
  const [width, height] = (await hook(page)).view;
  const screen = page.viewportSize()!;
  if (info.project.name === 'iphone') expect(width / height, 'llena la pantalla').toBeCloseTo(screen.width / screen.height, 1);
  else expect([width, height]).toEqual([640, 360]);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `artifacts/debug-${info.project.name}.png` });
  expect(errors).toEqual([]);
});

test('release: carga y no expone el hook de pruebas', async ({ page }, info) => {
  const errors: string[] = [];
  const received: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('websocket', (ws) => ws.on('framereceived', (f) => received.push(JSON.parse(String(f.payload)).t)));
  await page.goto(RELEASE);
  await ready(page);
  await expect.poll(() => received, { timeout: 15_000 }).toEqual(expect.arrayContaining(['WELCOME', 'HEARTBEAT']));
  await page.waitForTimeout(600);
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => '__barTest' in window)).toBe(false);
  await page.screenshot({ path: `artifacts/release-${info.project.name}.png` });
});

test('si se corta, vuelve solo con el mismo invitado y cuenta qué pasó', async ({ page }) => {
  const sent: any[] = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => sent.push(JSON.parse(String(f.payload)))));
  await page.addInitScript(() => {
    const w = window as any;
    w.__sockets = [];
    w.WebSocket = class extends WebSocket { constructor(...args: [string, string[]?]) { super(...args); w.__sockets.push(this); } };
  });
  await page.goto(DEBUG);
  await expect.poll(async () => (await hook(page))?.status, { timeout: 45_000 }).toBe('welcome');
  const { user } = await hook(page);
  await page.evaluate(() => (window as any).__sockets.at(-1).close());
  await expect.poll(() => sent.filter((m) => m.t === 'CLIENT_LOG').length, { timeout: 15_000 }).toBe(1);
  await expect.poll(async () => (await hook(page)).status).toBe('welcome');
  expect((await hook(page)).user).toBe(user);
  expect(sent.find((m) => m.t === 'CLIENT_LOG').d.events.map((e: any) => e.event)).toEqual(['open', 'welcome', 'closed', 'retry', 'open', 'welcome']);
});

test('en desarrollo, recargar mantiene el invitado y otra pestaña es otro', async ({ page, context }) => {
  const enter = async (p: Page) => {
    await expect.poll(async () => (await hook(p))?.status, { timeout: 45_000 }).toBe('welcome');
    return (await hook(p)).user;
  };
  await page.goto(DEBUG);
  const user = await enter(page);
  await page.reload();
  expect(await enter(page)).toBe(user);
  const other = await context.newPage();
  await other.goto(DEBUG);
  expect(await enter(other)).not.toBe(user);
});

test('fuera de esta PC, otra pestaña es el mismo invitado y la primera se detiene', async ({ page, context }, info) => {
  test.skip(info.project.name !== 'chromium', 'no todos los navegadores resuelven *.localhost');
  const url = DEBUG.replace('127.0.0.1', 'bar.localhost');
  await page.goto(url);
  await expect.poll(async () => (await hook(page))?.status, { timeout: 45_000 }).toBe('welcome');
  const { user } = await hook(page);
  const other = await context.newPage();
  await other.goto(url);
  await expect.poll(async () => (await hook(other))?.status, { timeout: 45_000 }).toBe('welcome');
  expect((await hook(other)).user).toBe(user);
  await page.bringToFront();
  await expect.poll(async () => (await hook(page)).status, { timeout: 15_000 }).toBe('stopped');
  // Longer than several retries: if it came back, the two tabs would keep throwing each other out.
  await page.waitForTimeout(4000);
  expect((await hook(page)).status).toBe('stopped');
  expect((await hook(other)).status).toBe('welcome');
});

test('si se pierden los gráficos, ofrece recargar', async ({ page }) => {
  await page.goto(RELEASE);
  await ready(page);
  await page.evaluate(() => document.getElementById('canvas')!.dispatchEvent(new Event('webglcontextlost', { cancelable: true })));
  await expect(page.getByRole('button', { name: 'Recargar' })).toBeVisible();
});

test('celular vertical: pide girar el teléfono', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone', 'solo para pantallas táctiles');
  await page.setViewportSize({ width: 393, height: 659 });
  await page.goto(RELEASE);
  await expect(page.getByText('Girá el teléfono para jugar')).toBeVisible();
  await page.screenshot({ path: 'artifacts/rotate-iphone.png' });
});
