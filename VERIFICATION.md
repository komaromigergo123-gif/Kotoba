# Verification · Kotoba v0.2.0 · 2026-11-27

Verified on Windows with Node.js 24.18.0, npm 12.0.2, and installed Google Chrome. Unit/integration tests used fake IndexedDB. Browser journeys and inspection used fresh isolated contexts; normal browser data was never reset or populated with fixtures.

## Final checks

| Check                                                 | Result                                                                                                                                                             |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Strict TypeScript and Vite production build           | Passed                                                                                                                                                             |
| Vitest                                                | 50 passed in 6 files; separate enabled performance benchmark passed                                                                                                |
| Production Playwright journeys                        | 20 passed                                                                                                                                                          |
| Actual desktop/mobile browser inspection              | Home, vocabulary, packs, sentences, practice setup, matching, feedback, results, statistics, history, settings, authored sentence editor/preview, assessment setup |
| Layout checks                                         | No horizontal overflow across 16 checked route/viewport combinations at 1440px and 390px                                                                           |
| Uncaught browser errors / console errors              | None                                                                                                                                                               |
| Non-loopback requests, with external requests blocked | None                                                                                                                                                               |
| Examples                                              | CSV and contextual XLSX regenerated successfully                                                                                                                   |
| Package and UI version                                | 0.2.0; lockfile retained                                                                                                                                           |

The final production bundle contains locally served assets only. ExcelJS is still dynamically imported (about 937 kB before compression). Upstream Zod annotation warnings remain harmless. Dependencies were not changed or downgraded; the existing compatible UUID override remains. No new dependency-audit result is claimed for this milestone.

## Measured performance

The before/after benchmark used the same Windows host, Node version, 5,000 distinct synthetic words and 50,000 synthetic historical attempts. Fixtures remained in memory and were never written to normal application storage. Generation used a 12-question manual mix of Japanese-to-English choice, meaning recall and reading. Adaptive introductory cards were explicitly excluded from the comparison.

| Operation                    |   v0.1 before | v0.2 after |
| ---------------------------- | ------------: | ---------: |
| Mixed pool selection         |   2,404.41 ms |    0.51 ms |
| All-word analytics workflow  |   2,374.01 ms |   45.09 ms |
| Generate 12 manual questions | 150,688.82 ms |   93.28 ms |

The analytics comparison measures the prior per-word full-history scans versus the new grouped workflow. Mixed selection no longer computes metrics that filtering does not need; generation computes explicit weights from grouped evidence. Generation eligibility now short-circuits instead of constructing a distractor list for every candidate word. Sentence eligibility uses examples indexed by vocabulary ID.

These are actual single-run local timings, not controlled averages or universal performance guarantees. The original benchmark harness hit its initial 120-second test timeout after completing and writing the baseline measurements; that timeout was raised for the retained reproducible harness. Final benchmark runs passed. Raw results are in artifacts/performance-before.json and artifacts/performance-after.json, excluded from Git.

The isolated Chrome large-collection journey also loaded 5,000 synthetic words and 50,000 synthetic attempts. It verified 50 rendered vocabulary rows, exact search to one word, and the real statistics denominator. One completed production run measured **1,477 ms** from navigation through IndexedDB hydration to the visible table and **31 ms** for search. The final run's timing is retained in test-results under large-collection-timing.json. Browser timings include rendering and storage access and are not directly comparable to the memory-only measurements. No browser baseline was collected before the implementation.

To reproduce memory measurements:

```powershell
$env:KOTOBA_BENCHMARK = 'after'
npm.cmd test -- src/performance.test.ts
```

## Behavioral coverage

Original tests continue to cover normalization, explicit English alternatives, kana policies, IME safety, reading eligibility, unambiguous choices/matching, exact planned counts, meaningful matching boundaries, duplicate submissions, matching errors/retries, manual overrides, immutable snapshots, reload persistence, import validation, Unicode CSV protection, stable-ID updates, transactional backup/restore, archival and pack deletion.

New focused tests cover weighted ordering without duplicate word objects; full vocabulary coverage before cycling; coverage carried into unlimited batches; clean exhaustion of weak/unpracticed pools; usable mixed sessions with unavailable exercises; adaptive objectives; introductory familiarity without objective credit; delayed bounded corrective retries; no padded immediate retries; tiny-pool introduction/exercise behavior; separate-session Strong evidence; historical dimension mapping; confusion tracking; persistent mental reveal/self-assessment; objective unknowns for self-assessment-only entries; equivalent Japanese responses without false target credit; explicit contextual meanings/conjugations/kana; legacy sentence compatibility; malformed contextual blank rejection; duplicate-resolution sentence-reference remapping; transactional failure rollback; distinct protected assessments; deferred matching without corrective repetition; v1/v2 backup acceptance and invalid-restore preservation; and an actual Dexie v1-to-v2 migration retaining words and attempt snapshots.

Chrome journeys exercise all original core flows plus mental recall by keyboard and reload, sentence creation and generated-question previews, contextual completion feedback, deferred assessment without answer/correctness leaks, complete missed-word practice, voluntary Quick Practice completion, and the large-collection fixture. Spreadsheet journeys use the real ExcelJS browser pipeline. Backup journeys reset only their isolated test context.

## Correctness and UX fixes

- Replaced repeated random target picks and duplicated-object weighting with unique-ID weighted coverage queues.
- Carried coverage and mixed weights into continued unlimited batches; rechecked filtered pools promptly and completed on exhaustion.
- Allowed available exercises to keep mixed sessions usable.
- Accepted explicitly stored Japanese equivalents while withholding target correctness evidence.
- Kept exposure, self-assessment, hints, reveals, overrides and corrective retries distinct.
- Prevented same-session repetition from satisfying Strong evidence; objective dimensions remain unknown after mental-only practice.
- Remapped both imported sentence reference fields through explicit duplicate resolution in the same transaction.
- Grouped/memoized analytics, indexed retry lookups and bounded table rendering.
- Preserved the result route when a Quick Practice session is finished.
- Updated browser helpers to wait for IndexedDB-backed UI initialization and explicitly choose manual mode when testing manual exercises.
- Preserved v0.1 sentence displays even when their old segments are not usable for contextual questions.

Adaptive defaults and their rationale are documented in README.md and ARCHITECTURE.md: introduce unfamiliar entries, scaffold initial familiarity when needed, prefer weak retrieval dimensions, use objective priorities as tie breakers, and delay/bound corrective practice. These are engineering hypotheses, not a scientific memory model.

## Remaining issues and practical limits

No known blocking feature failures remain after these checks. The following limits are explicit:

- XLSX parsing and full-backup validation remain on the main thread; unusually large files can pause the interface. Imports remain limited to 10 MB/10,000 rows per worksheet and restore files to 50 MB.
- Very long unlimited sessions retain growing question snapshots to preserve history and resumability; they are not compacted.
- Japanese sentence accuracy, accepted conjugations and sufficient contextual cues require author review. No arbitrary grammar or blank inference is attempted.
- v0.1 history cannot reconstruct provenance that was never recorded. New attempts retain explicit provenance; old question/answer snapshots are not rewritten.
- Native IME automation uses composition events, not every Windows IME implementation.
- Browser storage persistence is browser-controlled, and data remains single-device without synchronization.
- Performance fixtures cover representative collection size, not every possible highly ambiguous vocabulary distribution.

The inspection command is node scripts/inspect-browser.mjs. It writes screenshots plus artifacts/browser-checks.json. Reviewed screenshots include mobile assessment setup, sentence editor/question preview, and populated statistics. Artifacts and test reports stay local and are excluded from Git.
