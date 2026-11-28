# Verification · Kotoba v0.3.1 · 2026-11-28

Verified on Windows with Node.js 24.18.0, npm 12.0.2 and installed Google Chrome. Vitest uses fake IndexedDB. Browser journeys, screenshots and inspection use fresh isolated contexts; the restart test uses its own persistent profile under ignored test-results/. The user's normal browser profile and vocabulary database were never read, reset or modified. All seeded histories are explicitly synthetic, never claimed learning outcomes.

## Final verification

| Check                                                                  | Actual result                                                     |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Complete automated suite: `npm.cmd test -- --maxWorkers=2`             | 125 tests passed in 12 files; 8.12 seconds                        |
| `npm.cmd run build`                                                    | Strict TypeScript and Vite passed; final Vite build 9.22 seconds  |
| Standalone strict TypeScript check of `e2e/guided.spec.ts` and imports | Passed                                                            |
| Complete `npm.cmd run test:e2e` against final production assets        | 46 installed-Chrome journeys passed; 1.9 minutes                  |
| Additional fixed-origin static-server restart                          | Revealed introduction resumed unchanged at http://127.0.0.1:4173  |
| `node scripts/inspect-browser.mjs`                                     | 18 desktop/mobile route and interaction checks passed             |
| Inspection uncaught errors / console errors / external requests        | None; external network traffic blocked                            |
| Inspection horizontal overflow                                         | None in all 18 checks; guided mobile journeys also check overflow |
| Package, lockfile and visible version                                  | 0.3.1                                                             |
| `git diff --check`                                                     | Passed before publication                                         |

The unrestricted `npm.cmd test` command passed 124 tests earlier in development. Later unrestricted runs under variable machine load hit the existing five-second cold ExcelJS import timeout in files.test.ts. The final complete 125-test suite passed with two workers; no assertion or timeout was weakened. An initial guided 220-word completion test also exceeded the default five seconds, so that explicit 22-group integration journey has a 30-second budget. The final browser pass includes all existing 39 journeys plus seven guided journeys.

No dependency was added, replaced or downgraded. package-lock.json changes only the application version. The production build retains existing upstream Zod annotation warnings. Main JavaScript is 1,277.65 kB (390.16 kB gzip); ExcelJS remains a separate 936.82 kB chunk and the ZIP/XML adapter 126.32 kB. No new audit result is claimed.

## Guided workflow coverage

`src/guided/guided.test.ts` contains 12 focused integration tests covering stable source/legacy ordering, group generation and size changes, shared evidence, before/after-reveal persistence, duplicate ratings/group starts, independent ordinary sessions, safe question pools, phase transitions, distinct checks, difficult-word direction, earlier review, early finishes, concurrent preference updates, membership changes, archive/restore, permanent deletion, pack deletion, backup validation and migrations.

Full service-level journeys complete collections of 1, 5, 13 and 220 words, including all 22 groups of the latter. Failed/partial checks do not block the next group. Early finishes prioritize unassigned vocabulary and leave missing practice uncredited. New vocabulary added after collection completion changes the entry action to Learn new words. Group-size changes preserve the active IDs; settings merge against fresh transactional state so rapid edits do not overwrite each other.

Discovery reuses the mental answer card, hides readings/meanings before reveal, and writes familiarity rather than attempts. Known/shared vocabulary avoids redundant discovery. The first current-group pass covers every word before cycling; unfamiliar entries then receive independent recall. All targets/distractors/equivalents are constrained to introduced active members of this pack. Quick Practice exercise choices cannot produce a matching-only guided session. Meaning, production and reading remain separate evidence dimensions; no classification thresholds were changed.

Guided practice and checks use generateQuestions, submitAnswer, advance and the existing transaction/controller. Existing delayed correction limits and gaps remain intact. Checks sample distinct current words with no corrective repetition or pre-answer hints/readings; mental results are explicitly self-assessed. Voluntary answer review is unavailable during active exercise questions so it cannot create unrecorded assistance. Group results distinguish checked success, partial/full/unknown self-report, skipped/missing evidence, actual vocabulary coverage and words needing attention. There is no passing score or mastery percentage.

## Actual Chrome journeys

The isolated 50-word fixture uses bundled authored vocabulary with explicitly synthetic familiarity and checked history, a shared-pack word and an authored water sentence. The complete journey:

1. Starts discovery instead of matching and assigns exactly the first ten source-ordered IDs.
2. Skips redundant introductions for two words with useful existing evidence; introduces the other eight.
3. Uses keyboard reveal/rating, displays the authored example after reveal, and survives reload both before and after reveal.
4. Launches guided practice automatically and verifies every presented target and choice belongs to an introduced group.
5. Completes mixed typed/mental checks with honest partial/checked results, reloads group results, practices the difficult skill and returns to completion.
6. Completes all five groups, verifies a small earlier-word share in later practice, and reloads a partially answered recall check without duplicating targets.
7. Changes the completed pack action to Practice this pack, then adds a word and verifies Learn new words with only that new ID.
8. Preserves Quick Practice preferences and the two original shared-word attempts without copies; records no uncaught page errors or external requests.

