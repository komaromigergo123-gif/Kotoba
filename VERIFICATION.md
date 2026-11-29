# v0.5.3 startup investigation and recovery - 2026-11-29

The Galaxy A56 Chrome failure is **not confirmed reproduced**. A real desktop Chrome PWA installation/launch of v0.5.1 upgraded through the existing Settings button to the exact downloaded GitHub Pages v0.5.2 files and opened successfully. Do not interpret injected asset/API failures as proof of the phone's original cause. Real phone error details and live token-refresh behavior remain unverified.

Compared eca6708 (v0.5.1) with d74e785 (v0.5.2): no IndexedDB schema or initialization change, no auth-client change, unchanged prompt activation/cleanup behavior, newly precached lazy pages, new timing wrappers, deferred sync and metadata-only unchanged-revision reads. No unconditional startup/import failure occurred in the actual upgrade. Existing sync tests retain revision validation, owner isolation and pending/conflict behavior. No Supabase setting or security policy was changed.

Two concrete startup weaknesses were verified and corrected: an entry-module failure left an empty root and prevented the bundled updater from running; optional Performance API exceptions could turn successful storage operations into failures or replace their original errors. Missing-entry fault injection reproduced the first; throwing timing APIs reproduced the second. The release supplies recovery independently of that module graph and isolates optional diagnostics. These are verified failure mechanisms, not an assertion about which occurred on the phone.

| Check                            | Result                                                                                                                                                                                                                                                                          |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Focused timing and sync tests    | 17 passed                                                                                                                                                                                                                                                                       |
| Final full unit suite            | 196 passed, 1 optional benchmark skipped; 22 files; 10.36 s                                                                                                                                                                                                                     |
| Production builds                | Strict TypeScript and root build passed; /Kotoba/ build passed with scoped hash routing, manifest and worker                                                                                                                                                                    |
| Existing focused Chrome journeys | 8 passed: 360/390/412/430px layouts, keyboard/safe-area simulation, standalone installation, desktop transition, two-device mocked sync/conflict recovery and offline restart                                                                                                   |
| Installed upgrade fixture        | Persistent isolated desktop Chrome profile; CDP PWA.install and PWA.launch succeeded. v0.5.1 to deployed v0.5.2 through Settings retained every IndexedDB table; offline Settings opened                                                                                         |
| Persisted learning fixture       | Optional starter 60 words; one deliberately incorrect answer submitted through the UI; interrupted active session; a revealed/rated guided word; synthetic cached credentials, owner/revision acknowledgement and recovery checkpoint. No personal data or normal profile       |
| Affected-install recovery        | Explicit missing-main-asset injection produced the old empty root. Worker-only unregister, closing all controlled pages and reopening v0.5.3 restored Home with every database table and credential string identical                                                            |
| New recovery paths               | Missing main asset and missing lazy analytics module showed recovery; repair restored full offline use. Standalone endpoint bypassed SPA fallback; offline repair gave useful guidance. Failing IndexedDB showed recovery before React; hung initialization showed the watchdog |
| Instrumentation                  | Throwing Performance.measure did not block Home or alter learning data; original storage failures remained distinguishable                                                                                                                                                      |

The server fixture serves the case-sensitive /Kotoba/ prefix, actual versioned production assets, service workers and manifests. Cloud requests are intercepted with synthetic failures to preserve pending state; this disables browser HTTP caching under Playwright. The exact deployed artifact was downloaded before v0.5.3 deployment into ignored artifacts/upgrade/deployed052. No live account operations or Android hardware behavior are claimed. New root/Pages builds retain existing Zod annotation warnings; Pages also reports the intentional unbundled classic startup script, which is copied from public and verified in the output. Multiple builds were necessary while the failure tests exposed recovery script ordering and incomplete offline recaching.

Reproduce using installed Chrome and the existing public build configuration:

```powershell
node scripts/prepare-pwa-upgrade.mjs
node scripts/test-pwa-upgrade.mjs
```

The preparation script archives both historical commits without changing the branch, reuses the unchanged installed dependency set and builds all three versions with VITE_BASE_PATH=/Kotoba/. The regression defaults to reconstructed historical sources; KOTOBA_UPGRADE_051, KOTOBA_UPGRADE_052 and KOTOBA_UPGRADE_CURRENT can select captured production directories. All profiles, builds and synthetic results stay under ignored artifacts/. Deployment is checked after the release commit is pushed; device recovery instructions are in README. The phone still needs to confirm recovery and supply any remaining technical error.

