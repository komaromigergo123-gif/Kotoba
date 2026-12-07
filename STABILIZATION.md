# Kotoba stabilization

The persistent register for the v0.14.0 stabilization project. Every requirement, finding, decision, verification result and remaining phase has a stable ID here. Never delete an entry: change its status and record the reason, evidence or successor. Git history keeps earlier wording.

## Resume here

**Current state:** Phase 1 (baseline, audit, documentation, regression repairs and handoff) is complete and awaits owner review. Phases 2–5 are not authorized. Production stays at v0.13.5 `3c660759b33297572973d0a3288949c26e4445b3` (Pages run 47814051834). Application code on the stabilization branch is identical to production; only tests, tooling and documentation changed. Nothing from this project is deployed or merged to `main`.

**Canonical branch:** `stabilization/v0.14.0`. With owner authorization (2026-12-07) it was fast-forwarded to include the Phase 1 work done on `claude/phase-1-stabilization-approval-31ag4t`, which is now historical. Start all further stabilization work from the remote head of `stabilization/v0.14.0`. If an agent must work on a separate branch, create it from that head and return its commits by fast-forward only, with owner approval. Never force-push, never merge to `main`.

**Phase 1 results:** browser suite repaired (A02) and rerun (V12–V13; remaining failures A20 and intermittent A24), test tooling gaps closed (A04–A06), UI inventory captured with a committed [visual baseline](docs/visual-baseline/README.md) (U05–U08), closing evidence recorded (V06–V14). Every review not finished in Phase 1 is an individually tracked, mandatory item in [deferred reviews](#deferred-reviews) (L01–L13) assigned to a phase.

**Next action:** stop. Phase 2 needs owner authorization. Before or with it the owner should decide A18 (approval), A19, A22, A20 and A24 (verify first), and review the U-items.

### Continuation procedure for a fresh session

1. `git status --short --branch`; never overwrite local work. `git fetch origin`, then check out `stabilization/v0.14.0` at `origin/stabilization/v0.14.0` (use a separate worktree if local changes exist) and confirm `HEAD` equals `git ls-remote origin refs/heads/stabilization/v0.14.0`. Read `git log --oneline 3c66075..HEAD`. A remote branch that is ahead of it is unreviewed work: inspect it and ask the owner before fast-forwarding.
2. Read [AGENTS.md](AGENTS.md), this file, [PRODUCT_SPEC.md](PRODUCT_SPEC.md), [ARCHITECTURE.md](ARCHITECTURE.md) and [TESTING.md](TESTING.md); [SETUP.md](SETUP.md) for deployment or migrations. Do not rely on conversation history.
3. Confirm the owner's current authorization (phase and items). Work only on open items of the authorized phase, starting with that phase's [deferred reviews](#deferred-reviews). Run `npm ci`, then the checks named in the item.
4. After each completed stage update the item status and evidence here, update **Resume here**, commit (`v0.13.5 — …` until a release bumps the version) and push. At a phase boundary complete the [phase closure checklist](#phase-closure-checklist).

## Original scope (preserved for all phases)

The owner commissioned a comprehensive audit and remediation of the whole application before v0.14.0. It covers every tracked subsystem (behavior, dead code, duplication, complexity, dependencies, performance, data integrity, persistence, synchronization and security) and application-wide UI consistency across every route, subpage, dialog, exercise, feedback, result, management, settings and navigation flow, on phones and desktops in both themes. Reported examples are never exhaustive. Owner-approved additions (2026-12-07): fresh-session resumability, this persistent register, no silently lost requirement or finding, documentation updates and continuation instructions at every phase end, permanent regression and release requirements for ordinary updates ([TESTING.md](TESTING.md)), and concise non-duplicated documentation.

## Phase 1 acceptance register

| ID | Deliverable and completion evidence | Status |
| --- | --- | --- |
| S01 | Isolated branch from deployed stable SHA, working tree reviewed, staged commits pushed, main and production preserved. | Done: both branches descend from `3c66075`; `main` unchanged. |
| S02 | Account for every tracked subsystem. Review behavior, dead code, duplication, complexity, dependencies, performance, data integrity, persistence, synchronization and security. Classify confirmed defects, risks and opportunities with evidence. | Phase 1 baseline done: every subsystem has a [coverage](#subsystem-coverage) row and evidence-backed A-items. Unfinished line-level reviews are mandatory deferred items L01–L03 (Phase 2), L04 (Phase 3) and L08–L11 (Phase 4). |
| S03 | Inventory all routes, subpages, dialogs, exercises, feedback, results, management, settings and navigation flows. Inspect equivalent controls, copy, typography, spacing, containers, icons, tooltips, audio, focus, touch, forms, progress and state handling across phones, desktops and both themes. Index representative screenshots against the deployed appearance. | Phase 1 baseline done: the [UI inventory](#ui-inventory) lists every route, dialog and exercise; the capture covers all routes, Settings categories, Pack Overview and guided introduction (V10, V14) with a committed [visual baseline](docs/visual-baseline/README.md). Per-dialog, per-exercise and consistency-search reviews are mandatory deferred items L05–L07 (Phase 3); baseline refreshes are L13. |
| S04 | Separate current use, mandatory instructions, product decisions, architecture, testing, history, setup and stabilization. Preserve compatibility and unresolved contradictions. Verify links. | Done after repair A01: [requirement traceability](#requirement-traceability). |
| S05 | Permanent scope control, one-handed mobile practice, application-wide consistency, maintainability, regression and release discipline. Fresh sessions read authoritative instructions first. | Done: AGENTS.md, TESTING.md. |
| S06 | Keep F01–F04 approved for subsequent implementation, and decisions D01–D04 protected. | Recorded; F01, F02, F04 located in code (see table). |
| S07 | Establish initial and final test/build outcomes, investigate every failure and repair stale tests. Map exercise, guided, preparation, difficulty, matching, assessment, editing, controls, IME, transfer, PWA, sync and layout coverage. No production fixes in Phase 1. | Done: baseline V01–V05, closing V06–V14; every baseline failure classified in [browser test repairs](#browser-test-repairs-a02); genuine defects pinned or left failing (A18, A20, A23, A24). No runtime code changed. |
| S08 | Distinguish executed, passed, failed and skipped checks, mocks, browser emulation, physical devices and live services. Use isolated synthetic data. Owner acceptance focuses on experience and physical devices. | Done for Phase 1: every V-item states what ran, mocks and environment; no physical devices or live services were used. Device acceptance is mandatory deferred item L12 (Phase 5). |
| S09 | Prioritized remediation with evidence, affected files, impact, proposed correction, compatibility and acceptance for each significant finding. | Done: every A- and U-item carries severity, evidence, correction, phase and status; owner decisions are flagged in the Phase column. |
| S10 | Review the complete diff, reconcile this inventory, rehearse a fresh-session handoff and report hashes, remote status, limitations and next phases. Stop after Phase 1. | Done at the closing commit; remote status is recorded in the commit report. |

## Owner decisions

| ID | Status | Acceptance or constraint |
| --- | --- | --- |
| F01 | Done, Phase 2 | Official exam with all targets explicitly answered or skipped can pass at exact 90%. Score skips as incorrect, distinguish them from wrong answers and missing responses. Early finish remains ineligible. Preserve historical records. **Implemented:** `examResult` (`src/progression/policy.ts`) returns separate `incorrect`, `skipped` and `unanswered` counts; skips count in the denominator as incorrect, missing or revealed targets stay unanswered and block `complete`; `examPassed` is the single pass rule. Compatibility: attempts and sessions are unchanged; results are derived, so an earlier fully submitted exam with skips is re-evaluated under the approved rule (it may now show as passed and mark the pack learned when its content is still current). Revealed answers keep their earlier unanswered treatment (A25). Tests: `policy.test.ts` “official exam scoring”, `examRelease.test.ts`, browser `keyboard.spec.ts` and `progression.spec.ts` assert “Exam completed” for fully skipped custom exams. |
| F02 | Done, Phase 2 | Classify playback by tested skill for every exercise. Hearing visible Japanese during Meaning recall can retain independent credit. Protect readings, production answers and deferred exam content. **Implemented:** `audioIsAssistance` (`src/pronunciation/policy.ts`) returns false for exercises that test only a meaning (Matching pairs, Japanese → English choice, Meaning recall, legacy Meaning in context, legacy meaning-only Mental recall), whose eligible pre-answer audio speaks the visible prompt; option audio for English → Japanese choice stays assistance. Eligibility is unchanged: reading, production, completion, Word building and current Mental recall prompts allow no pre-answer audio, deferred exams and protected checks allow none. `submitAnswer` applies the same classification to saved `audioAssistedKeys`, so a session interrupted before F02 is scored by the current rule; historical attempts keep their stored flags. Tests: classification table and engine tests in `pronunciation.test.ts`, undo guard in `quality.test.ts`, browser `pronunciation.spec.ts` (meaning recall and matching playback now record no assistance; option audio still does). |
| F03 | Done, Phase 2 | Relevant authored sentence-completion content participates in official exam current-content validity. Preserve history, earned access and unrelated progress through any transition. **Implemented:** `packContents(words, examples)` appends a `sentence-completion-v1` entry with every Sentence completion-eligible sentence targeting a pack word (id, target, Japanese, translation, target surface, segments with blanks and accepted answers), order-independent; `currentExamContents` is the single comparison used by exam history, earned access (`packExamUnlocked`), exam results and exam start. Untestable fields (tiles, distractors, explanations), basic examples and sentences for other words do not participate. **Compatibility:** stored fingerprints are never rewritten and no schema or backup format changes. A word-only fingerprint saved before F03 stays current while its words are unchanged (its sentence content was never recorded), so existing learned status and earned access survive the upgrade; new exams record sentences. A v0.13.5 client reading an exam saved by this version reports “Pack vocabulary has changed” for it (display only; preparation-based access is unaffected) until it is updated. Tests: `policy.test.ts` “official exam content validity (F03)”, `examRelease.test.ts` v0.12.4 snapshot round trip with a legacy fingerprint. |
| F04 | Done, Phase 2 | Every score surface respects exact grade thresholds. A below-threshold result such as 188/209 must never display a passing percentage. **Implemented:** one threshold table and `examGrade`, `EXAM_PASS_PERCENT`, `examPassed` and `formatScore` (one decimal, rounded down with a representation tolerance) in `src/progression/policy.ts`; every exam score surface uses them (`ExamResults.tsx`, `PackProgress.tsx` exam history, `LearningOverview.tsx` latest exam, `guided/progression.ts` pack detail “Exam · …”). Whole-percent accuracy (`percent` in `analytics/metrics.ts`, used by Statistics, Vocabulary, session and exam performance) now rounds down too, so 84.95% never shows the 85% Strong threshold; preparation already used `Math.floor`. Thresholds are unchanged. Tests: 188/209 → 89.9 and grade B, exact boundaries, exhaustive check that the shown score never exceeds the exact score or changes its grade for every ratio up to 400 targets. |
| D01 | Rejected | Corrective retries must never award preparation progress. |
| D02 | Retain | First initial observation eligibility per word, exercise and session. |
| D03 | Rejected | Reducing Mental recall from 20 because it is self-assessed. |
| D04 | Retain | All other current preparation weights and their applicability. |

## Findings

Severity: **H** user-visible defect or data risk, **M** inconsistency, maintainability or verification gap, **L** opportunity. A finding needs owner approval before its phase implements it unless it is a Phase 1 test or documentation repair.

| ID | Sev | Finding and evidence | Proposed correction and acceptance | Phase | Status |
| --- | --- | --- | --- | --- | --- |
| A01 | H | Documentation consolidation `fe1a600` dropped ~60 owner requirements from the previous AGENTS.md and PROJECT_CONTEXT.md (e.g. no disclosures/accordions, shortcut defaults, audio voice rules, desktop 1000px composition, study-time rules, technology bans, 5,000/50,000 scale, open backlog). | Restore concisely in their single home; trace each source section. | 1 | Done (this phase) |
| A02 | H | Browser suite is stale: specs target removed UI (`Quick practice` button, details/summary disclosures, retired Meaning in context, settings sections without `?section=`). See [evidence](#verification-evidence). | Repair selectors and journeys to the deployed v0.13.5 UI without weakening assertions; record every case. | 1 | Done: [browser test repairs](#browser-test-repairs-a02); V09 |
| A03 | M | `scripts/inspect-browser.mjs` targeted removed UI and did not mock audio. | Replaced by the representative inventory capture (mocked, muted, synthetic). | 1 | Done |
| A04 | M | TESTING.md claims `KOTOBA_TEST_CHROMIUM` works for the suite; `playwright.config.ts` always uses `channel: 'chrome'`. | Honor the variable in the config. | 1 | Done: `playwright.config.ts` |
| A05 | M | `tsconfig.json` type-checks `src` only; `e2e/` and `scripts/` are never type-checked, which let stale specs accumulate. | Add a test-code type check (e.g. `tsc -p` for e2e) to the maintained checks. | 1 | Done: `tsconfig.test.json`, `npm run check` |
| A06 | L | Prettier reports 2 unformatted files (`src/sync/sync.test.ts`, `e2e/settings-layout.spec.ts`); no format check in the workflow. | Format; add `prettier --check` to release checks. | 1 | Done: formatted; `npm run check` |
| A07 | M | Production-unreachable modules: `components/KnowledgeOverview.tsx`, `components/PracticePoolSummary.tsx`, `components/PracticeMetrics.tsx`, `analytics/dashboard.ts`, `analytics/assessments.ts` (test-only), plus test-only exports `learningAction`, `canIntroduceNext`, `nextGroupUnlockPercent`, `practiceDifficult`, `learningProgress`, `adaptiveExercise`, `confusions`, `skillDifficulty`, `selfAssessmentEvidence`. Method: TypeScript reference sweep (see evidence). | Prove no current caller or compatibility duty per item, then remove with tests; keep needed policy behind live callers. | 4 | Open |
| A08 | M | ~55 CSS selectors have no static or dynamic reference (e.g. `.home-feature`, `.art-*`, `.starter-banner`, `.global-quick-add`, `.exercise-card`, `.methodology`, `.topbar`). | Remove after rendered-route confirmation. | 3/4 | Open |
| A09 | M | `src/styles.css` (4,933 lines) accumulates overrides: 98 distinct font sizes mixing px/rem, text down to 8–9px on phones (`.eyebrow`, `.metrics-grid small`, `.topbar`, `.results-metrics small`), 20 border radii, 78 literal hex colors against 20 custom properties, ~19 ad-hoc breakpoints (560–1600px), 85 selectors redefined more than twice (up to 8×), 9 `!important`. | Type, radius, color and spacing tokens with a minimum readable size; shared breakpoints; fix at source. Acceptance: inventory metrics shrink with no unintended visual change. | 3 | Open |
| A10 | M | Confirmations are inconsistent: 16 native `window.confirm` calls (Vocabulary, Packs, PackLaunch, GuidedLearning, ActiveSession Finish, Sync, Audio, App update, examples) beside themed confirmation dialogs in Settings (restore, delete all). | One shared themed confirmation dialog with consistent wording, focus and mobile layout. | 3 | Open |
| A11 | L | Main chunk 920 kB (293 kB gzip), Analytics 419 kB; `chunkSizeWarningLimit: 1500` hides the Vite warning. | Measure startup; split only with evidence. | 4 | Open |
| A12 | M | `src/app/context.tsx` live-queries whole `words`, `sessions` and `attempts` tables and recomputes `metricsByWord` over all attempts after each write; `src/performance.test.ts` benchmarks the unused `learningDashboard` instead of this path. | Benchmark the real path at 5,000/50,000; optimize if it exceeds budget. | 4 | Open |
| A13 | L | `npm audit`: 6 moderate, 0 high/critical; production chain is `exceljs → archiver → glob/rimraf` (build/zip utilities, not reached by browser input). | Monitor; no forced breaking downgrade. | 4 | Open (risk accepted for now) |
| A15 | M | Each sync cycle serializes and canonicalizes the full library (`createBackup` + `content` in `src/sync/engine.ts`), including inside the apply transaction; SETUP records a 46 MB snapshot at 5,000 words / 50,000 attempts. | Measure cycle time and memory at that scale in a browser; consider incremental fingerprints only with conflict-safety proofs. | 4 | Open (risk) |
| A16 | M | Every migration or conflict stores full-library recovery copies in `deviceState` (`rememberRecovery`) with no count or size bound until logout or site clearing. | Bound or let the learner prune copies after export without losing the latest pair. Needs owner decision. | 4 | Open (risk) |
| A18 | H | Ordinary practice overshoots the requested question count: with Question count 12 and mixed exercises, `generateQuestions` plans 12–16 targets and up to 15 scored targets because five-pair matching rounds exceed the remaining count; `planned` (`src/practice/engine.ts`) and the progress total (`ActiveSession.tsx`, support excluded only for preparation) include filler. Violates "a matching target is one planned question" and "keep filler separate from scored progress". | Bound scored matching targets by the remaining count and exclude support from `planned` in all modes; pinned by `it.fails('A18 …')` in `src/practice/engine.test.ts`. | 2 (approved) | Done: generation already capped scored targets at the request (seed sweep), but `planned`, ordinary progress and the addition budget counted support. Shared `scoredTargets`/`plannedCount` (`domain/models.ts`) now feed every `planned` write (engine, editing, guided service), `ActiveSession` progress in all modes (derived from saved questions, so older saved sessions display correctly) and the corrective/follow-up budget. Five-pair boards are unchanged. Tests: `it.fails` converted to a passing test, a mode sweep (fresh, history partners, pack practice; counts 5–13), corrected matching assertions in `engine.test.ts`/`quality.test.ts`, restored journey assertion (progress “1 / 12”, 12 scored targets) in `journeys.spec.ts`. |
| A19 | M | Japanese-only sentence completion is unreachable: the setup redesign removed the context selector, yet `contextualVariant: 'japanese-only'`, eligibility rules and the author-approval flag remain. PRODUCT_SPEC still describes the workflow. | Owner decision: restore a selector or retire the variant while keeping historical attempts readable. | 2 (owner decision) | Open |
| A20 | M | Pack export of a Japanese-named pack downloads as `download` (no `.kotoba.json`) in Chrome for Testing 158: blob downloads with a non-ASCII `download` attribute lose their name, while ASCII names survive (scratch probe). `packFormat.ts` keeps Unicode letters in the file name. Browser suite `packs-v090` fails on this. | Verify in installed desktop Chrome and Android Chrome; if reproduced, add an ASCII-safe fallback name while keeping the extension. | 2 (verify first) | Open |
| A21 | M | Browser specs duplicate helpers (an IndexedDB `rows` reader in 7 specs, several setup helpers), which let stale selectors survive in some files after others were updated. | Shared helpers in `e2e/fixtures.ts` (started in Phase 1); migrate remaining specs when touched. | 1/4 | In progress |
| A22 | M | PRODUCT_SPEC requires reporting assisted and corrective work separately from independent accuracy, but since the v0.12.0 Statistics redesign only checked accuracy and Mental recall ratings are shown; the former "Other evidence" dialog is gone (`src/pages/Analytics.tsx`). | Owner decision: restore a concise assisted/corrective summary or amend the requirement. | 2 (owner decision) | Open |
| A23 | M | Statistics → Difficult words rows overflow horizontally on phones when a meaning has a long unbroken word: the meaning column keeps `overflow-wrap: normal` while its `small` child breaks (`.difficult-statistics .review-row`, `src/pages/Analytics.tsx`); the page scrolls ~2,100 px sideways at 360–430 px. | Wrap the meaning column like other review rows. Pinned by `test.fail('A23 …')` in `e2e/release.spec.ts`; the Android release tests exclude only these rows. | 3 | Open |
| A24 | M | Intermittent Word building check failure after Undo (desktop): after revealing with Alt+R and pressing Undo, a toast reports "Undo unavailable because the session or vocabulary changed" although the reveal is undone, and the next completed answer submitted with Enter shows no feedback. Seen once in the V12 full run and once in 6 repeats of `e2e/progression.spec.ts` "desktop Word building uses shortcuts…" (line 800, `.feedback-correct`). Suspected double-handled undo or stale revision silently rejecting the submit (`undo`/`submitAnswer` in `src/practice/engine.ts`, `ActiveSession.tsx`). | Reproduce deterministically, fix at the source, keep the spec unchanged as its regression. Not masked in the test. | 2 (approved) | Done. **Root cause (reproduced):** a pointer Undo left focus on the Undo button, which stays mounted until its availability query (`canUndo` hashes the whole library via `readUndoGuard`) re-renders, after the session query has already restored the question. Instrumented runs showed the button mounted and focused on the frame the question returned (≈15 ms at 4,000 words, longer under load or on slower devices). The shared dispatcher deliberately leaves Enter to a focused non-primary button (`shortcuts.ts`), so Enter clicked Undo again: the second `undoAnswer` found no checkpoint (the toast) and the submit was never dispatched (no feedback). Transactions and revisions were correct: the restored session carries the incremented revision the UI then submits with. A second race in the same path: shortcut handlers were refreshed in a passive effect, so a key pressed right after the restored question rendered could reach the previous handlers (a tile key was dropped in a throttled run). **Fix:** `UndoButton` releases focus on activation and never undoes the same checkpoint twice (failed attempts release it); `useShortcuts` refreshes handlers in a layout effect. Native text undo (Ctrl+Z after edits), Alt+Z, session undo, rollback and saved alternatives are unchanged. Other session buttons (Skip, Reveal answer) are disabled while a submission is busy, which drops their focus; verified by a new Skip regression. **Tests:** new `progression.spec.ts` “A24: keyboard submission works immediately after a pointer Undo in a large library” fails 4/4 without the fix (CPU throttling 4×, 4,000 synthetic words) and passes 4/4 with it; “A24: Enter after a pointer Skip …”; the original spec passed 12/12 repeats with 6 workers and is unchanged. |
| A14 | M | Complexity hotspots: `practice/engine.ts` 1,489 lines, `practice/ActiveSession.tsx` 946, `transfer/files.ts` 758. | Simplify only behind regression coverage. | 4 | Open |

### UI consistency findings

Application-wide; each U-item lists known instances, and Phase 3 must search for others.

| ID | Sev | Finding and evidence | Proposed correction | Phase | Status |
| --- | --- | --- | --- | --- | --- |
| U01 | M | Familiarity vocabulary differs by surface: Vocabulary details shows raw values as lowercase buttons (`familiar`, `partial`, `unfamiliar`, "Familiarity: familiar") without a pressed state (`src/pages/Vocabulary.tsx`), while introductions use New to me / Partially knew / Already knew. | One shared familiarity control and labels with pressed state. | 3 | Open |
| U02 | M | Mental recall ratings read "Partially knew" in exercises (`RecallCard.tsx`) but "Partly knew it" in Statistics (`Analytics.tsx`). | Single label source. | 3 | Open |
| U03 | L | Speaker buttons inside headings make the heading's accessible name include "Pronounce word" (e.g. Vocabulary details "空 Pronounce word"). | Place the control beside, not inside, the heading element; keep visual adjacency. | 3 | Open |
| U04 | M | Confirmation styles differ (see A10): native browser dialogs for destructive and session actions vs themed dialogs in Settings. | Shared themed confirmation. | 3 | Open |
| U05 | M | Phone touch targets under 44 px (V10): Vocabulary row actions 41×42 (difficult, edit, archive, delete), row selection checkboxes 19×19, single-kanji word buttons 27 px wide, search field 42 px tall; breadcrumb links 22–25 px tall (Packs, Folders, Unfiled packs); "Install a local Japanese voice" link 26 px; native 16×16 checkboxes in Settings (Appearance, Learning, Audio, Data) whose labels may enlarge the hit area. | Shared minimum touch size for icon buttons, checkboxes and inline links on touch layouts; confirm label hit areas. | 3 | Open |
| U06 | L | Desktop text under 12 px (V10): sidebar brand subtitle 9 px on every route, Vocabulary table headers 11.5 px, shortcut badges (`kbd.shortcut-key`) in guided activities. | Apply the minimum readable size token (A09); badges may stay compact if legible. | 3 | Open |
| U07 | M | Settings section buttons at 390 px break words mid-word ("Appearanc e") and wrap "Data & backups" over two lines. | Never break words in navigation labels; adjust the grid or labels at the source. | 3 | Open |
| U08 | L | Final-introduction "Start practice" button at 1440 px wraps its label beside two shortcut badges and is taller than the sibling rating buttons. | Equal-height rating row with unbroken primary label. | 3 | Open |

## Carried backlog and owner confirmations

| ID | Item | Status |
| --- | --- | --- |
| B01 | Some Word building boards remain genuinely ambiguous when authored tiles already form another accepted word or a saved board contains its tiles. Keep those accepted answers and the learner-facing explanation. | Open (from PROJECT_CONTEXT) |
| B02 | Physical Samsung Keyboard verification of v0.13.4 kana composition. | Pending owner device check |
| B03 | Owner confirmed update detection, phone exercise spacing, mobile button alignment and the retirement of written-form typing. Reopen only on evidence of regression. | Confirmed |
| B04 | Integrated AI pack generation is deferred and unapproved; design notes at `3c66075:PROJECT_CONTEXT.md`. | Deferred |
| B05 | Owner works through Codex; default to Medium thinking and Standard speed for ordinary development. | Preference |

## Requirement traceability

Sources: `3c66075:AGENTS.md` and `3c66075:PROJECT_CONTEXT.md`. Version-specific migration notes (Dexie 7–12, formats 6–11) are superseded by the current contracts in ARCHITECTURE.md and SETUP.md and remain in Git and the changelog.

| Former section | Current home |
| --- | --- |
| Product invariants; v0.6.0–v0.13.4 product invariants; PROJECT_CONTEXT vision, UX and learning decisions | PRODUCT_SPEC.md |
| Architecture and data; scale; technology restrictions; sync acknowledgement equality | ARCHITECTURE.md |
| Interface and verification; v0.7.0/v0.8.0 efficient verification; usage-efficient development | TESTING.md (procedure) and AGENTS.md (discipline) |
| Mandatory Git workflow; persistent project context; release workflow | AGENTS.md |
| Open backlog, owner confirmations, deferred AI design | This file (B01–B05) |
| Release-by-release verification logs | `3c66075:VERIFICATION.md`, CHANGELOG.md |

## UI inventory

Routes (`src/app/App.tsx`): Home `/`; Practice `/practice` (setup activities, active session, results, exam results); Vocabulary `/vocabulary`; Packs `/packs`, `/packs/folders/:folderId`, `/packs/:packId`; pack session `/packs/:packId/session`; guided learning `/packs/:packId/learn`; Overview `/packs/:packId/overview`; Statistics `/statistics`; Settings `/settings?section=appearance|learning|audio|keyboard|data|account|app`; redirects `/sentences`, `/history`; unknown routes render Home.

Dialogs (Radix `Dialog`/`ActionDialog`): difficulty marking, tag management and bulk tags, word preparation, final exam history, group vocabulary, pack launch conflict, Quick add vocabulary, quick familiarization, practice setup, in-practice editor, all exam answers, previous exam results, vocabulary details, export, filters, move to folder, pack create/edit, pack card actions, study statistics, import pack, import vocabulary, vocabulary import format, restore backup, delete all data. Native confirmations: see A10.

Exercises: Vocabulary introduction, Matching pairs, Japanese → English, English → Japanese, Meaning recall, Word building, Kanji reading, Mental recall, Sentence completion, Scaffolded completion; historical renderers for Meaning in context and written typing.

Capture: `node scripts/inspect-browser.mjs` against a running build writes phone (390×844 touch) and desktop (1440×1000) screenshots in both themes for every main route, each Settings category, Pack Overview and the guided activity, plus `inventory.json` and a compact `summary.json` with horizontal overflow, font sizes in use, text under 12px, touch targets under 44px and unnamed buttons. Full output stays in ignored `artifacts/`; a curated subset and the complete summary form the committed [visual baseline](docs/visual-baseline/README.md). Results are summarized under U-items.

## Subsystem coverage

| Subsystem | Phase 1 review so far (remaining work: [deferred reviews](#deferred-reviews)) |
| --- | --- |
| Practice engine, exercises, word building | Transaction/revision structure of submit, advance, finish, undo checked; F02 located. Remaining: L01. |
| Guided learning, progression, exams | F01, F03, F04 located; test-only exports in A07. Remaining: L02. |
| Analytics and difficulty | Live caller map (A07, A12). Remaining: L08. |
| Persistence, backups, transfer | Restore validates then replaces all portable tables in one transaction, keeping sync binding; CSV protection reversible; import size caps 10 MB (files) and 50 MB (backup). Remaining: L09. |
| Synchronization and Supabase | Migration grants/RLS shape, owner check on state, local-change recheck inside the apply transaction, conflict preservation and format-5 acknowledgement equality checked; A15, A16. Remaining: L10. |
| Pronunciation and Edge Function | Edge handler: origin allowlist, bearer check, body cap 8 KiB, quota before synthesis, 1 MiB response cap; OK. Client cache limits confirmed. Remaining: L03. |
| Input, shortcuts | Defaults recorded in PRODUCT_SPEC. Remaining: L11. |
| UI, CSS, components | A08–A10; inventory capture and visual baseline. Remaining: L04–L07. |
| Build, dependencies, tooling | A04–A06, A11, A13. |

## Deferred reviews

Reviews required by S02, S03 and S08 that Phase 1 did not finish. Each is mandatory in its assigned phase: that phase cannot close until the item is Done, or the owner approves a recorded supersession. A review records its evidence here and raises A-, U- or B-items for what it finds; it does not authorize fixes beyond its phase.

| ID | Area | Required review | Phase | Status |
| --- | --- | --- | --- | --- |
| L01 | Practice engine, exercises, word building | Line review of question planning and generation, adaptive selection and retries (`src/practice/engine.ts`, `exercises.ts`, word building), including the A18 planning path. | 2 | Open |
| L02 | Guided learning, progression, exams | Line review of exam validity, scoring, thresholds, history and access (`src/progression/`, `src/guided/`), covering the F01, F03 and F04 paths. | 2 | Open |
| L03 | Pronunciation client | Review playback assistance classification for every exercise and the cache and fallback paths (`src/pronunciation/`) for F02. | 2 | Open |
| L04 | UI, CSS, components | Source review of `src/styles.css` and shared components behind A08–A10: tokens, breakpoints, overrides, unused selectors. | 3 | Open |
| L05 | Dialogs | Visual and behavioral review of every dialog listed in the [UI inventory](#ui-inventory) on phone and desktop in both themes: layout, focus, touch size, copy, confirmation style. Extend the capture script to reach them. | 3 | Open |
| L06 | Exercises, feedback, results | Visual review of every exercise renderer, feedback state, session results and exam results on phone and desktop in both themes, including one-handed control placement. | 3 | Open |
| L07 | Application-wide consistency search | Search every route, dialog and exercise for further instances of U01–U08 and new inconsistencies; reported examples are not exhaustive. | 3 | Open |
| L08 | Analytics and difficulty | Rule review of metrics, difficulty, accuracy and study-time aggregation (`src/analytics/`, `src/study/`), including the A12 live path. | 4 | Open |
| L09 | Persistence, backups, transfer, security of untrusted input | Line review of import resolution and validation for CSV, XLSX, pack and backup files (`src/transfer/`, `src/backup/`, `src/vocabulary/`), including A20 and rendering of imported text. | 4 | Open |
| L10 | Synchronization | Transport and service review (`src/sync/transport.ts`, `service.ts`, `client.ts`): retries, authentication expiry, payload validation; with A15 and A16. | 4 | Open |
| L11 | Input and shortcuts | Review shortcut capture, conflicts and dispatch and kana input against PRODUCT_SPEC defaults, including native IME composition paths. | 4 | Open |
| L12 | Device acceptance | Owner-performed checks on physical phones and desktops with real keyboards and IMEs, including B02; record each as a V-item. | 5 | Open |
| L13 | Visual baseline refresh | After each phase that changes UI, recapture the [visual baseline](docs/visual-baseline/README.md), compare `summary.json` and screenshots, and record intended differences. | 3, 4, 5 | Open |

## Verification evidence

| ID | Revision and command | Result | Environment |
| --- | --- | --- | --- |
| V01 | `fe1a600` `npm ci` | OK | Linux container, Node 22.23.5, npm 10.9.9 |
| V02 | `fe1a600` `npm test` | 34 files: 33 passed, 1 skipped; 369 tests: 367 passed, 2 skipped (opt-in `KOTOBA_BENCHMARK` performance cases); 12 s | Vitest 4.1.12, fake-indexeddb |
| V03 | `fe1a600` `npm run build` | OK, no warnings shown (limit raised, A11); 31 precache entries | Vite 7.3.8, local-only configuration |
| V04 | `fe1a600` `npx playwright test --trace off --workers=3` | 171 tests: 126 passed, 45 failed; 14.0 min. Failures classified in [browser test repairs](#browser-test-repairs-a02) | Chrome for Testing 158 headless, mocked audio, local-only build, browser emulation only |
| V05 | `fe1a600` audits | `npm audit` 6 moderate; Prettier 2 files; unused-export and CSS-reference sweeps | Scripts in session scratch; reproducible with the TypeScript checker over `src` and `e2e` |
| V06 | closing revision `npm run check` | OK: strict type check of `e2e/` and Prettier over `src`, `e2e`, `scripts` and the Playwright config | Same container |
| V07 | closing revision `npm test` | 34 files: 33 passed, 1 skipped; 370 tests: 367 passed, 1 expected failure (A18), 2 skipped (opt-in benchmarks) | Vitest 4.1.12, fake-indexeddb |
| V08 | closing revision `npm run build` | OK; 31 precache entries | Local-only configuration |
| V09 | closing revision `npx playwright test --trace off --workers=3`, local-only build | 172 tests: 168 passed, 2 skipped (sync journeys need the synthetic sync build, V11), 2 failed: A20 (genuine, open) and a shortcut-capture reload race fixed in `41e7bc2` (then 4/4 repeated runs passed); 3.1 min | Chrome for Testing 158 headless, mocked audio, local-only build |
| V10 | closing revision `node scripts/inspect-browser.mjs` | 66 entries, 0 console errors, no horizontal overflow on captured routes; touch-target and type findings in U05–U06 | Phone 390×844 touch and desktop 1440×1000, dark and light, synthetic starter collection |
| V11 | closing revision full suite with the synthetic sync build (TESTING.md values) | 172 tests: 170 passed, including both mobile-sync journeys after repairing their stale Settings sections and labels; 2 failed: A20 and an exam-input race in `learning.spec.ts` (fixed; 4/4 repeated runs passed). The local-only build was restored afterwards and the sync journeys skip there as designed | Mocked Supabase and Azure routes, synthetic public configuration, browser emulation only |
| V12 | `4d0a081` tests, `npx playwright test --trace off --workers=3`, local-only build | 172 tests: 168 passed, 2 skipped (sync journeys need the sync build), 2 failed: A20 and A24 (intermittent); 3.0 min. Every earlier race repair held | Chrome for Testing 158.0.8127.88 headless, Playwright 1.65.1, mocked audio |
| V13 | `4d0a081` tests, full suite with the synthetic sync build (TESTING.md values) | 172 tests: 171 passed including both sync journeys, 1 failed: A20; 2.9 min. Local-only build restored afterwards | Mocked Supabase and Azure routes, browser emulation only |
| V14 | closing revision `node scripts/inspect-browser.mjs` | 64 screenshots, 66 entries, 0 console errors, no horizontal overflow; committed as the [visual baseline](docs/visual-baseline/README.md). A starter-collection wait race in the script was fixed first | Same environment as V12 |

No physical devices, real keyboards/IMEs, hosted Supabase or Azure services were used in Phase 1.

## Browser test repairs (A02)

Each baseline failure (V04) was reproduced and classified. Selector repairs preserve the original assertion; changed assertions follow deployed, specified behavior and cite it.

| ID | Specs | Cause | Repair |
| --- | --- | --- | --- |
| R01 | edge-journeys, experience, learning, journeys, quality, settings-layout, mobile-sync | Removed setup UI: Quick practice button, details/summary disclosures, pack Quick add button, settings without `?section=`. | Shared `addStarter`, `customPractice`, `examSetup` helpers; current entry points (activity cards, pack More actions → Add word, `/settings?section=…`). |
| R02 | learning, experience, refinement | Retired exercises and controls: Meaning in context, Advanced contextual exercises, Japanese recall (now Sentence completion), Learning objective / Retrieval interaction / Mental recall direction in custom practice, directional Mental recall (PRODUCT_SPEC "Retire legacy…"). | Removed retired steps; objective set in Settings → Learning and asserted as the saved preference; retrieval and direction seeded in the saved configuration; Meaning recall asserts no reading assist because it now asks for meaning and reading. |
| R03 | journeys, large-collection, edge-journeys, release, quality, mobile-sync | Changed copy and layout since v0.12.0: first-launch prompt, results metrics, "checked answers", Exam results heading, final-introduction "Start practice" (accessible description "New to me"), statistics per-word "Marked difficult" label, the difficulty toggle's state-dependent name, backup format 12. | Assertions target the current wording with the same meaning. |
| R04 | release | Legacy en-ja-type seeds are converted on resume (PRODUCT_SPEC "Convert eligible outstanding ordinary typing on resume"). | Assert the conversion, then act on the converted question. |
| R05 | journeys, settings-layout, experience | Assertions on behavior that is itself a finding: planned count (A18), Statistics "Other evidence" (A22), Japanese-only completion (A19). | Removed from the journey with a comment; A18 pinned by `it.fails` in `engine.test.ts`; A19/A22 await owner decisions. |
| R06 | packs-v090, release | Genuine defects. | Kept failing (A20) or pinned with `test.fail` (A23). |
| R07 | mobile-sync, settings-layout, guided, refinement, experience, quality, learning | Test races exposed by parallel runs: acting before lazy routes, dialogs or questions rendered; reloading before IndexedDB writes committed. | Wait for the rendered control or poll the stored record before continuing; each repaired spec passed 3–4 repeated runs. |
| R08 | all specs | Specs were never type-checked (A05). | `npm run check` type-checks `e2e/`. |
| R09 | guided | Phase 2: “guided backup restore … preserve actual history” navigated right after clicking Archive, before the archive transaction committed; it failed 4 of 6 parallel repeats on the unchanged Phase 1 build and 2 of 4 with Phase 2 changes. | Poll the stored word until archived before navigating; 6/6 parallel repeats passed. |

## Phase order

1. Baseline, audit, documentation, test repairs, reproducible evidence and branch handoff. Runtime code, visuals, schemas and deployment are outside this phase.
2. Approved functional corrections (F01–F04) with compatibility fixtures and exact-boundary regressions; mandatory reviews L01–L03.
3. Application-wide UI consistency: shared controls, tokens and CSS consolidation (A08–A10, U-items), preserving intentional differences; mandatory reviews L04–L07 and L13.
4. Proven dead-code removal, architectural simplification and measured performance work with regression coverage (A07, A11–A14); mandatory reviews L08–L11 and L13.
5. Full verification, device acceptance (L12) and release readiness, with a final L13 baseline. v0.14.0 may be released only after the project is complete and the owner authorizes it.

Each phase requires separate owner authorization. Use synthetic fixtures exclusively. Never deploy from a stabilization branch or merge intermediate work to `main`.

## Phase closure checklist

1. Every S-, F-, D-, A-, U-, B- and L-item has a current status, evidence or reason; nothing was removed. Every L-item assigned to the closing phase is Done or superseded with owner approval.
2. Full unit suite, production build and the applicable browser suite were run at the closing revision and recorded as V-items with skipped cases explained.
3. Complete diff reviewed; documentation matches behavior; `git diff --check` passes.
4. **Resume here** names the branch, closing commit, next authorized action and any owner decisions required.
5. Commit and push; verify the remote SHA. Report hashes, branch status, limitations and the next phase awaiting authorization.