Separate mobile journeys exercise 1-, 5-, 13- and 220-word packs at 390px, reveal/rating, mental retrieval, voluntary check skipping and stable short groups. The 220-word browser journey verifies progression past an entirely unfinished group into the next unassigned vocabulary. The 220-word pack is fully completed in the service test; the browser test deliberately covers the first groups and interruption/progression rather than claiming all 22 browser groups were completed.

A dedicated test closes and reopens installed Chrome using an isolated persistent profile, preserving the exact revealed introduction and later saved incorrect feedback. Another test navigates from guided practice into Vocabulary without abandonment, archives/restores a target, edits membership, reconciles the active phase, permanently deletes a practiced word, downloads/restores a full backup through Settings, and verifies unchanged attempt history and future eligibility.

An additional disposable check stopped and restarted only its own static server while a fresh Chrome context retained a revealed guided introduction. Reload at the fixed origin recovered identical journey state. It then ran the standard inspection. Records are in ignored artifacts/guided-server-restart.json and artifacts/browser-checks.json.

Desktop group results and mobile discovery screenshots were visually reviewed. Mobile spacing was reduced to keep the reveal control accessible above the bottom navigation. The existing regression journeys still cover Japanese IME composition/caret/paste/spaces, kana conversion preferences, matching without confirmations, reading protection, all exercise renderers, deferred assessments, sentence authoring, Unicode CSV/XLSX transfers, contextual ID remapping, archives/deletion, backup restoration, light theme and large-library pagination/search.

## Compatibility and persistence

Dexie version 4 only adds the packLearning table. v1/v2 migration regressions still pass; a new v3 migration test preserves vocabulary, attempts and settings byte-for-byte. Existing session/answer snapshots are not rewritten. Optional Pack.wordOrder records resolved import IDs in source order; ordering is accumulated and written once per affected pack within the existing import transaction.

Full backups write format 4 and retain guided preferences, groups, individual discovery/reveal state, session references, interrupted feedback, familiarity, attempts and historical deletion declarations. Formats 1/2/3 remain readable with empty guided state when absent. Restore validates relationships/conflicting sessions before replacement. New backups require v0.3.1 or newer to preserve guided state.

Pack progression is independent while word identity and evidence remain global. Removing pack membership does not remove history. Deleting a pack retains historical journey declarations and vocabulary and ends its guided session. Permanent deletion retains immutable questions/attempts and declares deleted IDs. Affected guided phases are reconciled using actual saved attempts; checks do not repeat already answered targets. Ordinary sessions remain independent and History links still show recorded guided sessions or resume their journey.

## Measured performance

Memory-only synthetic fixture: 5,000 words / 50,000 attempts, never inserted into normal user storage. A local observation recorded:

| Operation                             |        Time |
| ------------------------------------- | ----------: |
| Pool selection                        |     0.66 ms |
| Grouped analytics                     |   622.56 ms |
| 12 manual questions                   |   599.42 ms |
| 12 adaptive questions with history    | 1,154.44 ms |
| Guided group with 4,990 earlier words |   476.19 ms |

Raw output: ignored artifacts/performance-v031.json. Guided planning bounds distractor/eligibility work to the current group and selected earlier targets, filters generation evidence to that pool, and still checks equivalents across introduced vocabulary. Pack coverage reuses context's grouped session attempts. Reproduce with `$env:KOTOBA_BENCHMARK = 'v031'; npm.cmd test -- src/performance.test.ts`.

The final fresh-Chrome 5,000-word / 50,000-attempt journey rendered its initial 50 library rows in 1,567 ms and exact search in 33 ms. Raw output is in test-results/large-collection-*/large-collection-timing.json. These are individual observations under variable concurrent machine load, not controlled averages or claims of improvement/learning efficiency.

## Known limits

- Guided practice/check planning focuses on core meaning, reading and Japanese recall. Authored examples appear during discovery and feedback; contextual exercise families remain available in ordinary practice.
- Counts, familiarity heuristics and review weights are engineering defaults, not a validated memory/retention model. Workflow completion never establishes mastery. Mental ratings remain self-report.
- Review word lists are available during discovery/results, not during active exercise questions. Library familiarity remains editable separately.
- XLSX and full-backup validation remain on the main thread; unusually large files can pause the interface. Full restore files remain capped at 50 MB. Browser-controlled local storage still needs separate backups.
- Very long ordinary unlimited sessions retain growing question snapshots. No unrelated persistence rewrite was added.
- Physical touch devices and every Windows IME were not manually tested; Chrome viewport/composition automation verifies the supported controls. Authored ambiguity/conjugations remain the author's responsibility.

## Publication

Review source/tests/documentation and Git status/diff, run git diff --check, commit on the existing main branch with `v0.3.1 — Introduce guided vocabulary pack learning`, push to the configured origin and verify the remote commit. The completion report provides the actual hash and verified push result. Generated builds, screenshots, profiles, benchmark records, disposable verification helpers, dependencies and personal/user data are excluded from the commit.
