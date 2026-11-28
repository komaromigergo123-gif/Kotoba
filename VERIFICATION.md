# Verification · Kotoba v0.3.0 · 2026-11-28

Verified on Windows with Node.js 24.18.0, npm 12.0.2 and installed Google Chrome. Vitest uses fake IndexedDB; Playwright and inspection use fresh isolated Chrome contexts. The user's normal browser profile/database was never read, populated, reset or modified. All learning histories used for verification are explicitly synthetic, not real learning outcomes.

## Comprehensive verification

| Check                                                                          | Actual result                                                                |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| `npm.cmd ci --cache .npm-cache --no-audit --no-fund`                           | Passed; 387 packages; existing lockfile retained                             |
| `npm.cmd test`                                                                 | 113 tests passed in 11 files; final run 2.17 seconds                         |
| `npm.cmd run build`                                                            | Passed strict TypeScript and Vite production build; final build 9.08 seconds |
| Strict standalone TypeScript check of new `e2e/refinement.spec.ts` and imports | Passed                                                                       |
| Complete existing and new Playwright suite                                     | 39 installed-Chrome journeys passed in 56.1 seconds                          |
| `node scripts/inspect-browser.mjs`                                             | Passed; 18 desktop/mobile route and active-session checks                    |
| Uncaught browser errors / console errors                                       | None in inspection                                                           |
| Horizontal document overflow                                                   | None in all 18 inspection checks, or the new 390px mental-direction checks   |
| External requests with non-loopback traffic blocked                            | None                                                                         |
| Package, lockfile and visible application version                              | 0.3.0                                                                        |
| `git diff --check`                                                             | Passed before publication                                                    |

The final Chrome pass covers the reviewed production build, including corrected evidence labels, updated classification explanations and honest strongest-word empty states. Screenshots of practice setup, mobile vocabulary, statistics and directional mental recall were visually reviewed. Test helpers now expand the actual accessible native disclosures before configuring advanced/manual sessions; no correctness assertions were removed to accommodate the new UI.

Earlier runs caught and corrected two issues: selecting Custom exam accidentally inherited deferred feedback, and a new test used a nonexistent introduction button name. Custom exams retain immediate/deferred choice; assessment presets default to deferred. Source review additionally found cross-direction self-rating window dilution, missed mental direction loss, unknown-assistance confidence, and an empty live-context eligibility fallback; focused regressions cover their fixes.

The install omitted an audit request; no new audit result is claimed. npm blocked esbuild's postinstall under its installation policy, but its installed platform binary completed tests/builds. The production build retains existing upstream Zod annotation warnings. Main JavaScript is 1,252.32 kB before compression (382.55 kB gzip); ExcelJS remains a separately loaded 936.82 kB chunk and the ZIP/XML adapter 126.32 kB. No dependency replacement, breaking downgrade or remote runtime asset was introduced.

## Baseline audit and compatibility

The v0.2.2 deletion/import/XLSX implementation already handled the reported lifecycle fixes, so it was retained and regression-tested rather than reimplemented:

- Permanent single/bulk deletion removes library vocabulary and relevant live sentence links, retains attempts/immutable snapshots and explicit deleted-history declarations, and abandons affected active sessions transactionally.
- Archive/restore remains distinct. Bulk overwrite restores archived duplicates by default, optionally keeps them archived, preserves stable IDs/history/existing packs, and adds incoming memberships. v0.3.0 additionally preserves self-reported familiarity.
- Bulk skip/separate/individual duplicate resolution and contextual reference/target remapping remain transactional. Ambiguous senses are never merged by written form alone.
- Standard ExcelJS/openpyxl and namespace-prefixed workbook coverage, formula rejection, reversible CSV protection and Unicode/multi-value round trips pass.
- Historical deleted words remain in overall recorded statistics and snapshots, not current library counts or practice. A new import without an explicit former ID creates a new identity, with no automatic history transfer.
- Backups 1, 2 and 3 remain readable. Current full backups preserve new optional familiarity/direction/configuration fields, archived words, examples, attempts, deleted declarations and active progress. Use v0.3.0 to retain new metadata when restoring new backups.
- Dexie remains version 3: optional fields require no table/index migration, database clearing or historical snapshot rewrite. Existing v1/v2 migration tests still pass. Existing interrupted sessions retain their presented snapshots; updated adaptive selection applies only to unseen upcoming questions.

AGENTS.md now documents explicit permanent deletion instead of requiring archive for all referenced words, and permanently requires version-prefixed subjects, descriptive commit bodies, reviewed commits and verified pushes.