---

# Verification · Kotoba v0.5.0 · 2026-11-29

All browser work used fresh isolated installed-Chrome profiles. No normal browser data or personal vocabulary was opened, migrated, reset or uploaded. Synthetic fixtures, generated test audio and test artifacts remain ignored.

| Check | Actual result |
| --- | --- |
| Full unit/integration suite | 180 passed, 1 optional benchmark skipped, 19 files, 8.44 s |
| Focused cloud correctness | 13 tests: migration, empty-device download, interrupted question/feedback, edits in flight, offline conflicts, invalid downloads, owner isolation, deletion, restore, undo audit, SSML/auth/quota/cache and payload size |
| SQL migration | Applied to development-only PGlite PostgreSQL WASM; tested authenticated owner SELECT, cross-user/anonymous denial, direct-write denial, atomic revision rejection, delta replacement/removal, minute quota and invalid lengths |
| Targeted Chrome coverage | 44 distinct journeys passed across guided, refinement, mobile-sync, pronunciation and quality selections; four superseded feedback-audio assertions were updated and rerun successfully |
| Two-device sync | Mocked Supabase transport; isolated desktop and 390×844 touch context; initial desktop upload, phone download, automatic preference debounce, offline edits, automatic reconnect conflict, explicit recovery, propagation and offline reload passed |
| Neural audio | Mock authenticated endpoint returned silent WAV fixture; binary fetch, persistent cache and offline replay passed. Handler authentication/validation/quota denial tested with mocked dependencies; no live Azure synthesis or audible-quality claim |
| PWA | Manifest/icons, generated scoped worker, local asset precache and offline reload passed; install prompts/real Android/iOS installation still require device verification |
| Existing features | Guided groups/resume, assessments, custom keys/IME, feedback, capture/editing, undo, full backups and native isolated OPFS backup/retention/multi-tab locking passed |
| Final localhost production build | Strict TypeScript + Vite passed; 15 precached assets, 2,374.55 KiB total; Vite 9.15 s |
| Payload | Synthetic memory-only 5,000 words, 50,000 attempts, 500 completed 100-question sessions: 46,388,457 compact UTF-8 bytes; below 48 MiB client cap. A single vocabulary edit produces a record delta under 5 KiB |
| Deployment preparation | Public repository eligibility verified; GitHub Pages enabled for Actions using existing authorized access. Workflow deploys main with repository base/hash routing; deployment run and public URL are checked after pushing |
| Audit | Four moderate transitive build-tool advisories in Workbox/glob/minimatch chain. No high/critical advisories; no forced breaking downgrade applied |

The complete Chrome suite and unrelated benchmarks were intentionally not rerun. Existing Zod annotation warnings remain; configured-cloud builds also warn about a 1.56 MB main chunk. Normal unconfigured localhost main chunk is 1,318.85 kB (402.20 kB gzip). Sync serialization/validation remains on the main thread; large libraries can briefly pause UI. Snapshots over 48 MiB fail safely; server expanded-JSON cap is 64 MiB.

Supabase/Azure accounts, project configuration, email delivery, actual hosted database RLS, network payload limits and real synthesis were not available for live verification. PostgreSQL WASM verifies the SQL behavior, not hosted Supabase infrastructure. The Edge runtime wrapper is prepared/pinned but requires deployment validation. Real-device virtual-keyboard behavior, iOS autoplay policy and audible pronunciation quality remain unverified. Background synchronization while closed is not promised. Conflicts require an explicit complete-library choice; both versions remain recoverable on that device. Exact setup and migration steps are in SETUP.md.

---

﻿# Verification · Kotoba v0.4.0 · 2026-11-29

Verified on Windows with Node.js 24.18.0, npm 12.0.2 and installed Google Chrome. Browser journeys and inspection use fresh isolated profiles; Vitest uses fake IndexedDB. The user's normal browser profile, vocabulary and database were never reset or modified. All synthetic vocabulary, histories, filesystem test directories, screenshots and benchmark output remain outside normal user storage and are excluded from Git.

