// Audit-only exploratory browser checks (2026-12-10). Synthetic profiles; local-only build.
// KOTOBA_TEST_CHROMIUM=/opt/pw-browsers/chromium npx playwright test -c docs/audit/diagnostics/playwright.audit.config.ts --trace off
import { defineConfig } from '@playwright/test';
import base from '../../../playwright.config';
export default defineConfig({
  ...base,
  testDir: './e2e',
  testIgnore: [],
  retries: 0,
  reporter: 'line',
  use: { ...base.use, trace: 'off', screenshot: 'off' },
});
