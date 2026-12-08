# Kotoba verification

## Reproduce a run

Use an isolated checkout with Node.js 22.12+ or 24, npm, the lockfile and installed Chrome. Playwright creates fresh browser profiles. Keep the owner's database, cloud credentials, vocabulary, backups and normal Chrome profile out of every test. Do not reuse a server from another checkout. The production preview binds 127.0.0.1:4173.

```sh
npm ci
npm run check   # strict type check of e2e/ and Prettier formatting
npm test
npm run build
npm run test:e2e -- --list
npm run test:e2e
```

On Windows use npm.cmd. The browser suite serves the built dist directory. In a Chromium-only environment set `KOTOBA_TEST_CHROMIUM` to the installed executable (for example `/usr/bin/chromium`); the Playwright config, `scripts/inspect-browser.mjs` and the PWA upgrade script honor it. Chrome on Linux discards non-ASCII download names unless its process locale is UTF-8, so the Playwright config launches the browser with `LANG=C.UTF-8` when the shell locale is not UTF-8; scripts that launch Chrome for downloads need the same. Use `--workers=3` to shorten a full local run and rerun any timing failure serially before treating it as a defect. Shared browser helpers (`addStarter`, `customPractice`, `readTable`, `mockAudio`, `confirmDialog` for themed confirmations) live in `e2e/fixtures.ts`; reuse them rather than copying setup code into specs. Keep Playwright traces, screenshots, profiles and generated downloads in ignored test output. Record browser version, viewport, touch emulation and build configuration.

For the mocked two-device and account journeys, build and run with these **synthetic public** values, in the same shell. The test contexts intercept the service requests. Run local-only build and offline/recovery checks separately. Automated audio must be muted and mocked, including persistent browser contexts.

```sh
export VITE_SUPABASE_URL=https://kotoba-test.supabase.co
export VITE_SUPABASE_PUBLISHABLE_KEY=synthetic-local-test-key
npm run build
npm run test:e2e
```

For focused work use `npm test -- src/progression/policy.test.ts` or `npm run test:e2e -- e2e/keyboard.spec.ts`. For the representative in-memory and fake-IndexedDB workloads run `KOTOBA_BENCHMARK=phase1 npm test -- src/performance.test.ts src/practice/correction.performance.test.ts src/sync/sync.test.ts`. Timings depend on hardware, browser and competing processes. Artifacts under `artifacts/` identify the workload. For production reactive analytics (A12), set `KOTOBA_BROWSER_BENCHMARK=1` and run `npm run test:e2e -- e2e/large-collection.spec.ts --workers=1` against a local-only production build. The fresh profiles measure answer feedback, Undo, Statistics, cross-tab updates and replacement at 1× and 4× Chromium CPU throttle, including actual IndexedDB result rows and long tasks. The artifacts report timings and a point-in-time JavaScript heap sample. For synchronization cycle cost in Chromium (A15: idle, time-only, warm and cold dirty, apply, conflict and resolve on a synthetic 5,000-word / 50,000-attempt library with an in-memory server mirroring the transport) run `node scripts/measure-sync.mjs <label>`; it builds `src/benchmarks/syncHarness.ts` into ignored `artifacts/` and writes `artifacts/sync-benchmark-<label>.json`. A benchmark skipped or bypassed did not measure performance.

## Coverage by behavior

| Surface | Principal checks |
| --- | --- |
| All active exercises, introductions, matching support, retries, mental ratings and answer acceptance | Practice engine, quality, learning, word building and exam release Vitest suites. Browser exercises, keyboard, quality, progression and guided journeys. Preserve legacy renderer and saved-board fixtures. |
| Progressive groups, preparation, eligibility, first initial observation, weights, difficulty and recovery | Guided policy/service/recovery, progression policy, analytics metrics, guarded undo and study-time tests. Cover the unrounded 40% gate, 90% exam threshold, historical unlocks and interrupted sessions. |
| Undo, reveal, finish, exit, resume, shortcuts and kana | Engine transactions, input composition and shortcut policy, keyboard/mobile journeys and persistent browser restarts. Include native editing, prompt stability and separate desktop actions. |
| Difficult-word isolation, initial uniqueness and Session history | `src/practice/isolated.test.ts` (availability before full introduction, no future vocabulary, no preparation, unlock, classification, accuracy or difficulty change, backup round trip and legacy evidence), `src/guided/uniqueness.test.ts` (every retrieval and objective, Mental recall directions, extra practice, small pools, preparation sessions, retry exemption), `src/practice/sessionHistory.test.ts` (completed-only entries, Undo, snapshots, matching boards, introductions). Browser: `e2e/session-history.spec.ts` (tooltip, partial answer and focus kept, shortcut isolation, reload, Undo, phone header placement, long scrolling list, matching, protected exams, introductions) and the guided journey for difficult practice from pack results before full introduction. |
| Protected assessment, score, mistake review and history | Official planning, exam release, progression and exam result journeys. Check persisted outcomes, neutral intermediate display and protected rendering. |
| Management, transfers and backups | Pack import, spreadsheet files including the external workbook, vocabulary/tag management, referential integrity, directory retention, old backups, restoration and interrupted work. |
| Offline, startup and updates | Startup diagnostics, installed/offline browser journeys, cached files and historical upgrade/recovery. Run an appropriate prior-to-current installed PWA upgrade after changes to startup, service worker, schemas or sync. |
| Optional services | PGlite migration (including the format-13 barrier for every older RPC, generation replacement, server-side validation and upload receipts), authenticated-owner and revision tests, validated snapshots, mocked two-device sync and conflicts. Pronunciation eligibility, cancellation, fallback, quotas and cache tests. Never call paid speech from automation. |
| Layout and shared UI | Desktop/mobile layouts, exercise geometry, target size, keyboard shrink/restore, safe areas, both themes, tooltips, navigation and settings. Compare equivalent controls across routes and account for intentional differences. `ui-consistency.spec.ts` (hit areas and overlaps, label breaking, speakers beside headings, shared familiarity control, tablet row actions), `confirmations.spec.ts` (cancellation, activation, focus, stale state, overlapping restores and phone layout), `confirmation-races.spec.ts` (replacement, rejection and unmount), the cross-exercise reach test in `keyboard.spec.ts` and `labels.test.ts` (one label source) protect the Phase 3 interface rules. `exercise-feedback.spec.ts` protects the question-to-feedback transition of every answerable exercise, Reveal answer below the answering control, the completed matching board and protected assessments, on phone and desktop in both themes; it shares the saved-session seed and phone geometry of `e2e/exercise-fixture.ts` with `keyboard.spec.ts`. |