## Checks

| Check | Actual result |
| --- | --- |
| Unit/integration suite | 167 tests passed in 15 files; one optional performance test skipped; 9.32 seconds |
| Strict TypeScript | Application and all ten browser specifications passed |
| Production build | Strict TypeScript and Vite passed; Vite 10.09 seconds |
| Complete Chrome regression | 73 journeys passed; 143.84 seconds; zero unexpected, skipped or flaky tests |
| New workflow coverage | 18 Chrome journeys in the complete suite; native filesystem journey also passed three consecutive fresh-profile runs |
| Existing screenshot/console/layout inspection | 67 route/state/viewport checks; zero horizontal overflow |
| Inspection page errors / console errors / external requests | 0 / 0 / 0; external requests blocked |
| Native external-folder chooser probe | Headless Chrome returned AbortError; no folder was selected or accessed |
| Version | 0.4.0 in package, lockfile, Settings and sidebar |
| Git diff check | Passed during review; repeated before commit |

No dependency was added, downgraded or replaced. The lockfile changes only the application version. Existing upstream Zod annotation warnings remain. Main JavaScript is 1,311.69 kB (399.78 kB gzip); ExcelJS remains a separate 936.82 kB chunk and the ZIP/XML adapter 126.32 kB. No new dependency-audit result is claimed.

## Feedback and interface

Chrome screenshots cover reading recall, typed meaning, Japanese production, contextual meaning, completion, choice, mental reveal and guided discovery, plus results, Settings and the existing application routes. Viewports include 2560×1440, 1920×1080, 1440×1000 and 390×844. Long synthetic definitions were inspected in dark and light themes. Meanings wrap naturally; the fixed mobile navigation remains scrollable past content. Screenshots and raw measurements are in ignored artifacts/.

The outcome precedes the English word meaning. A single Japanese form/readings row follows it, then the authored sentence, its translation and controls. Contextual meanings are distinct from sentence translations. Exact dictionary restatements, including a single repeated definition among several meanings, are hidden without deleting notes. Useful conjugation explanations remain visible. Mental production lists equivalent forms once. Ordinary feedback has no word speaker; sentence playback stays beside its sentence, and eligible prompts retain word playback after hidden answers are revealed.

Browser-computed guided reveal sizes:

| Viewport width | Meaning | Japanese form/readings | Japanese sentence | Translation |
| --- | ---: | ---: | ---: | ---: |
| 2560 / 1920 | 32 px | 30 px | 26 px | 17 px |
| 390 | 24 px | 24 px | 20 px | 17 px |

The shared feedback component also serves introductions, familiarization and bounded answer review. Concealed/deferred assessments expose no feedback content, practice editor or Quick add shortcut while active. Existing Japanese input, native composition, reading assistance, voice eligibility and deferred neutral progression remain covered by regression tests.

## Shortcuts, undo and editing

Tests exercise direct binding capture and replacement, multiple bindings, removal, conflicts, defaults/reset, dynamic hints and reload/backup persistence. Custom typing, mental, choice and matching actions work in their respective contexts. Text spaces, IME composition, native text undo/clipboard and repeated-key protection remain intact. Audio uses the shared dispatcher and existing eligibility policy.

Correction tests cover typed, choice, reading, contextual and mental answers; skips/reveals; individual matching pairs; final answers; guided discovery familiarity and phase transitions; retry rollback; replacement initial evidence; stale state; and protected assessments. A completed practice phase can return across an untouched guided check. A protected reveal invalidates that transition even after coordinator reconciliation. Revealing or requesting reading/audio assistance on the next ordinary question also disables the previous checkpoint; two focused regressions verify that assistance remains recorded and later correct answers remain assisted. Invalidated attempts and their question snapshots remain in a separate correction audit and do not count in active statistics. New sessions/groups clear their prior checkpoint. Portable backups omit disabled stale checkpoints, with a regression proving they cannot invalidate otherwise recoverable learning data.

In-place word/example editors preserve submitted snapshots and the current feedback/input. Future questions use updated content and keep manual exercise restrictions. A focused regression removes future matching rounds whose edited definitions become ambiguous, retaining already submitted pairs. Concurrent editor changes are rejected. Manual acceptance and explicitly saving a future alternative remain separate operations.

