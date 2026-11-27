# Verification · Kotoba v0.2.1 · 2026-11-27

Verified on Windows with Node.js 24.18.0, npm 12.0.2 and installed Google Chrome. Unit/integration tests use fake IndexedDB. All Chrome journeys and inspection use fresh isolated contexts. Normal browser storage was never reset or populated with fixtures.

## Completed checks

| Check                                               | Result                                                                                   |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Clean Windows install, `npm.cmd ci`                 | Passed; lockfile retained; npm reported 0 vulnerabilities                                |
| `npm.cmd test`                                      | 69 passed in 7 files                                                                     |
| Strict TypeScript and Vite production build         | Passed                                                                                   |
| `npm.cmd run test:e2e`                              | 28 passed, production app in installed Chrome                                            |
| Focused Chrome rerun after final refinements        | 12 passed across experience and learning journeys                                        |
| `node scripts/inspect-browser.mjs`                  | Passed; 18 route/viewport layout checks at 1440px and 390px                              |
| Uncaught browser / console errors during inspection | None                                                                                     |
| Horizontal document overflow                        | None in the 18 checked layouts; wide answer tables retain intentional internal scrolling |
| Non-loopback requests with external traffic blocked | None                                                                                     |
| Example CSV/XLSX generation                         | Passed; workbook includes optional Japanese-only author approval column                  |
| Package, lockfile and visible app version           | 0.2.1                                                                                    |
| `git diff --check`                                  | Passed                                                                                   |

The complete browser pass preceded small visual refinements: disabling chart animation and suppressing practice-only retry wording on completed exam pairs. Matching attempt timing also resets between pairs. Contextual retries were then refined to use a different eligible authored sentence when available, with another focused snapshot/skill regression. Reading hints now use a meaning cue instead of the first kana, which could expose a one-kana answer. The final 69-test unit suite covers the controller changes, and the final production build includes all changes. Focused browser reruns cover the affected learning and interaction journeys; the broad browser suite was not repeatedly run after minor changes.

Build warnings are the existing upstream Zod annotation warnings. The dynamically imported ExcelJS bundle remains about 937 kB before compression; the main bundle is about 1,218 kB. WanaKana 5.3.1 is locally bundled and adds no runtime network dependency. npm reported an esbuild postinstall script blocked by its installation policy; the installed platform binary successfully completed all builds/tests. No breaking dependency downgrade was introduced.

## Statistics root causes and regression coverage

The old `rate()` divided independent successes by every attempt, even when a retry, introduction, assisted answer or self-assessment was ineligible for its numerator. Mental recall additionally stored its required reveal as `result: revealed`/`reveal: true`; successful known ratings were therefore displayed as reveal failures. Retry scheduling also matched that reveal before considering the known assessment. `startSession()` persisted every temporary configuration into the ordinary defaults. Matching required a persistent feedback screen and manual advancement after each pair. Contextual meaning typing used Japanese-oriented instructions/input, and completion translations were only accessible as hints.

Centralized revised definitions are covered by regression tests:

- Independent accuracy = eligible unassisted initial checked successes / eligible unassisted initial checked answers, including incorrect answers. No eligible answers means **Not assessed**.
- Recognition and the mapped recall dimensions use separate samples. Manual overrides, valid equivalents, introductions/follow-ups, self-assessments and corrective retries do not enter independent accuracy.
- Corrective success = unassisted, non-equivalent checked corrective successes / corresponding checked corrective answers. Ten initial successes plus five corrective successes produce 100% independent accuracy and 100% corrective success.
- Assisted checked performance has its own denominator. Skips, explicit reveals, introductions, overrides and equivalents are separate counts.
- Mental full/partial/unknown rates divide each actual assessment outcome by completed self-assessments. The historical 15 known / 3 partial / 2 unknown fixture reports 75% / 15% / 10%, with no objective credit and no rewriting of historical records.
- Difficulty evidence retains incorrect answers, skips/reveals, assistance and partial/unknown self-assessments. Weak selection and conservative status use that evidence separately, preventing improved accuracy denominators from promoting avoidance to Strong.

Results, Home, History, vocabulary details, Statistics, charts and mistake review use the same classification/metric functions. Known mental recall avoids corrective repetition and recognition scaffolding without becoming objective mastery. Unknown/partial ratings can schedule delayed bounded retrieval. Missed practice covers the selected IDs and prefers the failed exercise/skill, with typing fallback if authored context or recognition is unavailable.

## Practice interaction verification

The eight new Chrome journeys verify:

