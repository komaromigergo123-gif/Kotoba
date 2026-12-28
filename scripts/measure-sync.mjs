// Chromium synchronization benchmark (A15) on a synthetic 5,000-word / 50,000-attempt library.
// Builds src/benchmarks/syncHarness.ts into ignored artifacts/, runs it in a fresh profile and
// writes artifacts/sync-benchmark-<label>.json. Never opens the user's browser profile.
import { chromium } from '@playwright/test';
import { build, preview } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
const label = process.argv[2] || 'current';
// Same full reconciliation scenarios on a medium library when comparing builds.
const [words, sessions] = process.argv.includes('--medium') ? [2000, 120] : [5000, 500];
const outDir = 'artifacts/sync-bench-dist';
await mkdir('artifacts/sync-bench', { recursive: true });
await writeFile(
  'artifacts/sync-bench/index.html',
  '<!doctype html><script type="module" src="/src/benchmarks/syncHarness.ts"></script>',
);
await build({
  configFile: false,
  logLevel: 'warn',
  build: { outDir, emptyOutDir: true, rollupOptions: { input: 'artifacts/sync-bench/index.html' } },
});
const server = await preview({
  configFile: false,
  build: { outDir },
  preview: { host: '127.0.0.1', port: 4179, strictPort: true },
});
const browser = await chromium.launch(
  process.env.KOTOBA_TEST_CHROMIUM ? { executablePath: process.env.KOTOBA_TEST_CHROMIUM } : {},
);
try {
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:4179/artifacts/sync-bench/index.html');
  await page.waitForFunction(() => 'runSyncBenchmark' in window);
  const results = await page.evaluate(
    ([w, s]) => window.runSyncBenchmark(w, s),
    [words, sessions],
    {
      timeout: 0,
    },
  );
  const report = {
    label,
    browser: browser.version(),
    fixture: `Synthetic: ${words} generated words plus template, ${sessions} completed 100-question sessions (${sessions * 100} attempts)`,
    results,
  };
  await writeFile(`artifacts/sync-benchmark-${label}.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
