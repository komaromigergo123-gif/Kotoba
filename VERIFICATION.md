# Verification · 2026-11-27

Verified on Windows with Node.js 24.18.0, npm 12.0.2, and installed Google Chrome. All tests used isolated browser contexts or fake IndexedDB; normal browser data was not reset.

| Check                                                | Result                                                                                                     |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Strict TypeScript and Vite production build          | Passed                                                                                                     |
| Vitest unit/integration tests                        | 27 passed in 4 files                                                                                       |
| Playwright production-browser journeys               | 15 passed                                                                                                  |
| Desktop/mobile visual review                         | Home, vocabulary, packs, practice setup, active matching, feedback, results, statistics, history, settings |
| Responsive overflow checks                           | None at 1440px desktop and 390px mobile, including active matching                                         |
| Browser uncaught errors                              | None                                                                                                       |
| Browser console errors                               | None                                                                                                       |
| External requests with non-loopback requests blocked | None                                                                                                       |
| Dependency audit after compatible UUID override      | 0 known vulnerabilities                                                                                    |

## Automated behaviors

Vitest covers English/Japanese normalization and exact alternatives, kana policy, alternate readings, reading eligibility, ambiguous distractors, matching ambiguity, deterministic generation, insufficient vocabulary, exact planned target counts, meaningful matching round boundaries, duplicate submissions, per-word matching attempts/retries, manual acceptance and snapshots, weak/unpracticed separation, unlimited continuation and reopen persistence, conservative status classification, recall/recognition separation, recent windows without age decay, import validation and row numbers, duplicate detection, Unicode CSV parsing, reversible formula protection, stable-ID updates without history loss, transactional backup/restore, pack deletion, and archival of referenced words.

Playwright covers the ten requested critical journeys plus persistent hints/manual acceptance, voluntary unlimited completion, confirmed navigation abandonment, pack CRUD and assignment, explicit duplicate import handling/eligibility errors, and light-theme mobile forms. Spreadsheet tests use the real ExcelJS browser pipeline and example XLSX, export/reimport all 60 starter words, and verify preserved attempts. Backup tests download actual data, explicitly reset only the isolated test context, restore, and verify statistics.

## Issues found and resolved

- Normalized the Windows production server root before its containment check.
- Kept the navigation blocker mounted until an asynchronous abandonment transaction finishes.
- Added explicit form label/control associations, including selects.
- Prevented one-pair matching rounds and explained counts incompatible with small pools.
- Preserved literal apostrophes and formula-like CSV values through export/import.
- Preserved vocabulary referenced by interrupted sessions even before their first answer.
- Persisted hint usage across reloads and retained original automatic outcomes for manual overrides.
- Replaced a vulnerable transitive UUID version with a compatible patched dependency.
- Added the local favicon and refined matching card readability/incorrect-pair feedback.

## Practical limits

No known blocking feature failures remain. Native IME behavior was exercised with browser composition events, not every Windows IME implementation. Persistent storage permission remains browser-controlled. Very large XLSX files may pause the UI while parsed; collection virtualization and spreadsheet workers are the recommended next performance milestone. Full restore files are limited to 50 MB.

The build emits harmless warnings about upstream Zod comment annotations. XLSX is dynamically imported; its upstream browser bundle is roughly 937 kB before compression. No code or assets are fetched from a CDN at runtime.

The execution environment required permission to download dependencies and run Vite/Chrome with normal filesystem access. These sandbox restrictions do not affect the ordinary Windows launch script.

Running `node scripts/inspect-browser.mjs` against the local production server writes machine-readable layout/console/network results to `artifacts/browser-checks.json` and screenshots to `artifacts/`. All generated artifacts and test reports are local and excluded from Git.
