import { defineConfig } from '@playwright/test';
// Chrome on Linux discards non-ASCII download names unless its locale is UTF-8 (A20).
const browserEnv = {
  ...process.env,
  ...(/utf-?8/i.test(process.env.LC_ALL || process.env.LANG || '') ? {} : { LANG: 'C.UTF-8' }),
} as Record<string, string>;
// Isolated checkouts may test side by side on another port (never the learner's origin).
const origin = `http://127.0.0.1:${process.env.KOTOBA_TEST_PORT || 4173}`;
export default defineConfig({
  testDir: './e2e',
  // The UI inventory is a capture tool, run by scripts/inspect-browser.mjs.
  testIgnore: ['inventory/**'],
  fullyParallel: false,
  workers: 1,
  timeout: 60000,
  expect: { timeout: 10000 },
  use: {
    baseURL: origin,
    ...(process.env.KOTOBA_TEST_CHROMIUM
      ? {
          launchOptions: {
            args: ['--mute-audio'],
            env: browserEnv,
            executablePath: process.env.KOTOBA_TEST_CHROMIUM,
          },
        }
      : { channel: 'chrome', launchOptions: { args: ['--mute-audio'], env: browserEnv } }),
    headless: true,
    viewport: { width: 1440, height: 1000 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node scripts/serve.mjs',
    url: origin,
    reuseExistingServer: true,
    timeout: 30000,
  },
});