## Learning policy and evidence verification

`src/practice/policy.ts` centralizes the adjustable engineering policy. Deterministic identical-history tests demonstrate materially different Comprehension/Production distributions: Comprehension does not automatically introduce production, while Production heavily favors Japanese retrieval/completion. Balanced samples both. Untested skills are weighted within the objective rather than automatically treated as an obligation to complete every exercise.

Tests verify manual exercise restrictions, explicit weak-skill eligibility, typed/mental/mixed retrieval, known/self-reported familiarity avoiding redundant introductions, repeated self-ratings changing selection, explicit vocabulary weights and complete distinct-ID coverage before cycling. Current-session evidence adapts unseen prompts; no presented snapshot changes. When authored live examples disappear, a pending valid snapshot is retained instead of silently substituting an unrelated skill.

Meaning, production and reading mental recall use the same renderer/controller. Tests verify correct prompts/expected answers/dimensions, persisted reveal state, immediate rating advancement, protected production/reading prompts and no automatic correctness. Historical mental attempts map to meaning, their former direction, using existing assessment metadata. The inherent mental reveal is not a failure.

Self-assessment channels are explicitly unassisted, reading-assisted, other-assisted and historical unknown assistance. No missing reading-assistance flag is inferred. A reading-assisted Knew rating remains successful self-report, can identify written recognition difficulty, and does not create independent written recall. Separate per-skill self-rating windows prevent heavy practice in one direction from erasing a different weakness. Missed mental practice preserves its failed direction per target.

Independent eligible checked successes and failures keep their denominator. Corrections, follow-ups, equivalent answers, manual overrides, assistance and self-ratings remain separate. Positive self-ratings cannot dilute difficulty to establish objective Strong. Objective profiles permit strong comprehension while Japanese production remains Not assessed; production and Balanced have their own requirements, including three successful sessions in each required core direction. A single production success cannot establish Balanced Strong. Skill/overall threshold, separate-session, single-session, recognition-only and corrective-only cases are covered.

Correction tests verify duplicate-submission guards, configured gaps, per-word limits, a shared ceil(initial targets / 4) addition cap, no padding near finite ends, varied authored contextual retries and manual-acceptance retry cancellation. Introductions and corrections share the addition budget. No uncontrolled session growth or time-based scheduling was added.

## New library, assessment and answer workflows

Quick familiarization is optional from packs, selected vocabulary or the current filtered pool. Written form precedes reveal; subsequent familiarity ratings are explicitly self-report after seeing answers, not retrieval attempts. Markings can be changed/cleared, survive overwrite/full backup and leave objective history intact. Ordinary directional mental sessions remain available for actual recall evidence.

Library search uses cached explicit Japanese/reading/English text and WanaKana romaji reading lookup. Filters add objective-specific knowledge, unpracticed/weak/familiarity evidence and authored-context availability; sorting includes reading. Visible-page selection, all matching entries and entire-library selection are distinct, with an outside-filter count. Selected vocabulary launches practice directly; archived selections are excluded from both the target list and planned count, rather than padding practice with repeats. Unit tests verify search and page selection preservation; Chrome verifies romaji lookup, full-filter selection, familiarization and clearing.

Assessment presets cover meaning, reading, production, mixed receptive, Balanced and deliberate directional self-assessment. Objective assessments exclude mental/introduction, sample distinct vocabulary, cap to actual eligibility, disable hints/readings/reveals/retries and default to deferred feedback. Self-assessments are explicitly labeled and never assigned objective scores. Results show skill and pack samples; shared memberships reuse a word's underlying attempts.

Comparison matches only the same vocabulary ID, dimension, interaction, prompt, accepted answers and kana/context policy. Tests cover improved/incorrect matched observations and reject incompatible exercise distributions, edited answers and manual evidence. The Chrome workflow completes two seven-word assessments with requested count 50, resumes saved feedback after reload, and verifies seven newly correct matched prompts. No controlled retention or future-memory claim is made.

Rejected typed answers expose submitted and accepted forms. The learner can manually accept once or persist an explicit word/context alternative in-session. Tests cover English meanings, Japanese variants, readings and authored context. Manual provenance and original expected/automatic outcomes remain intact. Approved completion alternatives are removed from conflicting authored distractors; changed examples cause a complete transaction rollback. Context feedback distinguishes dictionary and surface forms, while contextual meaning withholds the translation until feedback.

## Actual browser journeys

