import { defineConfig } from '@playwright/test';
import base from './playwright.config';
// UI inventory capture (docs/visual-baseline/README.md); run through scripts/inspect-browser.mjs.
export default defineConfig({
  ...base,
  testDir: './e2e/inventory',
  testIgnore: [],
  fullyParallel: true,
  timeout: 15 * 60000,
  retries: 0,
  reporter: 'line',
  use: {
    ...base.use,
    trace: 'off',
    screenshot: 'off',
    actionTimeout: 10000,
    navigationTimeout: 20000,
  },
});
