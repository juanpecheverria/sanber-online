import { defineConfig, devices } from '@playwright/test';

const server = (port: number, build: string) => ({
  command: 'node server/src/main.ts',
  url: `http://127.0.0.1:${port}/healthz`,
  env: { PORT: String(port), WEB_DIR: `build/web-${build}`, DB_FILE: ':memory:', LOG_DIR: 'artifacts/logs' },
  reuseExistingServer: false,
});

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  workers: 3,
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  reporter: 'line',
  outputDir: 'test-results',
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'iphone', use: { ...devices['iPhone 15 landscape'] } },
  ],
  webServer: [server(8181, 'debug'), server(8182, 'release')],
});
