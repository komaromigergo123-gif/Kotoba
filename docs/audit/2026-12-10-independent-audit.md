# Kotoba — Independent product and code audit (2026-12-10)

Investigation only. No production code, data, configuration, migration or deployment was changed. The audit branch adds this report, diagnostic tests and scripts under `docs/audit/diagnostics/`, and screenshots under `docs/audit/screenshots/`. All data was synthetic, in isolated test databases (fake IndexedDB) and fresh browser profiles. Supabase and Azure were not contacted: the browser build had no cloud configuration, audio was mocked, and the sync transport was tested against a mocked client. The production project was not accessed.

| Item | Value |
| --- | --- |
| Baseline | `main` = `origin/main` = `4d78c8f` (v0.14.4 production release record; application released from `10b2324`) |
| Audit branch | `claude/focused-pasteur-630a46`, created from that commit |
| Perspectives | Architecture, QA, UI/UX, Japanese learner, database and sync, security and reliability |
| Accepted decisions | D12 and D16 were respected and are not reopened. A45/D08 is an open item: AUD-02 adds materially new evidence about when a full upload happens. It does not reopen the D08 timeout decision itself. |

## Contents

1. [Summary of findings](#summary-of-findings)
2. [Confirmed bugs](#1-confirmed-bugs)
3. [Data integrity and security risks](#2-data-integrity-and-security-risks)
4. [UI/UX inconsistencies](#3-uiux-inconsistencies)
5. [Learning effectiveness concerns](#4-learning-effectiveness-concerns)
6. [Performance and maintainability](#5-performance-and-maintainability)
7. [Test coverage gaps](#6-test-coverage-gaps)
8. [Optional product improvements](#7-optional-product-improvements)
9. [Overall assessment](#overall-assessment)
10. [Appendix A: checks run](#appendix-a-checks-run)
11. [Appendix B: diagnostics and how to rerun them](#appendix-b-diagnostics-and-how-to-rerun-them)

## Summary of findings

| ID | Severity | Confidence | Title | Section |
| --- | --- | --- | --- | --- |
| AUD-01 | High | Confirmed | Custom and Quick practice ignore the selected exercises when “Choose exercises adaptively” is on (the default). They also turn about half of typed checks into self-assessed Mental recall, including the retired directional form. | 1 |
| AUD-02 | High | Confirmed mechanism, probable impact | The first upload of every app session is a full library snapshot, so the A45 full-upload limit applies to everyday use. | 2 |
| AUD-03 | Medium | Confirmed | In long sessions, each answer rewrites and synchronizes three full copies of the session, so each sync grows linearly with session length | 2 / 5 |
| AUD-04 | Medium | Probable | Anyone can create an account on the single-learner Supabase project and use its storage and the shared neural-audio quota | 2 |
| AUD-05 | Medium | Confirmed | “Accept & save alternative meaning” creates a new primary meaning (sense), not an accepted answer. The new sense becomes an English prompt and makes the pack’s exam result outdated. | 1 / 4 |
| AUD-06 | Medium | Confirmed | Guided practice with the default “Mixed” setting schedules directional Mental recall that can never earn preparation credit (about 28% of recall questions) | 4 |
| AUD-07 | Low | Confirmed | npm audit reports 2 high and 5 moderate advisories in production dependencies (ExcelJS’s Node-only zip and glob code), not reachable in the shipped bundle | 2 |
| AUD-08 | Low | Confirmed | The exported workbook’s instructions still describe the retired `japanese_only` approval | 3 |
| AUD-09 | Low | Confirmed | The visible “Edit word” button in practice feedback is named “Edit vocabulary” for assistive technology | 3 |
| AUD-10 | Low | Probable | The whole-library undo guard is computed about three times per answer (30.6 ms of CPU per computation at 5,000 words, plus full table reads) | 5 |
| AUD-11 | Low | Confirmed | The deployment workflow publishes every push to `main` without running checks or tests | 5 / 6 |
| AUD-12 | Low | Probable | Adaptive replacement questions use the whole library as their answer pool, while the initial plan uses the introduced pack words | 5 |

Shared root causes: AUD-01 and AUD-06 both come from the hidden “Mixed” retrieval conversion, which still generates directional Mental recall. AUD-02 and AUD-03 together set the upload volume and the library growth.

---

## 1. Confirmed bugs

### AUD-01 — Custom/Quick practice ignores the selected exercises and silently substitutes self-assessed Mental recall

- **Severity:** High. **Confidence:** Confirmed (unit diagnostics and real browser runs).
- **Affected functionality:** Practice → Custom practice and Quick practice (saved preferences). Both use `settings.config`, whose defaults are `adaptive: true` and `retrieval: 'mixed'` (`src/domain/models.ts:205`, `:211`). Pack practice, guided learning, preparation and exams are not affected by the first part, because they set `adaptive: false`.
- **Expected:** PRODUCT_SPEC.md line 35 says “Manual exercise and weak-skill restrictions are authoritative.” The Exercises checkboxes stay enabled next to “Choose exercises adaptively”, so the learner reasonably expects adaptivity to choose *among* the selected exercises. STABILIZATION R02 records that “Retrieval interaction / Mental recall direction in custom practice” and “directional Mental recall” are retired. PRODUCT_SPEC line 64 keeps directional Mental recall only as readable history.
- **Actual:**
  1. When `adaptive` is on in ordinary practice, `permittedExercises` returns every registered exercise and ignores `config.exercises` (`src/practice/policy.ts:53-58`).
  2. Under the hidden default `retrieval: 'mixed'`, the engine converts Meaning recall, Word building and Kanji reading into Mental recall with probability 0.5. A converted Word building or Kanji reading becomes the *directional* form (“Recall the Japanese word.” / “Recall the reading.”). See `src/practice/engine.ts:407-419` for initial planning and `:1217-1233` for adaptive replacement in `advanceSaved`. Since R02 removed the retrieval control, the learner cannot see or change this.
  3. The Exercises checkboxes are never disabled while adaptive is on (`src/practice/PracticeSetup.tsx:180-212`).
- **Reproduction (browser):**
  1. Use a fresh profile and add the starter collection. Mark words as practiced or familiar: adaptive selection introduces words that have no history.
  2. Open Practice → Custom practice. Uncheck every exercise except **Kanji reading** and leave **Choose exercises adaptively** checked (the default). Set the question count to 12 and press Start practice.
  3. Look at the exercise titles, or read `sessions[].questions[].exercise` in IndexedDB.
- **Evidence:**
  - Seven browser sessions under these settings planned 80 questions. Only **7 were Kanji reading (8.8%)**. **40 were Mental recall, 24 of them directional.** The rest were Word building, Meaning recall, English → Japanese and Matching pairs. Two of the seven sessions contained no Kanji reading question at all. Plans are printed by `docs/audit/diagnostics/capture-findings.mjs`.
  - [Setup dialog, desktop](screenshots/custom-practice-kanji-only-adaptive-desktop.png) and [phone](screenshots/custom-practice-kanji-only-adaptive-phone.png). Question 4 of such a session is a self-assessed [“Recall the reading.” Mental recall](screenshots/custom-practice-kanji-only-got-mental-reading.png) instead of a typed Kanji reading check.
  - `docs/audit/diagnostics/adaptive-exercise-selection.test.ts`, with only Matching pairs selected and adaptive on, generated seven exercise types (en-ja-choice, ja-en-choice, ja-en-type, matching, mental, reading, word-building). With only Kanji reading selected, 526 generated questions included 51 Kanji reading (9.7%) and 257 Mental recall. With adaptive unchecked, the selection is respected.
- **User impact:**
  - A learner who chooses specific exercises, for example to drill readings, mostly gets other exercises.
  - About half of what would be objective typed checks become self-ratings. These feed weakness detection and Statistics with less reliable evidence.
  - Directional Mental recall, documented as retired, is still produced for new sessions.
  - The controls look functional but have no effect in the default state, which runs against the application-wide consistency requirement in AGENTS.md.
- **Recommended correction:** This needs an owner decision on intent. Two options:
  - (a) Adaptive chooses among the selected exercises: intersect with `config.exercises` in `permittedExercises` and in the `advanceSaved` replacement path. Convert to Mental recall only when Mental recall is selected, and only to the current meaning-and-reading form.
  - (b) If “adaptive = any exercise” is intended, disable the Exercises checkboxes while adaptive is on, say what adaptive chooses, and still stop generating directional Mental recall.

  Either way, keep saved questions of existing sessions unchanged (historical compatibility).
- **Complexity:** Low–medium: policy, two engine sites and the setup UI. Add a data-compatibility note: saved configurations already carry `retrieval: 'mixed'`.
- **Regression tests:** A unit test that `permittedExercises` with adaptive on returns only selected exercises. An engine test that `generateQuestions` and `advanceSaved` never emit unselected exercises or directional Mental recall for new ordinary sessions. A browser test of the default path, Custom practice with adaptive left on and Kanji reading only. Today `e2e/fixtures.ts:58` always unchecks adaptive, so this path has no browser coverage (see T1).

### AUD-05 — “Accept & save alternative meaning” stores a new primary meaning instead of an accepted answer

- **Severity:** Medium. **Confidence:** Confirmed (unit diagnostic and browser).
- **Affected functionality:** Meaning recall feedback → Accept & save alternative meaning (`src/practice/ActiveSession.tsx:927-941`), handled by `acceptManually` (`src/practice/engine.ts:1456-1466`).
- **Expected:** The confirmation reads “Add ‘X’ as an accepted answer?” PRODUCT_SPEC line 11 says “Meanings can carry accepted alternatives”. The word editor has a per-meaning “Accepted English alternatives” field (`meaningDetails[].acceptedAnswers`). An accepted answer should be accepted for grading without becoming a definition that is shown and prompted.
- **Actual:** The text is appended to `word.meanings` (`engine.ts:1461`), so it becomes a separate primary meaning. Every word saved through the vocabulary form carries `meaningDetails` (`src/components/WordForm.tsx:65-76`). For those words each meaning is a sense, and production exercises choose a random sense as the English prompt (`src/practice/exercises.ts:220` selects the senses, `:232-235` picks one, `:258` and `:268` use it as the prompt). As a result:
  - the accepted text is shown as an English → Japanese, Word building or production prompt;
  - it is listed as a definition in feedback and in the editor, with its own “Alternatives for …” field;
  - it changes the exam content fingerprint (`wordContents` includes `meanings`, `src/progression/policy.ts:206-222`). A pack learned through a passed exam then loses its learned status until a retake (`src/progression/examHistory.ts:30-32`, `src/guided/progression.ts:284`). Below full preparation, earned access through the earlier exam is also withdrawn (A29: edited vocabulary revokes the shortcut). The dialog does not mention this.
- **Reproduction:**
  1. Open Custom practice, uncheck adaptive, select Meaning recall only and set the count to 1.
  2. Type a wrong but plausible answer and press Check answer.
  3. Choose Accept & save alternative meaning → Accept & save.
  4. Open Edit word.
- **Evidence:**
  - [Confirmation dialog](screenshots/accept-save-alternative-dialog.png) (“…as an accepted answer?”).
  - [The word editor afterwards](screenshots/accept-save-alternative-word-editor.png) lists the text as a third English meaning (防御: defense / defence / a loosely related synonym).
  - `docs/audit/diagnostics/manual-alternative-meaning.test.ts`: after acceptance, the senses are `water` (id `sense-0`) and the new text (no id). The English → Japanese generator produced both `water` and the accepted text as prompts. `currentExamContents(previous, …)` turned false.
  - The existing test `src/practice/refinement.test.ts:363` asserts the `meanings` write. This codifies the behavior, so a correction needs an owner decision and a changed expectation, not a weaker test.
- **User impact:** A synonym accepted once in practice silently becomes a definition and a prompt. A loose synonym used as an English → Japanese prompt is ambiguous, which defeats production practice. Learned packs revert to “not learned” without warning.
- **Recommended correction:**
  - Store the text as an accepted answer of a sense: the only sense when there is one; with several senses, ask which one (owner decision on the multi-sense UX).
  - Change the button label to match (“Accept & save accepted answer” or similar).
  - Decide whether accepted alternatives should outdate exam results. F03 makes accepted answers part of exam content, which is defensible. If they should, warn in the dialog.
- **Complexity:** Low–medium.
- **Regression tests:** The engine test asserts that the text lands in `meaningDetails[].acceptedAnswers` and not in `meanings`. Generators never prompt with an accepted answer. A browser test covers the dialog wording and the editor result.

---

## 2. Data integrity and security risks

### AUD-02 — The first upload after every app load is a full snapshot (A45 exposure on everyday use)

- **Severity:** High. **Confidence:** Confirmed mechanism (engine and transport code paths, diagnostic). The impact is probable and grows with the library.
- **Affected functionality:** Cloud synchronization on every device, every app session (page load, PWA relaunch or reload) in which the first sync has local changes to send.
- **Expected:** A45/D08 and SETUP.md:60 list when a full snapshot is uploaded: first upload, format adoption, study-time reset or restore, and keeping the local version in a conflict. They state “Deltas and downloads are unaffected.” ARCHITECTURE describes deltas “against a known matching base”.
- **Actual:**
  - The delta base is a module-level in-memory cache, `pulled` (`src/sync/transport.ts:8`). After a load it is empty.
  - The ordinary sync calls `pull(false, state.revision)` (`src/sync/engine.ts:307`). When the server revision equals the acknowledged revision, the transport returns `{ snapshot: null }` without downloading or caching anything (`transport.ts:69-70`).
  - The upload that follows (`engine.ts:363-371`) reaches `push`. `push` builds a delta only when `pulled?.revision === revision` (`transport.ts:101-107`), so it sends the **whole library**.
  - The durable acknowledged base (`state.base`, the exact canonical content the server holds) is persisted but not used to build the delta.
- **Reproduction:** Run `docs/audit/diagnostics/sync-full-upload-after-reload.test.ts` (mocked Supabase client). The first upload after a simulated reload is `format: "kotoba"` (6,328 bytes for a 20-word library). The next change in the same page is `kotoba-delta` (82 bytes).
- **Impact:**
  - The production library was 3,709,798 bytes on 2026-12-09 (revision 1750, STABILIZATION). It was 3,144,043 bytes at D08 and 3,463,089 bytes before the v0.14.2 rollout. Every app session with a change therefore uploads about 3.7 MB instead of a few kilobytes: mobile data, battery and Free-plan database work, since each full upload replaces the whole jsonb row.
  - A45 measured that full uploads fail above about 8.6 MB under the default 8 s statement timeout (`57014`, HTTP 500), and that a 43 MB upload restarted the Free database. Once the library passes that size, **every session’s first sync fails**, and retries are full uploads again. Sync then stops for good until the owner intervenes. Local data is preserved, but devices diverge.
  - A45’s own reopen trigger is about 6 MB. At the growth recorded during stabilization (about 0.25–0.5 MB/day of heavy use; usage-dependent, an estimate), that is weeks to months away. AUD-03 accelerates growth.
- **Recommended correction:** When the server revision equals the acknowledged revision, build the delta from the persisted acknowledged base. Parse `state.base`, whose exact equality with the server content is already guaranteed by receipts and readback. Alternatively, seed the transport cache from it after the owner check. Keep full uploads for the documented occasions (generation change, adoption). Update SETUP.md:60 and A45 to describe the corrected behavior, or this exposure if it is deferred.
- **Complexity:** Medium. Delta correctness against the server row must be proven: version, generation, study-time rows and the export-time field.
- **Regression tests:** An engine and transport test with a persisted acknowledged base, a fresh module and an unchanged remote revision asserts that the upload is a delta. Another asserts that a changed remote revision still downloads. Add an opt-in hosted check that the payload size stays bounded after a reload.

### AUD-03 — Long sessions: per-answer writes and sync deltas grow linearly with session length

- **Severity:** Medium. **Confidence:** Confirmed (diagnostic). The transfer totals below are calculations from measured values.
- **Affected functionality:** All long sessions, especially pack practice, which is unlimited by default (`packPracticeConfig`, `src/progression/policy.ts:174`). This compounds with sync after every answer: `storagemutated` triggers a sync after 2.5 s (`src/sync/service.ts:182-192`).
- **Expected:** An answer’s write and sync cost should be roughly constant.
- **Actual:** Each answer rewrites the whole session row (questions, feedback, history) and an undo checkpoint holding two more full copies: `session` and `expectedSession` (`src/practice/undo.ts:53-64`). `sessions` and `undoCheckpoints` are portable tables, so all three copies go into every delta.
- **Evidence:** `docs/audit/diagnostics/long-session-growth.test.ts` (unlimited Meaning recall):

  | Answers | Session row | Per-answer delta |
  | --- | --- | --- |
  | 100 | 56,881 B | 170,932 B |
  | 200 | 106,347 B | 319,331 B |
  | 300 | 155,731 B | 467,483 B |
  | 400 | 211,374 B | 634,413 B |

  The delta per answer is about 1.6 KB × answers so far. Summed over a session with one sync per answer, that is roughly 8 MB of upload for 100 answers, 32 MB for 200 and 127 MB for 400. Completed sessions keep their rows, so long sessions also enlarge the library permanently (AUD-02).
- **User impact:** Mobile data use and battery in long sessions, slower syncs as a session grows, and IndexedDB write amplification.
- **Recommended correction:**
  - Store a compact undo guard, such as a session revision or hash, instead of a second full `expectedSession` copy.
  - Store only the fields undo needs instead of the full previous `session`.
  - Consider whether undo checkpoints need to be portable. That is a compatibility decision, because older readers accept the field.
  - Consider bounding retained unlimited batches.
- **Complexity:** Medium–high (portable-format compatibility, undo semantics, D12/D16 interactions must be rechecked).
- **Regression tests:** A size-bound test on the per-answer delta (for example, independent of answers so far beyond the current question), plus undo correctness tests across the new representation.

### AUD-04 — Open self-registration on a single-learner project

- **Severity:** Medium. **Confidence:** Probable. The code and documentation were confirmed. The production Auth setting was not inspected, and the owner may already have disabled sign-ups.
- **Affected functionality:** Supabase Auth and storage, the `japanese-audio` quota.
- **Expected:** A personal deployment should not let strangers consume its capacity or cost-capped services.
- **Actual:**
  - Settings → Account offers account creation (`src/sync/SyncSettings.tsx:76-90`, `signUp`).
  - SETUP.md:9 asks to keep email confirmation and disable anonymous sign-ins, but not to disable new sign-ups once the owner account exists.
  - The project URL and publishable key are public in the bundle (by design). Anyone can register (disposable email suffices for confirmation) and then:
    - store up to the 64 MiB server cap per account. The Free database is 500 MB, and A45 showed a 43 MB upload restarting the database;
    - consume the project-wide neural-audio quota. The quotas are 100,000 characters per account and 200,000 per project per month (`supabase/migrations/202611290001_mobile_sync.sql:73-74`), so two throwaway accounts exhaust the owner’s audio for the month, and the owner falls back to local voices.
  - RLS prevents reading other users’ data. This is a capacity and abuse issue, not a confidentiality issue.
- **Recommended correction:** Owner action: disable “Allow new users to sign up” in Supabase Auth after creating the owner account, and add that step to SETUP.md. Optionally hide “Create account” when a build-time flag says sign-ups are closed. Optionally restrict the audio function and RPC to an allowlisted user ID.
- **Complexity:** Low (configuration and documentation).
- **Regression tests:** None for the configuration. A unit test if a UI flag is added.

### AUD-07 — Dependency advisories (not reachable in the shipped bundle)

- **Severity:** Low. **Confidence:** Confirmed.
- **Actual:**
  - `npm audit --omit=dev` reports 7 advisories (2 high, 5 moderate), all through `exceljs@4.4.0`: `unzipper` Zip Slip (GHSA-2756-j7rr-9464), `archiver`, `archiver-utils`, `zip-stream`, `glob`, `rimraf`.
  - Including development dependencies, it reports 10 advisories, adding `minimatch`, `vite-plugin-pwa` and `workbox-build` (glob and minimatch).
  - The application imports `exceljs` dynamically (`src/transfer/files.ts:234`, `:514`). Vite resolves the package’s `browser` field to the prebuilt `exceljs.min.js`, and no filesystem extraction exists in the browser. The vulnerable paths are Node-only, and the build tooling runs on trusted input.
- **Recommended correction:** Track upstream. Do **not** run `npm audit fix --force`: it proposes downgrading ExcelJS to 1.7.0 and vite-plugin-pwa to 1.1.0 (breaking). Consider `overrides` for transitive `glob`/`minimatch` in tooling, or replacing the ExcelJS writer in the long term.
- **Complexity:** Low (tracking) to medium (replacement).

**Security review notes (no finding):**
- No `dangerouslySetInnerHTML`, `innerHTML`, `eval`, `new Function` or `document.write` in `src/`. React escapes text, and imported text is rendered as text.
- Workbook import rejects DTDs and bounds normalized XML output (A36), file size (10 MB) and entry counts.
- The sync RPC is a `SECURITY INVOKER` public wrapper over a `SECURITY DEFINER` private function with owner checks, a revision precondition, receipts and row validation. Grants are `authenticated` only (from the migrations).
- The audio function validates the bearer with `auth.getUser`, reserves quota atomically, caps request length, and enforces the origin allowlist when an `Origin` header is present. Non-browser callers still need a valid JWT; see AUD-04.
- No secrets in the repository: `.env.example` holds placeholders, and the build uses only the publishable key.

---

## 3. UI/UX inconsistencies

The application-wide UI inventory (`node scripts/inspect-browser.mjs`, 456 screens: phone, short, tablet and desktop in both themes) **matched the committed v0.14.4 baseline exactly**: identical metrics on every screen, 0 console errors, and the same 15 documented missing captures. A separate exploratory pass over the new sectioned official exam on phone, tablet and desktop in both themes found no layout defect. It covered the entrance, section transitions, Meaning recall, Word building, the submit confirmation and results, with no horizontal overflow and no console errors. Representative captures: [phone dark question](screenshots/exam/phone-dark-meaning-recall.png), [phone light section transition](screenshots/exam/phone-light-word-building.png), [desktop light confirmation](screenshots/exam/desktop-light-submit-confirmation.png), [tablet dark results](screenshots/exam/tablet-dark-results.png).

AUD-01 (enabled controls that have no effect) and AUD-05 (dialog wording that does not match the stored result) are the substantive UI findings. Two small ones:

### AUD-08 — Exported workbook instructions describe the retired `japanese_only` approval

- **Severity:** Low. **Confidence:** Confirmed.
- **Where:** `src/transfer/files.ts:559`. The Instructions sheet says “Completion normally shows the translation as context. japanese_only: optional true/false author approval for sufficiently disambiguated Japanese-only prompts.”
- **Expected:** PRODUCT_SPEC line 11 and A19: Sentence completion always shows the translation. Japanese-only completion is retired, and an existing approval is kept as data but not used.
- **Correction:** Reword. The column is retained for compatibility, is not used, and completion always shows the translation. Keep the column for round-trip compatibility.
- **Complexity:** Trivial. **Test:** Assert the Instructions text in the existing workbook export test.

### AUD-09 — Visible label “Edit word”, accessible name “Edit vocabulary”

- **Severity:** Low. **Confidence:** Confirmed.
- **Where:** `src/practice/PracticeEditor.tsx:47-48`. The button shows “Edit word” and opens a dialog titled “Edit word”, but `aria-label="Edit vocabulary"` replaces the name. This is the only such mismatch found among buttons with visible text.
- **Impact:** Speech-control users saying the visible label miss the control (WCAG 2.5.3 Label in Name). It also conflicts with “Dialog titles match the controls that open them.”
- **Correction:** Remove the `aria-label`. Seven test references to “Edit vocabulary” would change selector. That is a rename, not a weaker check.
- **Complexity:** Trivial.

---

## 4. Learning effectiveness concerns

Only objective defects or contradictions with the documented product direction are listed. Preferences are in section 7.

### AUD-06 — Guided practice schedules directional Mental recall that cannot earn preparation credit

- **Severity:** Medium. **Confidence:** Confirmed (diagnostic).
- **Affected functionality:** Guided initial practice and preparation with the default pack preference “Practice interaction: Mixed” (`src/guided/models.ts:6`).
- **Expected:**
  - PRODUCT_SPEC line 31: Mental recall asks for meaning and reading, and “Knew it … can satisfy only its own requirement”.
  - Lines 22 and 64: directional Mental recall survives as history.
  - Guided practice exists to earn preparation, so scheduled questions should be able to earn it.
- **Actual:**
  - `planGuidedQuestions` converts about half of the chosen recall exercises to Mental recall. A chosen Word building becomes production-direction and Kanji reading becomes reading-direction (`src/guided/policy.ts:197-203`).
  - `skillProgress` skips every Mental recall whose direction is not meaning (`src/progression/skills.ts:83`), so a perfect “Knew it” on these questions completes no requirement.
  - The planner also counts the question as the word’s single Mental recall for the session.
- **Evidence:** `docs/audit/diagnostics/guided-directional-mental.test.ts`.
  - Default preferences, 10 unfamiliar words, 50 plans: 800 scored questions. Of the 284 recall questions, 80 (28%) were directional (49 production, 31 reading), against 50 meaning-and-reading Mental recall.
  - `skillProgress` returns `[]` for “Knew it” in either direction and `['mental']` for meaning-and-reading.
- **User impact:** Roughly a quarter of guided recall questions cannot advance preparation. Words need extra sessions, the next group unlocks later, and the learner sees no progress for answers rated “Knew it”.
- **Recommended correction:** Shares the AUD-01 root cause. Generate only the current meaning-and-reading Mental recall when converting, or credit a directional rating toward the requirement it tests. The second option is an owner decision; D03 concerns weight, not direction.
- **Complexity:** Low.
- **Regression tests:** A planner test that no new guided question is directional. A preparation test that every scheduled scored question type can complete a requirement.

AUD-01 (self-assessment replacing chosen typed checks) and AUD-05 (accepted synonyms becoming prompts) also reduce learning effectiveness. See section 1.

---

## 5. Performance and maintainability

**Measured baseline:**
- `npm run build`: main chunk 1,095 kB (339 kB gzip) with Vite’s 500 kB warning; Statistics 419 kB (lazy); ExcelJS 937 kB (lazy); precache 46 entries / 2.8 MB.
- Unit suite: 16 s. Browser suite: 4.5 min with 3 workers.

AUD-03 (above) is the main measurable performance issue.

### AUD-10 — Whole-library undo guard about three times per answer

- **Severity:** Low. **Confidence:** Probable. The computation was measured; browser and phone totals were not.
- **Where:** `readUndoGuard` reads every word, pack and sentence and stable-stringifies and hashes them (`src/practice/undo.ts:24-31`). It runs:
  1. when the answer checkpoint is saved;
  2. in `UndoButton`’s live query, which re-runs whenever the checkpoint or those tables change (`src/practice/UndoButton.tsx:23-26`);
  3. once per checkpoint in `createBackup` (`src/backup/snapshot.ts:76-80`), which every non-idle sync cycle calls.
- **Evidence:** `docs/audit/diagnostics/undo-guard-cost.test.ts` (Node, computation only): 6.8 ms at 1,000 words / 500 sentences (0.49 MB) and 30.6 ms at 5,000 words / 2,500 sentences (2.5 MB) per guard. Full IndexedDB reads come on top, and phone CPUs are typically several times slower.
- **Impact:** Main-thread work and IndexedDB reads on every answer that grow with library size (ARCHITECTURE targets 5,000 words). They are not visible at current sizes on desktop. `recordPackUnlocks` reads all examples and sessions per qualifying answer; it was not measured.
- **Correction:** Keep a monotonic content revision for words, packs and examples, bumped in the same transactions, including those from other tabs and sync, and compare revisions instead of hashing. This must preserve detection of conflicting changes.
- **Complexity:** Medium. **Test:** Undo invalidation tests for every content-changing path (edit, import, sync apply, folder changes, other tab).

### AUD-11 — Deployment is not gated by checks

- **Severity:** Low (process). **Confidence:** Confirmed.
- **Where:** `.github/workflows/pages.yml` runs `npm ci` and `npm run build` on every push to `main` and deploys. No type check, format check or unit test runs. AGENTS.md relies on manual verification before fast-forward promotion. A mistaken push to `main` would deploy an unverified build.
- **Correction:** Add `npm run check` and `npx vitest run` (about 16 s) before the build. Browser tests can stay manual.
- **Complexity:** Trivial.

### AUD-12 — Two answer-pool derivations for the same session

- **Severity:** Low. **Confidence:** Probable (code reading, not reproduced).
- **Where:** Initial planning passes `answerWords: introduced ? packWords : non-archived library` (`src/practice/engine.ts:723`). The adaptive replacement in `advanceSaved` always passes the whole non-archived library (`engine.ts:1254`).
- **Impact:** In Custom practice scoped to packs (`introducedOnly`), a replacement Meaning recall can accept, and show as “other meanings”, the meanings of a same-written word that has not been introduced. Only homographs are affected. The isolated difficult practice (D10) is not affected, because it does not use the adaptive replacement.
- **Correction:** Derive the answer pool once and reuse it: store it in session scope or recompute it with the same rule.
- **Complexity:** Low. **Test:** A replacement-question test with an unintroduced homograph.

---

## 6. Test coverage gaps

| ID | Gap | Consequence | Recommendation |
| --- | --- | --- | --- |
| T1 | Browser helpers always uncheck “Choose exercises adaptively” (`e2e/fixtures.ts:58`), and no unit test asserts that adaptive selection respects the chosen exercises | The default Custom/Quick practice path is untested, which is how AUD-01 survived | Add the AUD-01 tests; keep one browser test on default settings |
| T2 | Sync tests, including the opt-in hosted suite, exercise uploads within one module lifetime. A45 measurements targeted adoption only. | The full upload after every reload (AUD-02) is invisible to the suite | Add a reload-boundary transport and engine test |
| T3 | No bound on per-answer write or delta size | Linear growth (AUD-03) undetected | Add a size-regression test |
| T4 | `src/practice/refinement.test.ts:363` asserts that an accepted alternative is written into `meanings`, without checking prompts or exam validity | The test codifies AUD-05 | Change the expectation after the owner decision |
| T5 | Guided uniqueness tests check duplicates but not that scheduled questions can earn preparation | AUD-06 undetected | Add a credit-capability planner test |
| T6 | The UI inventory captures custom deferred exams, not the v0.14.4 sectioned official exam (entrance, transitions, markers) | Visual regressions in the official exam would rely on `exam-integrity.spec.ts` geometry checks only | Add official-exam screens to the inventory |
| T7 | CI runs no tests (AUD-11) | A regression can deploy | Gate deployment |
| T8 | Opt-in suites skipped in normal runs: 2 browser tests (benchmarks/cloud-only), 15 unit tests (hosted Supabase, large capacity). The PWA upgrade script was not run in this audit. | These areas depend on manual runs | Keep, but record each release’s run in STABILIZATION |

No existing test was found to be weakened. The suites passed cleanly (Appendix A).

---

## 7. Optional product improvements

These are not defects. They are listed for the owner’s consideration and respect the existing product direction (no gamification or SRS suggestions).

- **O1 — Attempt-level merge for concurrent offline practice.** Sync compares the whole library. When two devices both practice offline, the learner must choose one library; the other side’s attempts stay only in a recovery copy (study time is merged). This is documented design. Because attempts and sessions are append-only by ID, a future protocol could union them automatically and reserve conflicts for edited content.
- **O2 — Wording after a deliberately incomplete submission.** Results show “Exam unfinished” and “Words tested 1” after the learner submitted with 39 unanswered questions ([tablet results](screenshots/exam/tablet-dark-results.png)). This is consistent with the rule that an incomplete exam cannot pass. “Submitted incomplete” and “Words answered” might read more accurately.
- **O3 — Startup bundle.** The main chunk is 1.1 MB (339 kB gzip). Lazy-loading more routes (Vocabulary editors, Settings categories, import and export) would cut first-load parse time on phones. This was not measured on a device.
- **O4 — Show the effect of adaptive selection.** If option (b) of AUD-01 is chosen, a one-line explanation in the setup dialog prevents the mismatch from recurring.

---

## Overall assessment

**Health:** Good. The codebase is disciplined and heavily verified:
- strict TypeScript, Zod validation at every boundary, transactional Dexie writes;
- a carefully versioned sync protocol with receipts, writer barriers and preserved conflicts;
- documented decisions with stable IDs;
- 565 unit and 284 browser tests passing, plus a pixel-level UI inventory that matched its baseline exactly.

No data-loss defect was found in local storage, backup, restore or the v0.14.4 exam engine. The remaining issues are of three kinds:
- product-policy defects in ordinary practice and guided learning, introduced when controls were retired but their hidden defaults stayed active (AUD-01, AUD-06);
- one misleading editing action (AUD-05);
- sync scalability, where an accepted risk (A45) is more exposed than documented (AUD-02, AUD-03).

**Most important issues:**
1. **AUD-02.** Every app session currently uploads the full library. When the library crosses the measured limit, synchronization fails on every device, persistently.
2. **AUD-01.** The default Custom/Quick practice ignores the learner’s exercise selection and replaces about half of typed checks with self-assessment.
3. **AUD-04.** Open sign-ups let anyone use the project’s storage and audio quota. This is a configuration fix.
4. **AUD-05 and AUD-06.** Silent learning-content and preparation-credit problems.

**Safely deferrable:** AUD-07 (unreachable advisories), AUD-08, AUD-09, AUD-10, AUD-11 (process), AUD-12 and O1–O4. AUD-03 can follow AUD-02. It mainly costs bandwidth until long sessions push the library toward the A45 limit.

**Robust areas (reviewed and exercised):**
- **v0.14.4 exam engine:** draft journaling, refusal of outdated edits across tabs and devices, review-bound submission, single atomic scoring, older-format compatibility, history and personal best. The code was reviewed, the `exam-integrity` browser journeys passed, and the exploratory captures found no layout defect.
- **Backup and restore validation, import limits and XML hardening.**
- **Undo correctness and its conflict guard:** correct, though costly (AUD-10).
- **Study-time ledger and generations.**
- **Server-side RPC guards and grants:** reviewed in the migrations.
- **Application-wide UI consistency:** inventory identical to baseline.

**Unverified in this audit:**
- the production Supabase configuration (sign-up setting, actual RLS state, current library size); not accessed by design;
- hosted Supabase tests and the live Azure function (no credentials; no paid usage generated);
- physical phones, a real IME, audible audio and the installed PWA update flow (`scripts/test-pwa-upgrade.mjs` not run);
- browser-side performance at 5,000 words / 50,000 attempts (opt-in benchmarks skipped);
- `recordPackUnlocks` cost.

**Prioritized patch sequence:**
1. **Configuration, no code:** close sign-ups in Supabase Auth and document it in SETUP (AUD-04).
2. **Sync delta after reload (AUD-02),** with reload-boundary tests and SETUP/A45 text. Do this before the production library approaches about 6 MB.
3. **Owner decision, then one patch for exercise authority and directional Mental recall (AUD-01 and AUD-06),** with default-path browser coverage (T1, T5).
4. **Owner decision, then accepted-answer storage and dialog wording (AUD-05; T4).**
5. **Session and checkpoint growth (AUD-03),** including format-compatibility review (T3).
6. **Maintenance batch:** CI gate (AUD-11, T7), workbook text (AUD-08), accessible name (AUD-09), undo-guard revision counter (AUD-10), single answer pool (AUD-12), dependency tracking (AUD-07) and official-exam inventory screens (T6).

---

## Appendix A: checks run

All checks ran on the audit branch at `4d78c8f`, in this container, with the checked-in lockfile.

| Check | Result |
| --- | --- |
| `npm ci` | Exit 0 |
| `npx vitest run` | 48 files passed, 4 skipped; 565 tests passed, 15 skipped; exit 0 (16 s) |
| `npm run check` (tsc test config + Prettier) | Pass |
| `npm run build` (synthetic cloud variables `https://kotoba-test.supabase.co` / synthetic key) | Exit 0; chunk sizes above |
| `npm run build` (local-only) | Exit 0; used for the UI inventory and exploratory captures |
| `KOTOBA_TEST_CHROMIUM=/opt/pw-browsers/chromium npx playwright test --workers=3 --trace off` | 286 tests: 284 passed, 2 skipped, 0 failed (4.5 min). Playwright 1.65.1, Chromium 1243 headless |
| `node scripts/inspect-browser.mjs` (local-only build) | 456 screens, 0 console errors, 15 missing (the same as baseline); `summary.json` identical to `docs/visual-baseline/summary.json` on every screen |
| `npm audit --omit=dev` / `npm audit` | 7 (2 high, 5 moderate) / 10 (2 high, 8 moderate); see AUD-07 |
| Audit diagnostics (`vitest -c docs/audit/diagnostics/vitest.config.ts`) | 6 files, 8 tests passed (they assert the observed behavior) |
| Audit exploratory browser spec (`playwright -c docs/audit/diagnostics/playwright.audit.config.ts`) | 6 passed (sectioned exam, phone, tablet and desktop × dark and light) |

Browser emulation only: no physical device, real IME or audible verification.

## Appendix B: diagnostics and how to rerun them

All diagnostics use synthetic data, are not part of the product test suites, and assert today’s observed behavior. A fix will make them fail, which is intended.

| File | Demonstrates |
| --- | --- |
| `docs/audit/diagnostics/adaptive-exercise-selection.test.ts` | AUD-01 (unit) |
| `docs/audit/diagnostics/capture-findings.mjs` | AUD-01 and AUD-05 in a real browser; writes the screenshots in `docs/audit/screenshots/` and prints the planned exercises |
| `docs/audit/diagnostics/sync-full-upload-after-reload.test.ts` | AUD-02 |
| `docs/audit/diagnostics/long-session-growth.test.ts` | AUD-03 |
| `docs/audit/diagnostics/manual-alternative-meaning.test.ts` | AUD-05 |
| `docs/audit/diagnostics/guided-directional-mental.test.ts` | AUD-06 |
| `docs/audit/diagnostics/undo-guard-cost.test.ts` | AUD-10 timing |
| `docs/audit/diagnostics/e2e/exam-explore.spec.ts` | Exploratory sectioned-exam captures (`docs/audit/screenshots/exam/`, a representative subset kept) |

```sh
npm ci
npx vitest run --config docs/audit/diagnostics/vitest.config.ts --silent=false
npm run build            # without VITE_SUPABASE_* for a local-only build
node scripts/serve.mjs & # serves dist/ on 127.0.0.1:4173
KOTOBA_TEST_CHROMIUM=/opt/pw-browsers/chromium node docs/audit/diagnostics/capture-findings.mjs
KOTOBA_TEST_CHROMIUM=/opt/pw-browsers/chromium npx playwright test -c docs/audit/diagnostics/playwright.audit.config.ts --trace off
```