- Introduction readings visible by default; ordinary readings hidden, current-question reveal by Alt+R, persistence over reload, reset at the next question, and reading-assistance metadata.
- WanaKana live hiragana/uppercase katakana, pending n finalized before validation, doubled consonants, cursor position, middle edits, Backspace/Delete, selected replacement, real clipboard paste, toggle persistence and separate input categories. English and contextual meaning answers keep normal spaces and do not convert.
- Native composition events do not transliterate, submit or advance; repeated Enter does not submit. Existing accepted-answer and kanji policies remain intact.
- Matching completes exclusively by selecting cards, including an incorrect attempt and correction, with no confirmation screen. Counts, distractor attribution, retry provenance and completed pairs survive reload.
- Immediate matching exam mistakes retain incorrect styling and never become green merely because the target was resolved. Deferred matching uses neutral submitted cards and identical automatic progression for right/wrong answers; used English cards are tracked independently from the correct answer links.
- Mental reveal via both Enter and Space, direct advancement after ratings, meaningful self-assessed results, and matching presentation on Home, History and Statistics. Missed practice includes partial/unknown words.
- Protected reading assessments have no reading assistance, hidden solutions, neutral saved feedback and no correctness-dependent auto-advance timer.
- Normal completion translations are context rather than hints. Japanese-only generation rejects sentences without explicit author approval; an authored approved sentence can be completed, and the variant is saved with the attempt.
- Explicit Quick Practice preference saves persist, while individual exercise launches and exams leave them intact.
- Every existing exercise renderer is exercised in the real production app, including contextual meaning and scaffolded completion. Choice uses number keys, typing uses Enter, and Enter/Space advance feedback.

The retained original journeys also pass: vocabulary/pack CRUD, Unicode CSV/XLSX import/export, backup/reset/restore in isolated contexts, interrupted sessions, manual overrides, navigation abandonment, voluntary finish, distinct deferred assessments, and bounded 5,000-word/50,000-attempt rendering/search.

Unit/integration coverage additionally verifies Dexie v1/v2-to-v3 migration preserving word IDs, active session snapshots and historical mental attempts; v1/v2 full-backup compatibility; formula rejection and transactional transfer; explicit Japanese-only spreadsheet boolean validation; duplicate-resolution reference remapping; weak-dimension selection; duplicate/stale submission rejection; automatic matching completion; alternate authored-sentence retries preserving original snapshots and the failed skill; and separate introduction follow-up provenance.

## Visual inspection

Reviewed screenshots include matching with a completed pair, mobile kana input, reading feedback, mobile mental results, desktop/mobile Statistics, settings, sentence authoring/preview and assessment setup. The screenshot inspection checks 18 route/viewport combinations. Charts now render immediately, including under reduced-motion preferences.

Reproduce with `node scripts/inspect-browser.mjs` while the production app is served on http://127.0.0.1:4173. It writes screenshots and `artifacts/browser-checks.json`, with empty errors/consoleErrors/externalRequests arrays in this run. Journeys also write screenshots under `test-results` when captured; Playwright clears that directory for each run. The final reading-hint/input journey passed separately after the 12-journey rerun. All artifacts/reports remain local and excluded from Git. The port remains fixed; launching a second server correctly failed rather than changing the origin or stopping the existing server.

## Measured performance

The v0.2.1 benchmark used 5,000 explicitly synthetic words and 50,000 historical attempts, kept entirely in memory. The manual 12-question mix excludes introductory cards. This run measured:

| Operation                    |   v0.2.1 |
| ---------------------------- | -------: |
| Mixed pool selection         |  0.67 ms |
| Grouped all-word analytics   | 69.46 ms |
| Generate 12 manual questions | 93.48 ms |

Raw output is `artifacts/performance-v021.json`. These are single local measurements, not controlled averages or general performance guarantees. The production Chrome large-collection journey also passed bounded rendering, exact search and the real 50,000-attempt denominator; no new browser latency comparison is claimed.

Historical measurements from the previous milestone remain useful context: v0.1 selection/analytics/generation measured 2,404.41 / 2,374.01 / 150,688.82 ms; v0.2.0 measured 0.51 / 45.09 / 93.28 ms. The new analytics include the additional difficulty and self-assessment breakdowns. These historical timings are not fresh v0.2.1 results.

To reproduce the current memory-only benchmark:

```powershell
$env:KOTOBA_BENCHMARK = 'v021'
npm.cmd test -- src/performance.test.ts
```

## Remaining limitations

- Native IME verification uses browser composition events, not every physical Windows IME implementation.
- Built-in input intentionally produces kana, not kanji; written-form requirements still need the system IME or an explicitly accepted variant.
- Japanese-only disambiguation and valid conjugations require author review. No fuzzy matching or grammar inference is used. The supplied eat/drink examples intentionally rely on their translations.
- Old history cannot reconstruct unrecorded reading assistance or other missing provenance. Recorded historical self-assessments are interpreted without inventing automatic correctness; old snapshots/outcomes are preserved.
- XLSX parsing and backup validation remain on the main thread; unusually large files can pause the interface. Existing 10 MB/10,000-row import and 50 MB restore limits remain.
- Very long unlimited sessions retain growing snapshots for resumability. Browser storage remains single-device and browser-controlled; separate full backups are still recommended.
- Adaptive weighting, difficulty thresholds and delayed retries are transparent engineering hypotheses, not a validated memory model or time-based scheduling system.