Hosted synchronization is verified only against a separate **non-production** Supabase project with every migration applied and synthetic confirmed test accounts, never the production project. `src/sync/hosted.test.ts` is skipped unless `KOTOBA_HOSTED_SYNC=1`. It runs the real transport and engine for RLS, grants, receipts bound to payload bytes, duplicate and altered dispatches, lost-acknowledgement recovery, conflicts, study-time generations, legacy writer barriers, owner isolation and format-13 adoption. Set `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` (the test project's public values) and `KOTOBA_HOSTED_ACCOUNTS` (a file outside the repository with accounts `a`, `b`, `c`; `a` and `b` empty, `c` a format-12 library written by v0.13.5). In a proxied environment add `NODE_USE_ENV_PROXY=1`. `KOTOBA_HOSTED_LARGE=<words>` adds a full-upload limit measurement; large sizes can restart a Free database. Run v0.13.5's own transport from a `git worktree` of `3c66075` to create the format-12 account and to confirm its refusal after adoption. The Phase 5 run and procedure are recorded in [docs/phase-5-release.md](docs/phase-5-release.md#5c--hosted-service-verification).

Historical PWA tests use `scripts/prepare-pwa-upgrade.mjs` to build Git revisions in ignored directories and `scripts/test-pwa-upgrade.mjs` to serve an isolated Pages-style origin on port 4174. They need a full Git history, compatible browser and synthetic public configuration. Preserve previous-release fixtures and keep installed profiles separate from normal browser storage. Record the actual source and destination version for a standalone upgrade run. `--v0135-only` builds production v0.13.5 (`3c66075`) and upgrades it to the current working tree, labelling the destination with its package version (0.14.0 for the release candidate).

## Permanent regression and release requirements

These apply to every ordinary update, not only stabilization.

- Keep the whole browser suite runnable. When the interface changes, update every affected spec in the same change; a stale spec is a defect. `npm run check` type-checks specs so renamed APIs fail fast.
- A known, owner-recorded defect may be pinned with `it.fails`/`test.fail` naming its STABILIZATION.md ID. Remove the marker in the change that fixes it. Never use skips or expected failures to hide unexplained failures.
- Every corrected defect gains a regression test at the level where it occurred (policy unit test, engine/database test or browser journey).
- UI changes are checked application-wide: run `node scripts/inspect-browser.mjs` against the build and compare its screenshots and `summary.json` metrics (overflow, text under 12px, touch targets under 44px, unnamed buttons) with the committed [visual baseline](docs/visual-baseline/README.md). Explain every difference; refresh the baseline only for intended, approved changes.

Start with affected unit and browser tests. Before an ordinary release run the maintained unit suite, production build and applicable integrated journeys. Run the full browser suite for stabilization, cross-application changes or shared behavior whose impact cannot be bounded. Verify affected roles and all usages of shared controls on desktop and phone with both themes. Recheck transfers, old data, interrupted sessions, sync conflicts, writer barriers and PWA upgrades when the underlying contracts change. Do not weaken assertions, hide failures, discard useful historical tests or change application behavior merely to obtain a pass.

Record command, revision, cases actually run, passed, failed, skipped with reasons, and environment limitations. Investigate every unexpected failure. Link genuine defects and acceptance decisions to their evidence. Distinguish browser-emulated viewports, synthetic IME events and mocked services from real devices, real keyboards and hosted service checks. Reserve owner acceptance for subjective learning experience, visual quality and physical one-handed/keyboard behavior. Release verification includes reviewing the complete diff, checking migrations when applicable and verifying the remote release SHA and successful deployment.
