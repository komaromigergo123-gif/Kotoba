import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60000,
  expect: { timeout: 10000 },
  use: {
    baseURL: 'http://127.0.0.1:4173',
    ...(process.env.KOTOBA_TEST_CHROMIUM
      ? {
          launchOptions: {
            args: ['--mute-audio'],
            executablePath: process.env.KOTOBA_TEST_CHROMIUM,
          },
        }
      : { channel: 'chrome', launchOptions: { args: ['--mute-audio'] } }),
    headless: true,
    viewport: { width: 1440, height: 1000 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node scripts/serve.mjs',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: true,
    timeout: 30000,
  },
});
