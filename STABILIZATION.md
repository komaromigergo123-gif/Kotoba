# Kotoba stabilization

The persistent register for the v0.14.0 stabilization project. Every requirement, finding, decision, verification result and remaining phase has a stable ID here. Never delete an entry: change its status and record the reason, evidence or successor. Git history keeps earlier wording.

## Resume here

**Current state:** Phase 1 (baseline, audit, documentation, regression repairs and handoff) is in progress. Phases 2–5 are not authorized. Production stays at v0.13.5 `3c660759b33297572973d0a3288949c26e4445b3` (Pages run 47814051834). Nothing from this project is deployed or merged to `main`.

**Branches:** Phase 1 began on `stabilization/v0.14.0` (`48f46d6`, `fe1a600`). Later Phase 1 work continued on `claude/phase-1-stabilization-approval-31ag4t`, which contains that history unchanged plus newer commits. Continue on whichever of the two is ahead; they must stay fast-forward related. Fast-forwarding `stabilization/v0.14.0` to the newer branch needs owner approval.

**Checkpoint note:** this documentation checkpoint precedes the stale-test repair commit; until that commit lands, `npm run check`, the shared `e2e/fixtures.ts` helpers and the `KOTOBA_TEST_CHROMIUM` Playwright option described in TESTING.md are not yet present.