Quick capture tests cover pack defaults, repeated entry, duplicate detection, linking stable IDs, archived restoration, separate senses, remembered destination and appended pack order. Existing guided journeys verify that added words appear in later groups without replacing active ordering. The full suite retains complete mixed-evidence 50-word acquisition, 1/5/13/220-word collections, browser restart recovery, authored context imports, archive/restore, permanent deletion, shared vocabulary and immutable history.

## Backup verification and browser limits

Deterministic mocked directory tests verify permission denial/renewal state, unchanged-data suppression, frequency limits, manual writes, successful readback, retention, modified/unrelated-file preservation, write failure and device-handle exclusion on restore. A new file is validated, closed and read back before success or cleanup. Existing files at a proposed new filename are never opened for replacement. An interrupted-cleanup regression verifies recovery when a file was removed before its manifest update: missing owned-file records are pruned without deleting any other files.

The Chrome filesystem integration uses a native FileSystemDirectoryHandle in an isolated origin-private test directory, injected only as the test chooser result. It performs real native stream writes/readback and retention, persists the native handle through IndexedDB/reload, exercises the automatic timer, and verifies exclusion through an actual cross-tab Web Lock. This is browser sandbox filesystem integration; it is not verification of external Windows folder selection, permission renewal or removable-drive behavior. The unmodified native chooser was separately probed in a fresh headless profile and returned AbortError. No personal backup directory was accessed. Production uses only the explicitly selected native external folder, never an automatic origin-private destination.

Automatic backups operate only while Kotoba is open and folder permission is granted. Daily/14 is the default after enabling; hourly/weekly intervals and retention 1–100 are available. Changed-data checks run after ten seconds and every minute, with large additions eligible earlier. Folder changes and restore/reset share the filesystem lock. Restoring disconnects device-specific handles. Unsupported browsers retain manual downloadable full backups. Settings reports status/last success; failures retain prior good files.

Database version 5 adds checkpoints, corrections and device-only state non-destructively. Backup format 5 preserves vocabulary, familiarity, examples, packs, interrupted sessions, guided journeys, active attempts, correction audit, eligible undo, shortcuts, audio and settings. Formats 1–4 remain readable; no old assistance metadata is invented. Prospective undo references are validated before restoration. Spreadsheets require no changes or reimport.

## Representative performance

Individual observations under variable machine load, not controlled averages or improvement/learning-effectiveness claims. The memory-only 5,000-word / 50,000-attempt benchmark wrote ignored artifacts/performance-v040.json:

| Operation | Observed time |
| --- | ---: |
| Pool selection | 0.64 ms |
| Grouped analytics | 199.48 ms |
| 12 manual questions | 133.70 ms |
| 12 adaptive questions with history | 295.07 ms |
| Guided group with 4,990 earlier words | 72.58 ms |

A separate fake-IndexedDB-only fixture with 5,000 words / 50,000 attempts measured checkpoint submission at 73.39 ms, advancement at 1.67 ms and transactional undo at 67.08 ms. It verified unchanged word/active-attempt counts and one correction audit after undo. The optional test is skipped in ordinary runs and runs with KOTOBA_BENCHMARK=v040. These timings do not measure real browser disk performance. The full Chrome large-collection journey passed bounded rendering/search checks; no unrecorded browser timing is claimed.

## Remaining limits and publication

- Native external-folder selection, permission expiry/renewal and removable-disk failures need interactive Windows verification. Native sandbox integration and deterministic failure mocks passed; those scopes are distinct.
- Undo is one step, excludes protected submissions and becomes unavailable after next-question reveal/assistance, conflicting operations or explicit session finishes. An untouched guided transition can be reversed; it never restarts the whole group.
- Large XLSX parsing and full-backup serialization/validation still run on the main thread. Restore remains capped at 50 MB. Unlimited session snapshots and the correction audit grow with use.
- Actual local Japanese voice discovery and sample synthesis passed with Microsoft Ayumi, Haruka, Ichiro and Sayaka. Audible quality/pitch accent, physical touch devices and every Windows IME were not evaluated.
- No Anki importer, listening-only recall, expanded sentence-management system, scheduling-based learning, cloud service or new exercise family was added.