The 31 existing journeys still cover every exercise family, keyboard and mouse controls, matching without confirmations, IME composition/caret/paste/spaces, reading protection, saved defaults, interruptions, sentence editing, CSV/XLSX import/export, archived overwrite, deletion, backup restore, light/mobile layouts and the large synthetic library.

Eight additional journeys use `e2e/refinement-fixture.ts`: synthetic known/basic and unfamiliar/intermediate vocabulary, overlapping English meanings, alternate forms/readings, authored context, shared packs, an archive, a permanently deleted historical target and mixed evidence. They complete:

1. Comprehension adaptive practice.
2. Production adaptive practice.
3. Balanced adaptive practice.
4. Meaning mental recall with reading assistance, keyboard reveal/rating and reload recovery at 390px.
5. Japanese mental production with protected readings, keyboard/rating and reload recovery at 390px.
6. Mental reading recall with protected readings, keyboard/rating and reload recovery at 390px.
7. Romaji search, filter-wide selection, familiarization and clearing without attempt mutation.
8. Two complete distinct deferred assessments and matched-word comparison.

These are scripted interactions in installed Chrome, not a claim of physical testing on every touch device or Windows IME. New mobile screenshots verify usable controls and no document overflow. The regular inspection also exercises all principal pages and active matching/input/results at 1440px/390px with external requests blocked.

## Actual performance measurements

Memory-only synthetic fixture: 5,000 words / 50,000 attempts, never written to normal storage. One local run measured:

| Operation                                                 | Measurement |
| --------------------------------------------------------- | ----------: |
| Pool selection                                            |     0.67 ms |
| Grouped analytics including skill/objective profiles      |   178.00 ms |
| 12 manual questions                                       |   136.95 ms |
| 12 adaptive questions with the complete synthetic history |   276.70 ms |

Raw local output: `artifacts/performance-v030.json`. Reproduce with `$env:KOTOBA_BENCHMARK = 'v030'; npm.cmd test -- src/performance.test.ts`. The representative installed-Chrome fixture also measures initial 50-row library readiness and exact search; the final run measured 1,610 ms to render the initial 50-row library and 34 ms for exact search. The raw observation is in `test-results/large-collection-*/large-collection-timing.json`. Measurements are single observations on this machine, including concurrent verification load, not controlled averages or a claimed improvement over earlier releases.

Browser screenshots/console/layout records stay in ignored `artifacts/` and `test-results/`. Builds, node_modules, caches, reports, browser profiles and personal data are excluded from the commit. The existing documented upstream XLSX source fixture remains intentional test data.

## Limits and explicit deferrals

- Active interaction duration, background/pause-aware timing and longitudinal efficiency cohorts are deferred. Reliable instrumentation needs additional persistent lifecycle semantics; historical answer timers cannot reconstruct it honestly. Results retain distinct vocabulary, independent checks/successes, corrections and explicitly labeled elapsed wall-clock duration.
- A separate actual-recall placement session is unnecessary: the familiarization workflow records post-reveal self-report and existing directional mental sessions provide recall evidence. No extra exercise family or placement-specific mastery is added.
- Practice preset management and additional named ordinary-practice presets are deferred: saved Quick Practice, direct exercise/pack/weak-skill/selected-word actions and assessment presets cover the practical launches without another configuration layer.
- Flawed contextual examples can be edited from vocabulary management through Sentences. An additional reporting workflow, arbitrary Japanese ambiguity/conjugation inference and automatic semantic English grading are deferred; authored alternatives and explicit approval remain the safe boundary.
- Assessment comparison is intentionally conservative: different renderers, prompts or answer policies have no matched score. It compares completed objective evidence, not mental self-rating changes or scientifically controlled retention.
- Unlimited session snapshots still grow with practice length. No speculative persistence rewrite was added because this milestone did not establish a practical failure requiring one. Very long-session compaction remains future work.
- Full backup validation/XLSX parsing still run on the main thread and can pause on unusually large files. Browser storage remains local and browser-controlled; separate full backups are necessary.
- Native IME verification uses composition-event automation; every physical Windows IME/device was not tested. Sentence disambiguation/conjugated alternatives still require author review. Strong labels and adaptive weights are transparent engineering hypotheses, not validated memory probabilities.

## Publication

Completed work is reviewed with Git status/diff and `git diff --check`, committed on the existing `main` branch with a `v0.3.0 — ...` subject and a detailed body, pushed to the configured origin, and verified against the remote branch. The completion report supplies the actual commit hash, subject, body summary and push result; no generated artifacts or browser/user data belong in the commit.
