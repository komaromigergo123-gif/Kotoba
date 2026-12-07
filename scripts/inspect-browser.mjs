// Application-wide UI inventory: screenshots plus geometry, typography and interaction checks
// for every route, dialog, exercise state and result screen (e2e/inventory/).
// Usage: npm run build && npm start (another shell), then `node scripts/inspect-browser.mjs`.
// KOTOBA_INVENTORY_ONLY=<regex> limits the capture to matching `device/theme/screen` names;
// KOTOBA_INVENTORY_OUT changes the output directory (default artifacts/ui-inventory).
// Set KOTOBA_TEST_CHROMIUM to use a Chromium executable instead of installed Chrome.
// Writes screenshots, the full inventory.json and a compact summary.json to compare with the
// committed baseline in docs/visual-baseline/.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const out = process.env.KOTOBA_INVENTORY_OUT ?? 'artifacts/ui-inventory';
if (!process.env.KOTOBA_INVENTORY_ONLY) rmSync(out, { recursive: true, force: true });
rmSync(`${out}/entries`, { recursive: true, force: true });
const workers = process.env.KOTOBA_INVENTORY_WORKERS ?? '4';
const run = spawnSync(
  'npx',
  ['playwright', 'test', '-c', 'playwright.inventory.config.ts', `--workers=${workers}`],
  { stdio: 'inherit', env: { ...process.env, KOTOBA_INVENTORY_OUT: out } },
);
const parts = readdirSync(`${out}/entries`).map((f) =>
  JSON.parse(readFileSync(`${out}/entries/${f}`, 'utf8')),
);
// A filtered run updates its screens in the previous inventory of the same directory.
const previous =
  process.env.KOTOBA_INVENTORY_ONLY && existsSync(`${out}/inventory.json`)
    ? JSON.parse(readFileSync(`${out}/inventory.json`, 'utf8')).entries
    : [];
const fresh = parts.flatMap((p) => p.entries);
const names = new Set(fresh.map((e) => e.screen));
const entries = [...previous.filter((e) => !names.has(e.screen)), ...fresh].sort((a, b) =>
  a.screen.localeCompare(b.screen),
);
const errors = parts.flatMap((p) => p.errors);
const missing = parts.flatMap((p) => p.missing).sort();
writeFileSync(`${out}/inventory.json`, JSON.stringify({ entries, errors, missing }, null, 2));
// Repeated per-row findings (e.g. one per vocabulary entry) collapse to a count and examples.
const collapse = (list) => ({ count: list.length, examples: list.slice(0, 6) });
const summary = {
  consoleErrors: errors.length,
  missingScreens: missing,
  screens: entries.map((e) => ({
    screen: e.screen,
    overflowX: e.overflowX,
    fontSizes: e.fontSizes,
    textBelow12px: e.textBelow12px,
    touchTargetsBelow44px: collapse(e.touchTargetsBelow44px),
    overlappingTargets: collapse(e.overlappingTargets),
    brokenWords: e.brokenWords,
    dimmedEnabled: e.dimmedEnabled,
    unnamedButtons: e.unnamedButtons,
  })),
};
writeFileSync(`${out}/summary.json`, JSON.stringify(summary, null, 2) + '\n');
// Class names seen in any rendered screen, for unused-CSS checks (A08).
const classes = [...new Set(entries.flatMap((e) => e.classes))].sort();
writeFileSync(`${out}/classes.json`, JSON.stringify(classes, null, 2) + '\n');
console.log(
  `Wrote ${entries.length} screens, ${errors.length} console errors, ${missing.length} missing to ${out}`,
);
process.exit(run.status ?? 1);
