# Kotoba v0.14.0 Phase 5: final acceptance and release preparation

Status: **v0.14.0 released on 2026-12-08** (see the [production rollout record](#production-rollout-record)). Phase 5 was authorized by the owner on 2026-12-08, after approving Phases 1–4 and the Phase 4 review corrections A43 and A44. This file is the authoritative record of the release candidate, its verification, the device acceptance checklist and the production rollout checklist. Progress and IDs (V-, A-, D-, L-items) live in [STABILIZATION.md](../STABILIZATION.md). Release notes are in [CHANGELOG.md](../CHANGELOG.md). Permanent migration rules stay in [SETUP.md](../SETUP.md#migration-order-for-existing-installations).

**Stop condition:** this phase stops at the production release approval gate. Merging to `main`, deploying Pages, applying the production migration and deleting branches each need explicit owner authorization.

## 5A · Release candidate

- Version 0.14.0 in `package.json` and `package-lock.json`; release notes under “v0.14.0” in CHANGELOG.md. The published-release table gets its commit row when `main` is promoted.
- The release candidate is the commit on `stabilization/v0.14.0` whose subject starts with `v0.14.0 — Phase 5 release candidate`. Its SHA is recorded in STABILIZATION.md **Resume here**. Later Phase 5 commits change only documentation.
- Documentation was reconciled with the release: PRODUCT_SPEC.md (study-time replacement and recovery copies), ARCHITECTURE.md (format-13 receipts bound to payload bytes, complete-library validation, Dexie 14) and SETUP.md (format-13 rollout, now with measured hosted limits) already described v0.14.0 behavior. No requirement changed.

### Remaining findings: release blockers and maintenance

| ID | Classification | Reason |
| --- | --- | --- |
| L12 | **Release gate** (owner) | Physical-device acceptance on the owner's Windows PC and Samsung Android phone: [checklist](#5d--physical-device-acceptance). Includes B02 and the device parts of A20, A27 and A42. |
| A45 | **Conditional release blocker** (owner decision D08) | Hosted full-snapshot uploads exceed the Free project's default 8 s statement timeout above roughly 8.6–17 MB; format-13 adoption always sends one full snapshot. Blocks the rollout only if the production library is too large. See [hosted limits](#actual-request-limits-a45). |
| A41 | Not a blocker; monitoring | Not reproduced: 12 of 12 repeated mocked runs, both full synthetic-cloud runs, and the hosted delta, receipt and conflict checks all passed. |
| R13 | Not a blocker; monitoring | 12 of 12 targeted runs and the full synthetic-cloud run passed. |
| A13 | Maintenance | `npm audit`: 8 moderate, 2 high, all in Node build or archive tooling (ExcelJS → archiver/unzipper, glob, minimatch, vite-plugin-pwa → workbox-build). The lockfile is unchanged since Phase 4; only the advisory database grew. No browser-reachable path. |
| A21 | Maintenance | Ten specs still define their own `rows` reader. Migrate when a spec is touched. |
| B01 | Product backlog | Genuinely ambiguous Word building boards; behavior unchanged and explained to learners. |
| B04 | Deferred | AI pack generation remains unapproved. |
| Supabase advisors | Not a blocker | The hosted test project reports only existing, intentional items: owner-checked `SECURITY DEFINER` RPCs (v0.5–v0.10 writers and audio quota), `audio_usage` with RLS and no policy (no direct access is intended), and leaked-password protection (a paid-plan Auth option). The v0.14.0 migration adds no advisor finding. |

## 5B · Final automated verification

One environment: Linux container, Node 22.23.5, npm 10.9.9, Vitest 4.1.12, Playwright 1.65.1, Chromium 1243 headless (`KOTOBA_TEST_CHROMIUM=/opt/pw-browsers/chromium`), synthetic data only. The matrix ran on the release-candidate tree before the opt-in hosted test was added. That test is skipped without its variables, and the rebuilt bundle at the commit was byte-identical (see V46).

| Check | Result |
| --- | --- |
| `npm run check` | Passed (strict e2e type check, Prettier). |
| Unit suite `npx vitest run` | 45 files, 504 tests: 500 passed, 4 skipped (opt-in `KOTOBA_BENCHMARK`). |
| Local-only build | Passed. Entry 832.4 kB (268.5 kB gzip), 45 precache entries (2,506 KiB). |
| Synthetic-cloud build | Passed. Entry 1,088.2 kB (336.8 kB gzip), 45 precache entries (2,757 KiB). |
| Full Playwright, local-only, `--workers=3` | 216 tests: 209 passed, 7 skipped (two opt-in A12 benchmarks, five sync journeys that need the cloud build). No failure, no retry. |
| Full Playwright, synthetic cloud, `--workers=3` | 216 tests: 214 passed, 2 skipped (opt-in benchmarks). Includes every mocked sync journey: account creation, lockless, deadline fallback, two-device migration, conflicts, sign-out and offline reload. |
| A41 recheck | Two-device journey `--repeat-each=12`: 12 of 12 passed. |
| R13 recheck | “browser restart retains introduction…” `--repeat-each=12`: 12 of 12 passed. |
| Installed upgrade v0.13.5 → v0.14.0 | `prepare-pwa-upgrade.mjs --v0135-only` and `test-pwa-upgrade.mjs --v0135-only`. Production `3c66075` was installed with a checked attempt, active session, guided progress, credentials and pending sync. It upgraded in place to the candidate, which shows “Kotoba v0.14.0”, so both versions are labelled. It opened Dexie 14 and reloaded online and offline with credentials, pending sync, interrupted learning and cached audio intact. Missing-asset startup recovered without resetting data. |
| Historical backups and Dexie 14 | Covered by the unit suite (formats 1–13, historical fixtures, Dexie upgrade) and the upgrade run above. |
| L13 final baseline | `node scripts/inspect-browser.mjs`: 458 screens, 0 console errors, `summary.json` byte-identical to the committed baseline (including its 15 known-missing data-dependent screens). Of 29 curated inventory screens, 27 are pixel-identical. Phone guided-next (10 px) and light choice-revealed (45 px) differ by at most 1 per channel (antialiasing, as in Phase 4). The six supplemental dialog captures come from journeys that passed. No refresh was needed. |

No genuine regression was found; no test was changed or weakened.

## 5C · Hosted service verification

**Environment:** a separate Free-plan Supabase project, `kotoba-v0140-rc-test` (ref `dywzhqjmlnrzcffombyh`, eu-central-1, $0), in the owner's organization. The production project `ddfgdgldzannrpppetly` was read only for its migration list (format 12, v0.14.0 migration not applied) and was not modified. Synthetic confirmed accounts `kotoba-rc-*@example.test` were created in the test project's auth schema; their passwords exist only in the session scratch area. Anonymous sign-ins are disabled (sign-up attempt returned `anonymous_provider_disabled`). This cloud session's network allowlist was extended with that single test host only.

**Migration order (server first):** the eight migrations through v0.12.0 were applied byte-exact from the repository, reproducing production's format-12 server. Production v0.13.5 client code (`3c66075`, its own transport and engine) created and synchronized a format-12 account. Then `20261208120000_study_time_generations_v0140.sql` was applied byte-exact. Files 3–9 went through a temporary loader function guarded by a one-time secret, dropped afterwards. The RPC is present as `public.save_learning_snapshot_v13(expected_revision bigint, payload_text text, expected_generation text, replace_generation boolean, operation_id uuid, content_hash text)`, executable by `authenticated` only.

| Check | Result |
| --- | --- |
| v0.13.5 before adoption | Before the migration: initial upload and delta (revisions 1–3, format 12). After the migration: a second v0.13.5 device downloaded, edited and synchronized (revision 4, still format 12), and a brand-new account was created and synchronized entirely by v0.13.5. |
| Format-13 protocol (`src/sync/hosted.test.ts`, real transport and engine) | 10 of 10 passed on fresh accounts. Anonymous reads and RPC calls are denied. Direct inserts into `learning_snapshots` and `learning_snapshot_receipts` and direct updates are refused with `42501`. The confirmed initial upload is format 13 and verified by readback. A delta's receipt stores exactly the SHA-256 the transport recorded before dispatch. A byte-identical repeat returns the committed revision without writing. These are refused with the revision and data unchanged: a reused ID with altered bytes, a reused ID with reformatted bytes, a mismatched hash, a malformed hash and a missing hash. A lost acknowledgement after commit is recovered from the receipt with no conflict. A genuine conflict keeps recovery copies and the chosen library. A generation change by delta, or by full snapshot without `replace_generation`, is refused. This device's ledger reset publishes a new generation, and a stale device cannot write the old ledger back. Every older writer (v0.5–v12) is refused once the account uses format 13. Another account sees no snapshot or receipt. A format-12 account written by v0.13.5 adopts format 13 on the first v0.14.0 sync. |
| v0.13.5 after adoption | On the adopted account, v0.13.5 download validation rejects the library without changing local data, and its `save_learning_snapshot_v12` call fails with “Update Kotoba to v0.14.0 before synchronizing”, revision unchanged. |
| Release candidate in a browser | The candidate built with the test project's public configuration and served by `vite preview` on `127.0.0.1:4175`. A desktop context added the starter collection, signed in with a real password and confirmed the initial upload (“Sync: synced”). An emulated Galaxy phone signed in, downloaded all 60 words, reloaded offline from the service worker and reported “Kotoba v0.14.0” with IndexedDB version 140 (Dexie 14). |
| Real network failure and retries | Observed: statement timeouts return HTTP 500 (`57014`), which the client retries up to three times before showing the failure with local data preserved. A restarting database returns Cloudflare 520/521/525 HTML. Retries of transient errors are otherwise covered by the mocked journeys. |
| Recovery-copy limits | Device-local; unchanged by hosting and covered by unit and browser tests. |
| Neural pronunciation | Not verified. The test project has no `japanese-audio` function or Azure secret; deploying one needs the owner's Azure F0 key. |

### Actual request limits (A45)

Full-snapshot uploads of synthetic libraries (ten attempts per word, one session per ten words) to the hosted Free project. Timings include transfer through the session proxy:

| Library | Payload | v0.13.5 `v12` (jsonb), default 8 s | v0.14.0 `v13` (text + hash), default 8 s | `v13` with 60 s timeout |
| --- | --- | --- | --- | --- |
| 500 words | 4.3 MB | OK, 4.3 s | OK, 2.8 s | — |
| 1,000 words | 8.6 MB | **timeout** (13.4 s) | OK, 6.1 s; download and delta OK | — |
| 2,000 words | 17.2 MB | timeout (41.9 s) | **timeout** (19.7 s) | OK, 24.9 s; download 4.1 s |
| 3,000 words | 25.8 MB | timeout, then the **database restarted** | gateway error while restarting | OK, 40.7 s; download 2.9 s |
| 5,000 words | 43.1 MB | not reached | timeout (first run, 19 s) | **database restarted** (unclean shutdown, recovered) |

Conclusions: (1) This is not a v0.14.0 regression. v0.13.5 already fails at a smaller size, and v0.14.0's text payload is processed faster. (2) Deltas are small and unaffected. Only full snapshots are at risk: the initial upload, **format-13 adoption**, a study-time reset or restore, and resolving a conflict with the local version. (3) On the Free compute size, a library of ~43 MB cannot be written at all; ~26 MB needs a raised timeout. The client's 48 MiB cap is therefore not reachable on the Free plan. (4) Downloads of up to 28 MB took 3–4 s.

**Owner decision D08 (before rollout):** check the production library size. Use Settings → Data & backups → full backup file size from v0.13.5 (indented, so roughly 1.7× the compact upload), or run `select octet_length(snapshot::text) from public.learning_snapshots;` read-only in the production SQL editor (it shows only the size). Then choose:

- **Under ~6 MB:** proceed; adoption is within the measured margin.
- **~6–25 MB:** authorize a small server migration that raises the timeout for `authenticated` (for example `alter role authenticated set statement_timeout = '60s'; notify pgrst, 'reload config';`). This was measured on the test project, then reverted there. Apply it before adoption. It lengthens every authenticated statement's limit, which is acceptable for this single-owner project.
- **Above ~25 MB:** do not adopt on the Free compute size. Upgrading compute is a paid change, and chunked uploads would be new work; either needs a separate decision.

## 5D · Physical-device acceptance

### Safe access to the release candidate

Never open the candidate at `http://127.0.0.1:4173` (the production desktop origin) or under `https://komaromigergo123-gif.github.io/`. Any page on that host shares the production phone origin, a second Pages repository included. Opening the candidate there would upgrade the real database to Dexie 14, which v0.13.5 cannot open. The candidate uses its own origin, `http://127.0.0.1:4175`, with separate storage, and only the non-production test project for sync.

The device check doubles as a rehearsal of the real rollout: install production v0.13.5 on the test origin first, then update it in place to the candidate.

**Windows PC** (PowerShell, in a new folder, never the production checkout). `stabilization/v0.14.0` was retired on 2026-12-09; for a later candidate, clone `main` and check out the candidate's temporary branch:

```powershell
git clone --branch main https://github.com/komaromigergo123-gif/Kotoba.git Kotoba-rc
cd Kotoba-rc
$env:VITE_SUPABASE_URL = 'https://dywzhqjmlnrzcffombyh.supabase.co'
$env:VITE_SUPABASE_PUBLISHABLE_KEY = '<test project key: Supabase dashboard → kotoba-v0140-rc-test → Project Settings → API Keys → publishable>'
$env:VITE_BASE_PATH = '/'
# Step A: production v0.13.5 on the test origin
git checkout 3c66075
npm.cmd ci
npm.cmd run build
npx.cmd vite preview --host 127.0.0.1 --port 4175 --strictPort
# Step B (later, after stopping the server with Ctrl+C): the release candidate
git checkout <release candidate SHA from STABILIZATION.md>
npm.cmd ci
npm.cmd run build
npx.cmd vite preview --host 127.0.0.1 --port 4175 --strictPort
```

Open `http://127.0.0.1:4175` in Chrome and install it from the address bar. Create a test account in Settings → Account with your own email (the test project sends the confirmation), using a different password from production. Never sign into your production account on this origin.

**Samsung Android phone** (Chrome, not Samsung Internet): enable Developer options → USB debugging, connect by USB, install Android platform tools on the PC, run `adb reverse tcp:4175 tcp:4175`, then open `http://127.0.0.1:4175` in Chrome on the phone. It counts as localhost there, so the service worker, installation and Web Locks work. Install it from the Chrome menu. Re-run `adb reverse` after reconnecting the cable. Production Kotoba and its data on both devices stay untouched. Afterwards remove the test app and Chrome's site data for `127.0.0.1:4175`.

### Acceptance checklist (owner, about 30 minutes)

Record each line as pass or fail with a note. Everything else (exercise logic, scoring, backups, migrations, layout metrics and races) is covered by the automated matrix and need not be repeated.

0. **Rehearsal setup (step A, v0.13.5):** on both devices sign into the test account, connect (PC: Confirm initial library upload after adding the starter collection; phone: Connect device / download existing library) and answer a few questions. Leave one session unfinished on the phone. Then switch the PC server to step B.
1. **Update in place:** on each device, Settings → Application → Apply available update (reopen the app online if the prompt does not appear yet). It shows **Kotoba v0.14.0**, the unfinished session resumes, and the answered questions are still in Statistics. The first Sync now on v0.14.0 adopts format 13; the other device then synchronizes too.
2. **Learning sessions (phone, one hand):** learn one pack group and run a mixed Practice session of 12 questions. Undo, Reveal answer, Check/Continue and the confirmed Finish session stay reachable by thumb near the bottom while the keyboard is open. Nothing jumps, and long content scrolls naturally.
3. **Desktop session (PC):** the same session with keyboard only. Enter submits, the shortcuts in Settings → Keyboard work, and focus stays visible.
4. **Native keyboard and kana (phone, Samsung Keyboard, B02):** in a reading answer type romaji (`taberu`) and confirm the kana conversion. Then use the Samsung Japanese keyboard with conversion. Predictive Latin input in an English answer does not double letters. Undo after conversion restores the previous text (A42). Do the same on the PC with Ctrl+Z / Ctrl+Y and, if available, an AltGr layout.
5. **Pronunciation:** with a Japanese system voice installed, the speaker plays audibly on both devices after an answer, and the volume and voice are acceptable. Neural audio is not configured on the test project.
6. **Offline:** with the phone in airplane mode, reopen the installed app and practise. Reconnect, and the pending changes upload (Settings → Account shows synced).
7. **Synchronization:** a word edit on the PC appears on the phone after Sync now. Make an edit on each device while both are offline, then reconnect. The conflict is shown, both versions are kept, and choosing one works.
8. **Unicode exports (A20):** export a pack named `掛ける` and download a full backup on both devices. The file names keep the Japanese text and end in `.kotoba.json`, and the backup restores into a fresh candidate profile.
9. **Browser capability notice (A27, optional):** if any supported browser without Web Locks is at hand, Settings → Account explains that sync is unavailable.

## 5E · Production rollout checklist (needs explicit authorization)

Older clients cannot write after format-13 adoption and cannot open a Dexie 14 database, so the order matters, and there is no client rollback after adoption.

1. **Approve:** the owner completes L12, decides D08, and authorizes the release.
2. **Back up every device:** on the PC (`127.0.0.1:4173`) and on the phone's installed app, Sync now until synced, then Settings → Data & backups → download a full backup. Keep both files outside the browser. Finish or save any open session first.
3. **Optional D08 timeout:** if D08 chose it, apply the timeout change in the production SQL editor and confirm `select rolconfig from pg_roles where rolname = 'authenticated';`.
4. **Server first:** apply `supabase/migrations/20261208120000_study_time_generations_v0140.sql` to the production project. Use the SQL Editor (paste the whole file and run it once), or `npx.cmd supabase@latest db push` with the linked project. Apply nothing else.
5. **Verify the migration:** in the SQL editor, check the function list for `save_learning_snapshot_v13(bigint, text, text, boolean, uuid, text)` with no `anon` execute grant, and that the receipts table exists with RLS. Then, on the unchanged v0.13.5 PC, make a small edit and Sync now. It must still succeed (format 12 continues). If it fails, stop and keep everything on v0.13.5; the migration alone changes nothing for format-12 accounts.
6. **Promote:** fast-forward `main` to the verified release-candidate SHA (no merge commit, no rebuild of a different commit) and push under the branch protections.
7. **Deploy:** confirm the Deploy Kotoba workflow run for that exact SHA succeeds and that `https://komaromigergo123-gif.github.io/Kotoba/` → Settings → Application shows Kotoba v0.14.0 after the update prompt.
8. **Update every device in place:** do not adopt yet; keep sync from running on a v0.14.0 device until all devices are updated. Update the phone first by opening the installed app online and applying the update from Settings → Application. On the PC, `git pull` in the production checkout, then Launch Kotoba.cmd (it rebuilds) and apply the update. Check both show v0.14.0 and that the learning data is present.
9. **Adopt format 13:** on the device with the most recent changes, Sync now. The first v0.14.0 upload is a full snapshot that adopts format 13. Then Sync now on the other device and confirm both show synced and the same recent edit.
10. **Verify:** read-only in the SQL editor, `select revision, snapshot->>'version' from public.learning_snapshots;` returns version 13, and `learning_snapshot_receipts` holds rows for later syncs. Study time totals match on both devices.
11. **Record:** add the release commit row to CHANGELOG.md's published table, update STABILIZATION.md (release SHA, Pages run, adoption result) and push.
12. **Cleanup after success (separately authorized):** delete obsolete branches `claude/phase-1-stabilization-approval-31ag4t`, `claude/kotoba-v0.14.0-phase-4-zarlot` and the session branch `ccr-6c7d8329-mceomd`. Keep `stabilization/v0.14.0` until the owner retires it. Optionally delete the test project `kotoba-v0140-rc-test` in the Supabase dashboard; it costs nothing and may be paused automatically.

**If deployment fails** (step 7): production stays on v0.13.5 and nothing has adopted format 13. Fix forward on the stabilization branch, or leave `main` where it was; the migration is backward compatible with v0.13.5. **If a device opens to a blank screen** after updating, open `recover.html` on the same origin and choose Update application files (SETUP.md). **If adoption fails** (step 9) with a timeout, the server keeps the format-12 library and v0.14.0 devices keep their data locally. Do not use v0.13.5 again on an updated device. Apply the D08 timeout change and retry Sync now. **If a defect appears after adoption**, ship a compatible v0.14.x fix; never roll the client back. Earlier backups restore into v0.14.0.

## Production rollout record

Authorized by the owner on 2026-12-08, with D08 approved at the existing server timeout and physical-device acceptance (L12) deferred until after the release. Branch deletion waits for the owner's confirmation that both devices work.

| Step | Result |
| --- | --- |
| 1 Approve | Release authorized. D08: production snapshot 3,144,043 bytes (owner and read-only check agree), within the measured 8.6 MB margin, so the default 8 s timeout is kept. L12 deferred by the owner. |
| 2 Backups | Owner exported a 4.81 MB full backup before the migration. The server row was format 12, revision 1393, content MD5 `77baa669…`, last updated 13:14:47 UTC. |
| 3 Timeout | Not applied (D08). `authenticated` remains `statement_timeout=8s`. |
| 4 Server first | `20261208120000_study_time_generations_v0140.sql` applied to `ddfgdgldzannrpppetly` (history entry `20261208132219 study_time_generations_v0140`). Before applying, the production v10–v12 writers had MD5 fingerprints identical to the test project's. The older v0.5–v0.9 and audio functions differed only by CRLF line endings from their original Windows SQL-editor paste. |
| 5 Verify | All seven functions the migration creates or replaces have MD5 fingerprints identical to the byte-exact test-project load, so the production copy is exact. `public.save_learning_snapshot_v13(bigint, text, text, boolean, uuid, text)` is executable by `authenticated` and not `anon`. `learning_snapshot_receipts` has RLS, an owner-only select policy, select-only access for `authenticated` and 0 rows. A forced-rollback call of production `save_learning_snapshot_v12` as the owner with the owner's own snapshot was accepted (1393 → 1394, then rolled back): v0.13.5 keeps writing the format-12 account. Afterwards revision 1393, MD5, size and `updated_at` were unchanged. |
| 6 Promote | `main` fast-forwarded `3c66075..fae6392` (the release candidate; no merge commit, no other commit). |
| 7 Deploy | Deploy Kotoba run 48069611554 at `fae6392`: build and deploy succeeded (13:24:13 UTC). GitHub deployment 8379509531 for `github-pages` at `fae6392` has status success. This container cannot reach `github.io`, so the live page was not opened here. The owner confirms Settings → Application on the phone. |
| 8–10 Devices, adoption, verification | Owner: follow [Updating your devices](#updating-your-devices). Adoption happens at the first v0.14.0 sync. |
| 11 Record | This section, CHANGELOG.md and STABILIZATION.md on `stabilization/v0.14.0`. `main` stays at the released `fae6392`; these documentation-only commits reach `main` only with the owner's approval. |
| 12 Cleanup | Authorized 2026-12-09 after the v0.14.3 release. Every temporary branch, including `stabilization/v0.14.0`, is fully contained in `main` and retired; `main` is the only permanent branch. The remote deletion is done by the owner (STABILIZATION.md V84). |

### Updating your devices

Do this in one sitting; it takes about 10 minutes. Your data stays on each device and on the server throughout.

1. **Before updating, on both devices** (still v0.13.5): open Kotoba online, finish or Save & exit any session, and in Settings → Account press **Sync now** until it shows synced.
2. **PC** (production checkout, `http://127.0.0.1:4173`): close the Kotoba browser tab and the server window. In the Kotoba folder run `git status` (it must be on `main` with no local changes), then `git pull --ff-only` and `npm.cmd ci`. Start **Launch Kotoba.cmd**, which rebuilds and opens Kotoba. If Kotoba shows an update, apply it from Settings → Application. Check that Settings → Application shows **Kotoba v0.14.0** and that your packs and Statistics are present. In Settings → Account press **Sync now** and wait until it shows synced. This first v0.14.0 sync converts your account to the new format.
3. **Phone** (installed app): open Kotoba online. Go to Settings → Application → **Apply available update**. If no update is offered yet, close the app completely, reopen it and wait up to a minute. Check that it shows **Kotoba v0.14.0**, that Settings → Account does not say “Cloud sync is not configured”, and that your data is present. Then press **Sync now** until synced. A recent edit from the PC should now be on the phone.
4. Tell Claude that both devices are updated. The server-side verification is read-only: version 13, receipts present.

If something goes wrong:

- **“Update Kotoba to v0.14.0 before synchronizing”** on a device means that device is still v0.13.5. Its local data is kept; update it (step 2 or 3), then Sync now.
- **Blank screen after updating:** open `recover.html` on the same address (`http://127.0.0.1:4173/recover.html` on the PC, `https://komaromigergo123-gif.github.io/Kotoba/recover.html` on the phone) and choose **Update application files**.
- **A conflict message:** both versions are kept; choose the device whose changes you want in Settings → Account.
- **Never** reinstall or keep using v0.13.5 after the update; it cannot open the upgraded data. Your 4.81 MB backup restores into v0.14.0 if ever needed.