**Next action:** see [Phase 1 acceptance register](#phase-1-acceptance-register); work the open S-items in order (S07 stale-test repair, then S02/S03 remaining coverage, then S09/S10).

### Continuation procedure for a fresh session

1. `git status --short --branch`; never overwrite local work. `git fetch origin` and compare `git ls-remote origin refs/heads/stabilization/v0.14.0 refs/heads/claude/phase-1-stabilization-approval-31ag4t` with `HEAD`. Check out the newest branch (use a separate worktree if local changes exist) and read `git log --oneline 3c66075..HEAD`.
2. Read [AGENTS.md](AGENTS.md), this file, [PRODUCT_SPEC.md](PRODUCT_SPEC.md), [ARCHITECTURE.md](ARCHITECTURE.md) and [TESTING.md](TESTING.md); [SETUP.md](SETUP.md) for deployment or migrations. Do not rely on conversation history.
3. Confirm the owner's current authorization (phase and items). Work only on open items of the authorized phase. Run `npm ci`, then the checks named in the item.
4. After each completed stage update the item status and evidence here, update **Resume here**, commit (`v0.13.5 — …` until a release bumps the version) and push. At a phase boundary complete the [phase closure checklist](#phase-closure-checklist).

## Original scope (preserved for all phases)

The owner commissioned a comprehensive audit and remediation of the whole application before v0.14.0. It covers every tracked subsystem (behavior, dead code, duplication, complexity, dependencies, performance, data integrity, persistence, synchronization and security) and application-wide UI consistency across every route, subpage, dialog, exercise, feedback, result, management, settings and navigation flow, on phones and desktops in both themes. Reported examples are never exhaustive. Owner-approved additions (2026-12-07): fresh-session resumability, this persistent register, no silently lost requirement or finding, documentation updates and continuation instructions at every phase end, permanent regression and release requirements for ordinary updates ([TESTING.md](TESTING.md)), and concise non-duplicated documentation.

## Phase 1 acceptance register

| ID | Deliverable and completion evidence | Status |
| --- | --- | --- |
| S01 | Isolated branch from deployed stable SHA, working tree reviewed, commits pushed, main and production preserved. | Done: both branches descend from `3c66075`; `main` unchanged. |
| S02 | Account for every tracked subsystem: behavior, dead code, duplication, complexity, dependencies, performance, data integrity, persistence, synchronization, security. Classify confirmed defects, risks and opportunities with evidence. | In progress: automated sweeps and targeted reviews below (A-items). Remaining: line-level review per [subsystem coverage](#subsystem-coverage). |
| S03 | Inventory all routes, subpages, dialogs, exercises, feedback, results, management, settings and navigation. Inspect equivalent controls, copy, typography, spacing, containers, icons, tooltips, audio, focus, touch, forms, progress and state handling on phones and desktops in both themes. Index representative screenshots against the deployed appearance. | In progress: [UI inventory](#ui-inventory), `scripts/inspect-browser.mjs` capture, U-items. Remaining: exercises, feedback, results and every dialog per route. |
| S04 | Separate current use, instructions, product decisions, architecture, testing, history, setup and stabilization. Preserve compatibility and unresolved contradictions. Verify links. | Done after repair A01: [requirement traceability](#requirement-traceability). |
| S05 | Permanent scope control, one-handed mobile practice, application-wide consistency, maintainability, regression and release discipline; fresh sessions read authoritative documents first. | Done: AGENTS.md, TESTING.md. |
| S06 | Keep F01–F04 approved for Phase 2 and D01–D04 protected. | Recorded; F01, F02, F04 located in code (see table). |
| S07 | Initial and final test/build outcomes; investigate every failure; repair stale tests; map coverage. No production fixes in Phase 1. | In progress: baseline in [verification evidence](#verification-evidence); stale browser tests (A02) open. |
| S08 | Distinguish executed, passed, failed and skipped checks, mocks, emulation, physical devices and live services. Synthetic data only. | Ongoing with each evidence row. |
| S09 | Prioritized remediation with evidence, affected files, impact, proposed correction, compatibility and acceptance for each significant finding. | In progress: [findings](#findings) carry phase and acceptance. |
| S10 | Review the complete diff, reconcile this inventory, rehearse a fresh-session handoff, report hashes, remote status, limitations and next phases. Stop after Phase 1. | Open |

## Owner decisions

| ID | Status | Acceptance or constraint |
| --- | --- | --- |
| F01 | Approved, Phase 2 | An official exam with all targets explicitly answered or skipped can pass at exact 90%. Score skips as incorrect, distinguish them from wrong answers and missing responses. Early finish remains ineligible. Preserve historical records. Code: `src/progression/policy.ts` `examResult` counts skips as unanswered and blocks `complete`. |
| F02 | Approved, Phase 2 | Classify playback by tested skill for every exercise. Hearing visible Japanese during Meaning recall can retain independent credit. Protect readings, production answers and deferred exam content. Code: `src/pronunciation/policy.ts` `audioIsAssistance` ignores the tested skill. |
| F03 | Approved, Phase 2 | Relevant authored sentence-completion content participates in official exam current-content validity. Preserve history, earned access and unrelated progress through any transition. Code: `packContents` in `src/progression/policy.ts` fingerprints word fields only (no authored examples); used by `examHistory.ts` and exam access in `policy.ts`. The fingerprint is the full JSON string stored per exam session. |
| F04 | Approved, Phase 2 | Every score surface respects exact grade thresholds; 188/209 (89.95%) must never display a passing percentage. Code: `score.toFixed(1)` shows 90.0 at `src/practice/ExamResults.tsx`, `src/progression/PackProgress.tsx`, `src/guided/LearningOverview.tsx`; thresholds are duplicated in `progression/policy.ts`, `progression/examHistory.ts` and `ExamResults.tsx`. |
| D01 | Rejected | Corrective retries must never award preparation progress. |
| D02 | Retain | First initial observation eligibility per word, exercise and session. |
| D03 | Rejected | Reducing Mental recall from 20 because it is self-assessed. |
| D04 | Retain | All other current preparation weights and their applicability. |

## Findings

Severity: **H** user-visible defect or data risk, **M** inconsistency, maintainability or verification gap, **L** opportunity. A finding needs owner approval before its phase implements it unless it is a Phase 1 test or documentation repair.

| ID | Sev | Finding and evidence | Proposed correction and acceptance | Phase | Status |
| --- | --- | --- | --- | --- | --- |
| A01 | H | Documentation consolidation `fe1a600` dropped ~60 owner requirements from the previous AGENTS.md and PROJECT_CONTEXT.md (e.g. no disclosures/accordions, shortcut defaults, audio voice rules, desktop 1000px composition, study-time rules, technology bans, 5,000/50,000 scale, open backlog). | Restore concisely in their single home; trace each source section. | 1 | Done (this phase) |
| A02 | H | Browser suite is stale: specs target removed UI (`Quick practice` button, details/summary disclosures, retired Meaning in context, settings sections without `?section=`). See [evidence](#verification-evidence). | Repair selectors and journeys to the deployed v0.13.5 UI without weakening assertions; record every case. | 1 | Open |
| A03 | M | `scripts/inspect-browser.mjs` targeted removed UI and did not mock audio. | Replaced by the representative inventory capture (mocked, muted, synthetic). | 1 | Done |
| A04 | M | TESTING.md claims `KOTOBA_TEST_CHROMIUM` works for the suite; `playwright.config.ts` always uses `channel: 'chrome'`. | Honor the variable in the config. | 1 | Open |
| A05 | M | `tsconfig.json` type-checks `src` only; `e2e/` and `scripts/` are never type-checked, which let stale specs accumulate. | Add a test-code type check (e.g. `tsc -p` for e2e) to the maintained checks. | 1 | Open |
| A06 | L | Prettier reports 2 unformatted files (`src/sync/sync.test.ts`, `e2e/settings-layout.spec.ts`); no format check in the workflow. | Format; add `prettier --check` to release checks. | 1 | Open |
| A07 | M | Production-unreachable modules: `components/KnowledgeOverview.tsx`, `components/PracticePoolSummary.tsx`, `components/PracticeMetrics.tsx`, `analytics/dashboard.ts`, `analytics/assessments.ts` (test-only), plus test-only exports `learningAction`, `canIntroduceNext`, `nextGroupUnlockPercent`, `practiceDifficult`, `learningProgress`, `adaptiveExercise`, `confusions`, `skillDifficulty`, `selfAssessmentEvidence`. Method: TypeScript reference sweep (see evidence). | Prove no current caller or compatibility duty per item, then remove with tests; keep needed policy behind live callers. | 4 | Open |
| A08 | M | ~55 CSS selectors have no static or dynamic reference (e.g. `.home-feature`, `.art-*`, `.starter-banner`, `.global-quick-add`, `.exercise-card`, `.methodology`, `.topbar`). | Remove after rendered-route confirmation. | 3/4 | Open |
| A09 | M | `src/styles.css` (4,933 lines) accumulates overrides: 98 distinct font sizes mixing px/rem, text down to 8–9px on phones (`.eyebrow`, `.metrics-grid small`, `.topbar`, `.results-metrics small`), 20 border radii, 78 literal hex colors against 20 custom properties, ~19 ad-hoc breakpoints (560–1600px), 85 selectors redefined more than twice (up to 8×), 9 `!important`. | Type, radius, color and spacing tokens with a minimum readable size; shared breakpoints; fix at source. Acceptance: inventory metrics shrink with no unintended visual change. | 3 | Open |
| A10 | M | Confirmations are inconsistent: 16 native `window.confirm` calls (Vocabulary, Packs, PackLaunch, GuidedLearning, ActiveSession Finish, Sync, Audio, App update, examples) beside themed confirmation dialogs in Settings (restore, delete all). | One shared themed confirmation dialog with consistent wording, focus and mobile layout. | 3 | Open |
| A11 | L | Main chunk 920 kB (293 kB gzip), Analytics 419 kB; `chunkSizeWarningLimit: 1500` hides the Vite warning. | Measure startup; split only with evidence. | 4 | Open |
| A12 | M | `src/app/context.tsx` live-queries whole `words`, `sessions` and `attempts` tables and recomputes `metricsByWord` over all attempts after each write; `src/performance.test.ts` benchmarks the unused `learningDashboard` instead of this path. | Benchmark the real path at 5,000/50,000; optimize if it exceeds budget. | 4 | Open |
| A13 | L | `npm audit`: 6 moderate, 0 high/critical; production chain is `exceljs → archiver → glob/rimraf` (build/zip utilities, not reached by browser input). | Monitor; no forced breaking downgrade. | 4 | Open (risk accepted for now) |
| A15 | M | Each sync cycle serializes and canonicalizes the full library (`createBackup` + `content` in `src/sync/engine.ts`), including inside the apply transaction; SETUP records a 46 MB snapshot at 5,000 words / 50,000 attempts. | Measure cycle time and memory at that scale in a browser; consider incremental fingerprints only with conflict-safety proofs. | 4 | Open (risk) |
| A16 | M | Every migration or conflict stores full-library recovery copies in `deviceState` (`rememberRecovery`) with no count or size bound until logout or site clearing. | Bound or let the learner prune copies after export without losing the latest pair. Needs owner decision. | 4 | Open (risk) |
| A18 | H | Ordinary practice overshoots the requested question count: with Question count 12 and mixed exercises, `generateQuestions` plans 12–16 targets and up to 15 scored targets because five-pair matching rounds exceed the remaining count; `planned` (`src/practice/engine.ts`) and the progress total (`ActiveSession.tsx`, support excluded only for preparation) include filler. Violates "a matching target is one planned question" and "keep filler separate from scored progress". | Bound scored matching targets by the remaining count and exclude support from `planned` in all modes; pinned by `it.fails('A18 …')` in `src/practice/engine.test.ts`. | 2 (owner approval) | Open |
| A19 | M | Japanese-only sentence completion is unreachable: the setup redesign removed the context selector, yet `contextualVariant: 'japanese-only'`, eligibility rules and the author-approval flag remain. PRODUCT_SPEC still describes the workflow. | Owner decision: restore a selector or retire the variant while keeping historical attempts readable. | 2 (owner decision) | Open |
| A20 | M | Pack export of a Japanese-named pack downloads as `download` (no `.kotoba.json`) in Chrome for Testing 158: blob downloads with a non-ASCII `download` attribute lose their name, while ASCII names survive (scratch probe). `packFormat.ts` keeps Unicode letters in the file name. Browser suite `packs-v090` fails on this. | Verify in installed desktop Chrome and Android Chrome; if reproduced, add an ASCII-safe fallback name while keeping the extension. | 2 (verify first) | Open |
| A21 | M | Browser specs duplicate helpers (an IndexedDB `rows` reader in 7 specs, several setup helpers), which let stale selectors survive in some files after others were updated. | Shared helpers in `e2e/fixtures.ts` (started in Phase 1); migrate remaining specs when touched. | 1/4 | In progress |
| A14 | M | Complexity hotspots: `practice/engine.ts` 1,489 lines, `practice/ActiveSession.tsx` 946, `transfer/files.ts` 758. | Simplify only behind regression coverage. | 4 | Open |

### UI consistency findings

Application-wide; each U-item lists known instances, and Phase 3 must search for others.

| ID | Sev | Finding and evidence | Proposed correction | Phase | Status |
| --- | --- | --- | --- | --- | --- |
| U01 | M | Familiarity vocabulary differs by surface: Vocabulary details shows raw values as lowercase buttons (`familiar`, `partial`, `unfamiliar`, "Familiarity: familiar") without a pressed state (`src/pages/Vocabulary.tsx`), while introductions use New to me / Partially knew / Already knew. | One shared familiarity control and labels with pressed state. | 3 | Open |
| U02 | M | Mental recall ratings read "Partially knew" in exercises (`RecallCard.tsx`) but "Partly knew it" in Statistics (`Analytics.tsx`). | Single label source. | 3 | Open |
| U03 | L | Speaker buttons inside headings make the heading's accessible name include "Pronounce word" (e.g. Vocabulary details "空 Pronounce word"). | Place the control beside, not inside, the heading element; keep visual adjacency. | 3 | Open |
| U04 | M | Confirmation styles differ (see A10): native browser dialogs for destructive and session actions vs themed dialogs in Settings. | Shared themed confirmation. | 3 | Open |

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

Capture: `node scripts/inspect-browser.mjs` against a running build writes phone (390×844 touch) and desktop (1440×1000) screenshots in both themes for every main route, each Settings category, Pack Overview and the guided activity, plus `inventory.json` with horizontal overflow, font sizes in use, text under 12px, touch targets under 44px and unnamed buttons. Screenshots stay in ignored `artifacts/`. Results are summarized under U-items.

## Subsystem coverage

| Subsystem | Phase 1 review so far |
| --- | --- |
| Practice engine, exercises, word building | Transaction/revision structure of submit, advance, finish, undo checked; F02 located. Line review of planning and generation open. |
| Guided learning, progression, exams | F01, F04 located; F03 open; test-only exports in A07. |
| Analytics and difficulty | Live caller map (A07, A12). Rule review open. |
| Persistence, backups, transfer | Restore validates then replaces all portable tables in one transaction, keeping sync binding; CSV protection reversible; import size caps 10 MB (files) and 50 MB (backup). Line review of import resolution open. |
| Synchronization and Supabase | Migration grants/RLS shape, owner check on state, local-change recheck inside the apply transaction, conflict preservation and format-5 acknowledgement equality checked; A15, A16. Transport and service review open. |
| Pronunciation and Edge Function | Edge handler: origin allowlist, bearer check, body cap 8 KiB, quota before synthesis, 1 MiB response cap; OK. Client cache limits confirmed. |
| Input, shortcuts | Defaults recorded in PRODUCT_SPEC; review open. |
| UI, CSS, components | A08–A10; inventory capture. |
| Build, dependencies, tooling | A04–A06, A11, A13. |

## Verification evidence

| ID | Revision and command | Result | Environment |
| --- | --- | --- | --- |
| V01 | `fe1a600` `npm ci` | OK | Linux container, Node 22.23.5, npm 10.9.9 |
| V02 | `fe1a600` `npm test` | 34 files: 33 passed, 1 skipped; 369 tests: 367 passed, 2 skipped (opt-in `KOTOBA_BENCHMARK` performance cases); 12 s | Vitest 4.1.12, fake-indexeddb |
| V03 | `fe1a600` `npm run build` | OK, no warnings shown (limit raised, A11); 31 precache entries | Vite 7.3.8, local-only configuration |
| V04 | `fe1a600` `npx playwright test --trace off` | PENDING | Chrome for Testing 158 headless, mocked audio, local-only build, browser emulation only |
| V05 | `fe1a600` audits | `npm audit` 6 moderate; Prettier 2 files; unused-export and CSS-reference sweeps | Scripts in session scratch; reproducible with the TypeScript checker over `src` and `e2e` |

No physical devices, real keyboards/IMEs, hosted Supabase or Azure services were used in Phase 1.

## Phase order

1. Baseline, audit, documentation, test repairs, reproducible evidence and branch handoff. Runtime code, visuals, schemas and deployment are outside this phase.
2. Approved functional corrections (F01–F04) with compatibility fixtures and exact-boundary regressions.
3. Application-wide UI consistency: shared controls, tokens and CSS consolidation (A08–A10, U-items), preserving intentional differences.
4. Proven dead-code removal, architectural simplification and measured performance work with regression coverage (A07, A11–A14).
5. Full verification, device acceptance and release readiness. v0.14.0 may be released only after the project is complete and the owner authorizes it.

Each phase requires separate owner authorization. Use synthetic fixtures exclusively. Never deploy from a stabilization branch or merge intermediate work to `main`.

## Phase closure checklist

1. Every S-, F-, D-, A-, U- and B-item has a current status, evidence or reason; nothing was removed.
2. Full unit suite, production build and the applicable browser suite were run at the closing revision and recorded as V-items with skipped cases explained.
3. Complete diff reviewed; documentation matches behavior; `git diff --check` passes.
4. **Resume here** names the branch, closing commit, next authorized action and any owner decisions required.
5. Commit and push; verify the remote SHA. Report hashes, branch status, limitations and the next phase awaiting authorization.
