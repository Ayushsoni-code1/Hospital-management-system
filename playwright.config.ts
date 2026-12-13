import { defineConfig } from '@playwright/test';

const E2E_PORT = 4010;
const BASE_URL = `http://localhost:${E2E_PORT}`;

// Ensure Playwright's webServer probe and Chromium bypass any host HTTP proxy for localhost
const noProxyList = new Set(
  (process.env.NO_PROXY ?? process.env.no_proxy ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);
noProxyList.add('localhost');
noProxyList.add('127.0.0.1');
const mergedNoProxy = Array.from(noProxyList).join(',');
process.env.NO_PROXY = mergedNoProxy;
process.env.no_proxy = mergedNoProxy;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [['list']],
  use: {
    baseURL: BASE_URL,
    channel: 'chrome',
    headless: true,
    launchOptions: {
      args: ['--proxy-bypass-list=<-loopback>'],
    },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'npx tsx e2e/start-e2e-server.ts',
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
