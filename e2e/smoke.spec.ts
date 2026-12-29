import { expect, test, type Page } from '@playwright/test';

const DEBUG = 'http://127.0.0.1:8181/';
const RELEASE = 'http://127.0.0.1:8182/';
const hook = (page: Page) => page.evaluate(() => JSON.parse((window as any).__barTest ?? 'null'));
const ready = (page: Page) => expect(page.locator('body')).toHaveAttribute('data-state', 'ready', { timeout: 45_000 });

test('debug: el juego carga, saluda y mide la conexión', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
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
