import { defineConfig, devices } from '@playwright/test';

const server = (port: number, build: string) => ({
  command: 'node server/src/main.ts',
  url: `http://127.0.0.1:${port}/healthz`,
  env: { PORT: String(port), WEB_DIR: `build/web-${build}`, DB_FILE: ':memory:', LOG_DIR: 'artifacts/logs', ALLOWED_ORIGINS: `http://bar.localhost:${port}` },
  reuseExistingServer: false,
});

// Browsers draw without a graphics card here, so pixels are what takes time. Tests about size ask for a bigger window.
const small = { viewport: { width: 640, height: 360 } };

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  // With 5, a PC with 12 threads ran out of memory.
  workers: 3,
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  reporter: 'line',
  outputDir: 'test-results',
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], ...small } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], ...small } },
    { name: 'iphone', use: { ...devices['iPhone 15 landscape'] } },
  ],
  webServer: [server(8181, 'debug'), server(8182, 'release')],
});