Publication uses existing main/origin, an ordinary push and remote-hash verification. Required subject: v0.4.0 — Improve feedback, customize controls and protect learning data. The final completion report supplies the actual commit hash, branch and push status. Generated builds, screenshots, browser profiles, test directories, backup handles, personal data and temporary files are excluded.
# v0.5.1 initial synchronization verification — 2026-11-29

Read-only validation of the user's exported format-5 backup reproduced `Backup contains conflicting guided sessions.` before the RPC could run. Two unfinished optional difficult reviews belonged to different completed groups of one pack. Moving to a later group had left an earlier review active. The original export was not modified and no personal vocabulary, backup, authentication state or browser profile is committed.

The version-6 IndexedDB migration and format-5 backup compatibility repair abandon only explicitly linked optional reviews of earlier completed groups. Attempts and immutable question snapshots remain unchanged; current review remains resumable. Starting a later group now ends its predecessor's optional review transactionally. Invalid current-group conflicts still fail validation. No SQL migration, RLS relaxation, anonymous authentication or normal-browser storage reset was used.

Regression tests cover legacy backup repair and v5-to-v6 migration, unchanged evidence, current-group conflict rejection, explicit upload queued behind an automatic check, persistent failure messages, explicit retry, authentication errors/anonymous rejection, safe validation diagnostics, changed-account upload rejection and account-scoped transport caching. Full `npm.cmd test`: **188 passed, one optional benchmark skipped**. Final `npm.cmd run build`: **passed**, with existing dependency annotation/chunk-size warnings. Fresh installed-Chrome `e2e/mobile-sync.spec.ts`: **2 passed**. Supabase traffic in those journeys is mocked; they verify empty signup stays local, initial upload, second-device download, subsequent changes, offline conflict preservation/recovery and offline reload. The newly added signup test initially used a hash route on localhost; correcting the test to `/settings` resolved that test-only failure.

Separately, the user signed into a fresh isolated Chrome profile against the configured live Supabase project and explicitly authorized uploading the exported backup. The live account was checked first: HTTP 200, zero snapshot rows. The restored backup uploaded as revision 1 and passed the application's full-content remote readback verification. A theme change and restoration produced revisions 2 and 3; word/attempt counts matched the export and the original theme was restored. A subsequent read-only check using the **final production bundle** after profile restart returned HTTP 200, revision 3, exact complete portable-content equality with local IndexedDB and zero further upload RPCs. These are actual live-service results, distinct from mocks. The normal browser database and original export remained untouched. Azure audio and real-device mobile behavior were outside this fix.

Remaining desktop step: reload/apply the update in the normal window and connect the device to the now-populated account. Both local and remote versions are preserved if a conflict appears; choose the local version to retain any newer desktop work made after the export, or the remote version to use the verified export. No repeat initial upload or Supabase configuration change is required.

## v0.5.2 mobile stabilization — 2026-11-29

Root causes: mobile navigation's original fixed 65px height conflicted with later top/bottom safe-area padding and eight single-row links. The shell also mixed 100vh/100dvh and separate bottom-spacing rules. Long authored content inherited intrinsic flex/grid minimum widths, nowrap buttons and a fixed minimum starter-banner width. The shared correction uses two rows of readable navigation, intrinsic safe-area sizing, measured scroll/notification clearance, dynamic viewport sizing and Chromium keyboard layout resizing. Dialog geometry excludes system safe areas. Shared wrapping retains text and desktop geometry without hiding horizontal overflow.

Reload discarded the transport's in-memory snapshot cache, causing an unchanged revision to download the entire snapshot and repeatedly validate it. Synchronization began alongside local React/IndexedDB loading, and all analytics route code loaded eagerly. Startup now paints local content before background sync, checks the durable owner-bound revision before downloading, lazily loads nonessential routes and avoids deep-cloning nested history for canonical fingerprints. Fresh remote changes, explicit verification and conflicts retain validation, atomic revision/replacement checks and both recovery snapshots. Unit coverage proves canonical byte compatibility, unchanged source records, unchanged-revision behavior, forced readback, changed revisions and account isolation. No schema, learning rules or Supabase configuration changed.

