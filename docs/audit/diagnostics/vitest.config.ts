// Audit diagnostics only (2026-12-10). Not part of the maintained suite.
// Run: npx vitest run --config docs/audit/diagnostics/vitest.config.ts
import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    root: new URL('../../..', import.meta.url).pathname,
    environment: 'node',
    include: ['docs/audit/diagnostics/**/*.test.ts'],
    setupFiles: ['./src/test-setup.ts'],
    testTimeout: 60000,
  },
});