Production measurements used installed Chrome 158, a new isolated synthetic profile per version, 390×844 CSS pixels, 4× CPU throttling, a warm service worker and three reloads. The fixture contains 5,000 words and 50,000 clearly synthetic repeated attempts referencing one real generated question; it is a stress fixture, not a normal learning distribution. Authentication uses an unexpired synthetic cached identity. Mock revision responses take 300ms and full snapshots take 1,200ms. All Supabase traffic is intercepted; no personal database/profile or live account was used. Before is the existing v0.5.1 production build; after is the final v0.5.2 production build, measured without concurrent browser tests.

| Reload measure | v0.5.1 runs (ms) | v0.5.2 runs (ms) | Median change |
| --- | --- | --- | --- |
| Home visible to Playwright | 2903 / 2879 / 2858 | 2599 / 2480 / 2502 | 2879 → 2502, 13% faster |
| Sync status acknowledged | 14339 / 14267 / 14251 | 7948 / 8090 / 7884 | 14267 → 7948, 44% faster |
| Full snapshot downloads per reload | 1 / 1 / 1 | 0 / 0 / 0 | Eliminated for unchanged revision |

Final bounded Performance API stage medians: database initialization 47ms; words query 224ms; attempts query 1,684ms; analytics 58ms; cached authentication 0.4ms; first snapshot read 1,544ms; first canonical serialization 810ms; engine background sync 3,031ms; initial local React/data-ready effect 2,096ms from navigation. Parallel queries overlap and these values must not be added. Snapshot validation is absent on the unchanged-revision path, rather than weakened. The final post-engine pending-content comparison remains, so background engine time is shorter than the final synced-status time. Warm service-worker JS/CSS resource durations were approximately 2–3ms in both versions; no cold-network improvement is claimed. CPU profiles cover startup/render/sync; baseline has no fine-grained application Performance marks, so no invented per-stage before timings are reported. The remaining initial bottleneck in this stress fixture is reading 50,000 attempts, rather than authentication or analytics. Live expired-token refresh, real radio/network latency and phone CPU timings remain unmeasured.

Reproduce with the production server running at the fixed local origin and existing public build configuration: `node scripts/measure-startup.mjs before` on the prior bundle and `node scripts/measure-startup.mjs after` on the updated bundle. JSON timings and CPU profiles are written only to ignored `artifacts/`. The script creates its own profile and synthetic data; it never selects the normal Chrome profile. This is separate from the optional memory-only benchmark.

Final verification: `npm.cmd test` **193 passed, one optional benchmark skipped**; strict TypeScript/production build **passed**, with existing Zod annotation warnings. Focused fresh-profile installed-Chrome journeys: **8 passed** across mobile layout and sync; the **7 guided journeys also passed**, including mixed-evidence progression, interrupted sessions, backup restore and preserved history. Mobile checks cover 360/390/412/430 widths, long Japanese/English/unbroken content, practice feedback, sentence scrolling, settings, dialogs with keyboard-sized viewport shrink/restore, responsive desktop transitions, 44px navigation targets and a 24px emulated safe area. A separately installed Chrome PWA was explicitly set to standalone and its display mode asserted; long content and all eight navigation destinations were checked. Offline reload, conflict recovery, mocked audio caching and offline retrieval of the versioned maskable icon pass. Screenshots of affected settings/desktop layouts and actual 512/192/180/32px icons were visually inspected. The correct outlined 言 has four horizontal strokes above 口 (seven strokes total); all glyph bounds fit inside the maskable safe circle. Standard, both maskable sizes, Apple touch and SVG/PNG favicons derive from the same outline.

Physical Samsung Galaxy A56 5G checks remain: browser and installed-app bottom navigation above three-button Android controls on Sentences and other pages; scroll the last action above the bar; open/type/dismiss the real keyboard in practice/search/dialogs; confirm notifications and dialog actions remain reachable; accept the application update and confirm the launcher icon refreshes. Emulated safe-area/viewport changes and desktop standalone mode do not fully reproduce Android system UI. Launcher metadata updates independently of service-worker assets; waiting for Chrome's update may suffice, but persistent old icons can require reinstallation. Export a verified full backup and confirm synchronization before considering uninstall, which can remove local storage. No storage reset or reinstall was performed. See [Chrome's edge-to-edge guidance](https://developer.chrome.com/docs/css-ui/edge-to-edge) and [manifest update behavior](https://web.dev/articles/manifest-updates).
