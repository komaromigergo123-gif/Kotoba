# Installation, deployment and recovery

For local use run `npm ci`, `npm run build` and `npm start` with Node.js 22.12+ (or Node 24). On Windows use the npm.cmd equivalents and Launch Kotoba.cmd. Keep the same browser profile and http://127.0.0.1:4173. The server fails on an occupied port. Opening a different origin creates a separate library.

Local practice and JSON backups work without cloud configuration. For an existing installation, save unfinished work and back up devices with pending changes before upgrading. Keep site storage, the installed app and the existing account.

## 1. Supabase (Free plan)

1. Create a Free Supabase project. Enable email/password authentication; retain email confirmation. Disable anonymous sign-ins. No service-role key is used by the browser or audio function.
2. Apply the files in `supabase/migrations/` in timestamp order in the project's SQL Editor, or use the CLI migration route below.
3. In Authentication → URL Configuration, set Site URL to `https://komaromigergo123-gif.github.io/Kotoba/` and allow that URL plus `http://127.0.0.1:4173`. Confirm email in the received message, then sign in manually; this application does not consume credentials from URL fragments.
4. Copy the project URL and publishable key (the public legacy anon key also works) from Project Settings → API. Never use a secret/service-role key as frontend configuration.
5. Once your own account exists and is confirmed, turn off **Allow new users to sign up** (Authentication → Sign In / Providers). The project URL and publishable key are public in the built app, so with sign-ups open anyone can register, store up to the 64 MiB snapshot limit and use the shared neural-audio quota (AUD-04). Existing accounts keep signing in. Settings → Account still offers Create account; with sign-ups off, the server refuses it. To verify: Authentication → Users still lists your account (nothing is deleted); sign in and synchronize on one device as usual; then, in a private window, try Create account with an unused synthetic address: it must be refused (Supabase reports “Signups not allowed for this instance”; if it succeeds, sign-ups are still on, so turn the setting off and delete only that new test user in Authentication → Users). Keep **Allow anonymous sign-ins** off. Do not change other Auth settings.

CLI route, if SQL was not applied through the dashboard:

```powershell
npx.cmd supabase@latest login
npx.cmd supabase@latest link --project-ref YOUR_PROJECT_REF
npx.cmd supabase@latest db push
```

## 2. Azure Japanese speech (optional)

1. In Azure, create a dedicated Speech resource with **Free F0** pricing in a region supporting `ja-JP-NanamiNeural` / `ja-JP-KeitaNeural`. If F0 is unavailable, leave neural audio unconfigured; do not select S0 or upgrade billing.
2. In Supabase Edge Function Secrets, set `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` and `ALLOWED_ORIGINS`. The latter is exactly `http://127.0.0.1:4173,https://komaromigergo123-gif.github.io` (origins have no URL path).
3. Deploy the function with the same linked project:

```powershell
npx.cmd supabase@latest functions deploy japanese-audio
```

Alternatively deploy the `supabase/functions/japanese-audio/` files through Supabase's function editor. Keep `verify_jwt = false` from `supabase/config.toml`: the handler verifies every bearer with `auth.getUser`, rejects anonymous users and reserves quotas before Azure. Public/preflight requests never synthesize audio. Supabase supplies `SUPABASE_URL` and `SUPABASE_ANON_KEY` to the function.

Server quotas: 500 UTF-16 code units per request, 20 requests per account per minute, 100,000 characters per account/month, 200,000 per project/month, UTC. Failed Azure requests consume reserved quota. Use a dedicated F0 resource; Kotoba cannot police usage from other applications sharing its Azure key. There is no code that changes a pricing tier. Quota exhaustion falls back to cached or local audio.

## 3. Configure desktop and GitHub Pages

1. Copy `.env.example` to `.env.local`; fill only the Supabase URL and public key. Keep `VITE_BASE_PATH=/` for localhost. Run `npm.cmd ci`, `npm.cmd run build`, then launch normally. This reuses the existing desktop origin and database.
2. GitHub repository → Settings → Secrets and variables → Actions → **Variables**: add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. They are public configuration, not Azure secrets.
3. Pages is configured for GitHub Actions. The public repository is eligible on GitHub Free; no visibility or paid-plan change is needed. For an authorized release, apply required migrations first, then promote the verified release commit to `main` and verify the Deploy Kotoba workflow at that SHA.
4. Open `https://komaromigergo123-gif.github.io/Kotoba/`. A deployment without the variables runs local-only and displays the missing setup in Settings. Hash routes under `/Kotoba/` avoid GitHub Pages deep-link 404s. Do not use the Pages origin to migrate the desktop database: origins have separate storage.

## 4. First desktop upload and phone installation

1. On **localhost**, download a full backup in Settings. Sign in (or create and confirm your email account).
2. Select **Connect device / download existing library** to inspect the server and create a device-local migration recovery copy. If the server is empty, select **Confirm initial library upload**. Kotoba verifies the uploaded revision and content. Your local learning data is retained.
3. On the phone, open the Pages URL online, sign into the same account, and select **Connect device / download existing library**. An empty phone downloads the existing library; it never sends an empty replacement.
4. Android Chrome: menu → Install app. iOS Safari: Share → Add to Home Screen → Open as Web App. Open online once, then practice offline. If iOS creates a separate installed-app profile, sign in and connect inside that app once. No running PC is needed.

Normal use needs no file transfers. Launch, foreground return, reconnection and a 30-second foreground retry check pull revisions. Changed records upload after a 2.5-second debounce; unchanged libraries transfer revision metadata only. Submitted learning state, guided journeys, undo corrections, portable preferences and foreground Study time synchronize. A practice session of more than 100 questions uploads less often while it goes on, at most once a minute (v0.18.0). Time-only checkpoints use the existing foreground synchronization cadence. Unsubmitted input and an open unsaved editor are not learning records.

## Recovery and limits

- Settings shows the failed synchronization stage and safe diagnostic details in Settings. Automatic retries pause after a failure so they cannot hide the error. Use **Sync now** to retry a connected library, or **Confirm initial library upload** to retry an initial upload. Unfinished optional reviews of earlier completed groups are reconciled automatically while preserving learning evidence. Do not enable anonymous authentication to resolve an initial-upload error.

- Independent offline library changes produce a conflict. Time from each device combines by stable record ID. Both conflicting library snapshots are retained locally; **Download recovery copies** exports valid backups. Browser settings may ask permission for multiple downloads. **Use local version** or **Use remote version** explicitly selects a complete library and retains recorded Study time from both versions. Discarded snapshots remain recoverable on that device. Each distinct library is kept once; the latest local and remote copies (and the copy an open conflict needs) are protected, and **Remove older recovery copies** lists the others before removing them. When 8 distinct copies or 256 MiB are reached, an operation that needs a new copy stops without changing anything and asks you to download and remove older copies. Recovery copies are account-filtered, are not uploaded and are cleared by sign-out.
- Sync requires [Web Locks](ARCHITECTURE.md#browser-support) in the current browser context. It runs while the application is open, not as guaranteed iOS/Android background work. Network or expired-login failures retain local changes. An offline device remains usable with its connected local library; reauthenticate online if required.
- Logout requires synchronized data and confirmation, then clears the connected local library, device handles, recovery copies and audio cache. A library not yet connected remains local. Account switching never silently uploads a previous library. Download backups before clearing browser storage.
- Full backups validate formats 1–16 and write format 16 (format 13 adds the study-time ledger generation; format 14 marks libraries that may hold isolated difficult-word practice, D11; format 15 carries editable official-exam responses, D15). A file from a newer format is refused with “Update Kotoba to open data saved by a newer version” and changes nothing. Device handles, credentials, audio files, sync transport state and local browser voice IDs are excluded. Mobile browsers without directory access retain manual JSON downloads/restores.
- The client caps compact snapshots at 48 MiB; PostgreSQL caps expanded JSON at 64 MiB. Oversized data fails visibly without replacing local data. Local full backups are compressed streams since issue #27 and hold up to 512 MiB of JSON; without compression in the browser, and for files of earlier versions, the limit stays 128 MiB. A synthetic complete 5,000-word/50,000-attempt snapshot measured 46,388,457 bytes; content length varies. Supabase's 1,000-row default response cap does not truncate the single private snapshot row. Measured on a Free-plan project (A45): the default 8 s statement timeout for signed-in requests limits full-snapshot uploads (first upload, format-13 or format-14 adoption, study-time reset or restore, keeping the local version in a conflict) to roughly 8.6 MB with v0.14.0 and under 8.6 MB with v0.13.5. Deltas and downloads are unaffected. Before v0.14.5 the first upload after every app load was also a full snapshot (AUD-02); from v0.14.5 it is a delta against the persisted acknowledged base, except once on a device whose saved synchronization state predates v0.14.5 (no recorded server format version). With the timeout raised to 60 s, 26 MB uploads succeeded, while a 43 MB upload restarted the Free database. Check your library size before adoption ([Phase 5 record](docs/phase-5-release.md#actual-request-limits-a45)).
- Neural audio is generated on demand, cached on this device (10,000 recordings / 500 MiB LRU), then played from cache offline. Authored primary readings are spoken for isolated words; sentences remain intact. No pitch-accent guarantee is made. Autoplay can be blocked by mobile browser policy; tap the speaker. Local fallback uses only available local Japanese voices.
- Sentence furigana (v0.14.9, D22) downloads its analyzer and dictionary (about 14 MB) from the same origin the first time a sentence with kanji is shown, then reads them from the browser's Cache Storage, also offline and after updates that keep the dictionary. Until then, or offline before the first download, sentences show the readings the library's words account for. Clearing site data removes the copy; the next sentence downloads it again. A host serving Kotoba under a Content Security Policy must allow `'wasm-unsafe-eval'` in `script-src` (the local server does). The dictionary files in `public/furigana/` are generated by `node scripts/furigana-dictionary.mjs` from a pinned, hash-checked release archive and verified with `--check`; a new dictionary version also changes `src/furigana/dictionary.ts` and the reading-accuracy test.
- Apply application updates from **Settings → Application → Apply available update**. Submitted progress and pending synchronization stay in IndexedDB. Finish any unsubmitted answer before accepting a reload.

Official references: [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [Edge authentication](https://supabase.com/docs/guides/functions/auth), [Azure limits](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/speech-services-quotas-and-limits), [GitHub Pages availability](https://docs.github.com/en/pages/getting-started-with-github-pages).

## Migration order for existing installations

Apply only unapplied files, in filename order, in the existing project. Keep the migration history consistent with the chosen SQL Editor or linked CLI workflow. Check each newer writer barrier before promoting a client that writes the new format. v0.14.0 adds `20261208120000_study_time_generations_v0140.sql` (format 13); it was applied to the production project on 2026-12-08 before the release was promoted. v0.14.2 adds `20261208200000_isolated_practice_v0142.sql` (format 14); it was applied to the production project on 2026-12-08 (history `20261208193048`) before v0.14.2 was promoted. Follow the [format-14 rollout](#format-14-rollout-and-recovery-v0142). v0.14.4 adds `20261209120000_exam_responses_v0144.sql` (format 15); it was applied to the production project on 2026-12-09 (history `20261209203506`) before v0.14.4 was promoted (V95). Follow the [format-15 rollout](#format-15-rollout-and-recovery-v0144). v0.14.7 adds `20261212120000_timed_exams_v0147.sql` (format 16); it was applied to the production project on 2026-12-12 (history `20261212113052`) before v0.14.7 was promoted. Follow the [v0.14.7 release procedure](#v0147-release-procedure). v0.17.7 adds `20261229120000_incremental_history_v0177.sql` (row synchronization, format 16 unchanged); it was applied to the production project on 2026-12-29 (history `20261229200442`), after v0.17.7 was promoted. Follow the [v0.17.7 rollout](#updating-to-v0177-and-the-server-migration).

| SQL file under `supabase/migrations/` | Contract introduced |
| --- | --- |
| `202611290001_mobile_sync.sql` | Owner-scoped mobile synchronization, audio quota and authentication boundary |
| `202611290002_learning_v060.sql` | Format 6 and previous-writer protection |
| `202611300001_progression_v070.sql` | Format 7 and official exams |
| `202612020001_skills_v080.sql` | Format 8 and skill preparation |
| `202612020002_packs_v090.sql` | Format 9, senses and folders |
| `202612020003_word_building_v0100.sql` | Format 10 and saved tile boards |
| `20261203172101_study_time_v0110.sql` | Format 11 and portable study time |
| `20261203185000_progressive_learning_v0120.sql` | Format 12 and progressive groups |
| `20261208120000_study_time_generations_v0140.sql` | Format 13, study-time ledger generations, server-side envelope/row validation, the format-13 writer barrier and owner-private upload receipts (latest 64 per account) |
| `20261208200000_isolated_practice_v0142.sql` | Format 14 (isolated difficult-word practice, D11): `save_learning_snapshot_v14`, one shared save function for formats 13 and 14, and the format-14 writer barrier. No stored row, receipt, grant or policy changes |
| `20261209120000_exam_responses_v0144.sql` | Format 15 (editable official-exam responses, D15): `save_learning_snapshot_v15`, the shared save function accepts formats 13–15, and the format-15 writer barrier. No stored row, receipt, grant or policy changes |
| `20261212120000_timed_exams_v0147.sql` | Format 16, timed exam protection (D20). Adds `save_learning_snapshot_v16`; the shared save function accepts formats 13–16, and the format-16 writer barrier. No stored row, receipt, grant or policy changes |
| `20261229120000_incremental_history_v0177.sql` | Row synchronization (D53): `learning_rows`, `learning_row_heads`, staged upload parts and `pull_/put_/commit_learning_rows_v177`. Accounts move over at their first commit; their snapshot stays frozen and earlier clients are refused |

Verify authenticated access to `public.save_learning_snapshot_v14(bigint,text,text,boolean,uuid,text)`, used from v0.14.2 (its format-13 counterpart `save_learning_snapshot_v13` keeps the same arguments; the payload is JSON text whose SHA-256 binds the receipt), owner-only reads of `public.learning_snapshot_receipts`, RLS and denied anonymous/direct table writes before a production rollout. The first format-13 write uses a full snapshot; from then on every older RPC fails on the server (`Update Kotoba to v0.14.0`, or an explicit version error for older deltas) and v0.13.x clients also stop at download validation. A study-time reset or restore is uploaded as a full snapshot that names the generation it replaces; deltas cannot change it.

Format-13 rollout checklist: (1) download a full backup on every device; (2) apply the migration (server first) and verify the new RPC, grants and that a v0.13.5 client still synchronizes a format-12 account; (3) update every installed device in place; (4) the first v0.14.0 sync adopts format 13 and older builds are then refused. After adoption keep the barrier: if a defect appears, ship a compatible fix rather than rolling the client back, because an older build cannot write format 13. PGRST202/42883 on upload can indicate a missing migration. Preserve pending local edits, apply the missing migration, update all devices in place and retry Sync now. Local databases upgrade to Dexie 14 on open. Correction (A51): Dexie 4 opens a newer local database from an older build, so the local version never stopped an older build on the same device; only the server barrier and download validation do. Earlier backups remain restorable.

### Format-14 rollout and recovery (v0.14.2)

Format 14 protects isolated difficult-word practice (D10) from older clients, which would count it as progress. v0.14.0 and v0.14.1 use format 13 with identical synchronization and backup code. Production stays untouched until the owner approves the implementation. Run every step against the separate test project first. The verification record is V72–V77 in [STABILIZATION.md](STABILIZATION.md#verification-evidence).

**Before:**

1. **Back up every device.** On each device, run **Sync now** until it reports synced. Then download a full backup (format 13). Close every other Kotoba tab and window.
2. **Record the production state (read-only).**
   - The migration list contains `study_time_generations_v0140` and no `isolated_practice_v0142`.
   - Record a fingerprint of the stored libraries:
     `select md5(string_agg(user_id::text||':'||revision||':'||md5(snapshot::text)||':'||updated_at, '|' order by user_id)) from public.learning_snapshots;`
   - Record the receipt count.

**Rollout:**

3. **Server first: apply the migration.** Apply `20261208200000_isolated_practice_v0142.sql` to the production project, by SQL Editor or linked CLI, and keep the history consistent.
4. **Verify the migration.**
   - The fingerprint and receipt count from step 2 are unchanged.
   - Grants match:
     - `public.save_learning_snapshot_v14(bigint,text,text,boolean,uuid,text)` is executable by `authenticated` and not by `anon` or `public`.
     - `kotoba_private.save_learning_snapshot_format` is `SECURITY DEFINER`, executable by `authenticated` only.
   - The security advisors list nothing new.
   - A v0.14.0 device still synchronizes. Format-13 accounts keep working until adoption.
5. **Promote v0.14.2.** Promote to the deployment branch and verify the Pages run at the released SHA.
6. **Update every installed device in place.** Use **Settings → Application → Apply available update**. Then reload or close every other Kotoba tab or window on that device before practicing. An older tab left open keeps running the old code against the same local database (A51). The owner accepted this remaining same-device risk with this procedure (D12); no further local barrier or unlock revalidation exists.
7. **Adopt format 14.**
   - The first v0.14.2 **Sync now** uploads a full format-14 snapshot. The A45 full-upload size limit applies; check the library size first.
   - From then on, every format-13 write fails on the server with “Update Kotoba to v0.14.2 before synchronizing” (code 0A000), and nothing changes.
   - A v0.14.0 or v0.14.1 device shows “Backup validation failed: backup (invalid_union)…” on download and “Remote upload failed (code 0A000)…” on upload. These older builds cannot display the server's text. Its local data stays intact; update it in place.
   - From v0.14.2 on, a device names the required update itself: “Update Kotoba before synchronizing” or “Update Kotoba to open data saved by a newer version”.

**Recovery:**

- **Missing migration.** v0.14.2 reports “Apply the Kotoba v0.14.2 Supabase migration before syncing.” Local edits stay pending. Apply the migration and retry **Sync now**.
- **Revert before any adoption.** If the migration must be withdrawn before any account holds format 14, run `supabase/recovery/revert_isolated_practice_v0142.sql`. It refuses to run once any row is format 14. It restores the v0.14.0 functions verbatim and changes no stored library. Do not promote v0.14.2 afterwards.
- **No revert after adoption.** Once any account holds format 14, never revert the migration and never roll the client back. Ship a compatible fix forward. An older build can neither synchronize the account nor correctly read isolated practice on the same device (A51, D12).
- **An outdated device with unsynchronized edits.** Update it in place without clearing storage. Its first v0.14.2 sync merges by the ordinary three-way comparison, and a genuine conflict keeps both libraries as recovery copies.
- **Backups.** Formats 1–14 restore in v0.14.2; a restored library is uploaded as a full format-14 snapshot. A format-14 backup is refused by v0.14.1 and earlier without changing their data.

### Format-15 rollout and recovery (v0.14.4)

Format 15 protects editable official-exam responses (D15). An older client parses sessions with a schema that drops unknown fields, so it would lose an interrupted exam's draft answers and could finish that exam under the earlier one-answer-at-a-time rules. Follow the [format-14 procedure](#format-14-rollout-and-recovery-v0142) with these substitutions. Applied to production on 2026-12-09 ([v0.14.4 rollout record](STABILIZATION.md#v0144-production-rollout-record)).

- **Before:** the migration list contains `isolated_practice_v0142` and no `exam_responses_v0144`. Back up every device (format 14) and record the fingerprint and receipt count.
- **Server first:** apply `20261209120000_exam_responses_v0144.sql`. Verify the fingerprint and receipt count are unchanged, `public.save_learning_snapshot_v15(bigint,text,text,boolean,uuid,text)` is executable by `authenticated` only, the advisors list nothing new and a v0.14.3 device still synchronizes a format-14 account.
- **Promote v0.14.4**, then update every installed device in place and reload or close other Kotoba tabs.
- **Adopt format 15:** the first v0.14.4 **Sync now** uploads a full format-15 snapshot. From then on every format-13 or format-14 write fails with “Update Kotoba to v0.14.4 before synchronizing” (code 0A000) and changes nothing. A v0.14.2 or v0.14.3 device names the required update itself.
- **Missing migration:** v0.14.4 reports “Apply the Kotoba v0.14.4 Supabase migration before syncing.” Local edits stay pending.
- **Revert before any adoption** with `supabase/recovery/revert_exam_responses_v0144.sql`, which refuses once any row is format 15 and restores the v0.14.2 functions verbatim. **No revert after adoption:** ship a compatible fix forward.
- **Same device (D16):** the server barrier does not stop an older build already loaded on the device (A51). A v0.14.3 tab left open across the update offers Resume exam for an interrupted final exam, shows it one question at a time, scores the questions it answers under its earlier rules and ignores the drafts; its Finish session completes the exam and leaves unscored drafts. v0.14.4 keeps those attempts, can still submit the exam, and its results note drafts an earlier version left unscored. After updating, reload or close every other Kotoba tab before continuing an exam, and never roll the client back.
- **Backups:** formats 1–15 restore in v0.14.4. A format-15 backup is refused by v0.14.3 and earlier without changing their data. Exams interrupted before the update keep their earlier format and rules.

### Updating to v0.14.6 (daily study goal)

v0.14.6 needs no migration and keeps format 15. The daily goal is stored in the synchronized settings, which v0.14.5 does not know (D19, Option A). Until every device runs v0.14.6, a v0.14.5 device that changes any setting, or uploads its whole library, resets the account's goal to the default (on, 20 minutes); study time, progress and every other setting are unaffected. To avoid it:

1. Update every installed device in place (Settings → Application) and reload or close other open Kotoba tabs, ideally on the same day.
2. Check that Settings → Application reads “Kotoba v0.14.6” on each device.
3. Then set the daily goal from the indicator at the top right. If it was reset by a device updated later, set it again; nothing else needs repair.

If the installed app opens to a blank screen, use the same origin and browser profile to open `recover.html` and choose **Update application files**. Reopen the existing app and check Settings → Application. The recovery path refreshes app files while preserving local learning data. Historical upgrade evidence is available at Git revision `3c66075:VERIFICATION.md`.

### Updating to v0.16.5 (word exclusion and familiarity credit)

v0.16.5 needs no migration and keeps format 16. Exclusions and familiarity credit are synchronized `metadata` rows (D38, D39), which every earlier version keeps unchanged, so no device can lose them. An excluded word is already outside its pack on an older device (the exclusion removes the pack membership); an older device does not list it under Show excluded, and if it adds the word to that pack again the word is simply back in practice. An older device shows progress without the familiarity credit and still offers Partially familiar in introductions. Update every installed device in place (Settings → Application) and check that each reads “Kotoba v0.16.5”. Recovery copies stored by earlier versions are measured again once on first use; nothing is removed except copies of the very same library.

### Updating to v0.16.4 (questions per pack session)

v0.16.4 needs no migration and keeps format 16. A pack's **Questions per session** is stored in that pack's synchronized preferences, which v0.16.3 and earlier do not know (D34 option A, the D19 pattern). Until every device runs v0.16.4, an older device that changes that pack's Pack settings, or uploads its whole library, resets the pack's count to 10 on every device; progress and every other preference are unaffected. Update every installed device in place (Settings → Application), reload or close other Kotoba tabs, check that each reads “Kotoba v0.16.4”, then choose the count; if a device updated later reset it, choose it again.

### Updating to v0.17.0

v0.17.0 needs no migration and keeps format 16 and the Dexie version. Update every device in place, reload or close other Kotoba tabs, then choose Sync now on each. A v0.16.9 device keeps synchronizing, with two limits: it shows the earlier whole-version conflict when both devices changed, and it still reads and writes the account's theme and shortcuts, which v0.17.0 devices ignore. A tab still open on v0.16.9 cannot be made read-only; that protection starts with v0.17.0 tabs. Pack files with word notes, Hide note choices or separate same-form entries use pack version 2, which v0.16.9 refuses without changing anything.

### Updating to v0.17.1

v0.17.1 needs no migration and keeps format 16, the Dexie version and the synchronization protocol. Update every device in place and reload or close other Kotoba tabs. Until then a v0.17.0 device keeps synchronizing, with three limits: it does not check for another device's progress before saving an answer, it does not offer automatic sentence choices (a saved question with them still works there), and it drops the activity name and starting difficult count of sessions it rewrites. Shortcuts stay on each device. If Quick practice still shows 12 questions, that count was saved with other choices: Practice → Preferences → 10 → Save as Quick default.

### Updating to v0.17.2

v0.17.2 needs no migration and keeps format 16, the Dexie version and the synchronization protocol. Update every device in place and reload or close other Kotoba tabs. A v0.17.1 device keeps synchronizing; it still plans difficult-word practice the earlier way and drops the optional `recovery` field of sessions it rewrites, which v0.17.2 restores at the next question. A difficult-word practice in progress is kept: its answered questions stay, and pending questions that could not recover anything are replaced at the next one.

### Updating to v0.17.3

v0.17.3 needs no migration and keeps format 16, the Dexie version and the synchronization protocol. Update every device in place and reload or close other Kotoba tabs. A v0.17.2 device keeps every new record, with these limits until it is updated: it still lists Recalling the Japanese and dismissed reasons as difficult, records Word building without the recovery mark (such answers count as building only), drops pending sentence questions of a difficult-word practice at its next question, and asks which version to keep if the same reason was dismissed separately on both devices.

### Updating to v0.17.7 and the server migration

**Production uses rows since 2026-12-29.** After the client release and separate approval, `supabase/migrations/20261229120000_incremental_history_v0177.sql` was applied once to the production project (history `20261229200442`), and the owner's account moved over. Never apply the file again there. From now on every device needs v0.17.7 or later: an older app is refused with "Update Kotoba" and keeps its data. Do not promote an older client while the row service is in place. The steps below remain the procedure for any other existing project; a new project gets rows with the ordinary migrations. No build flag is needed. The v0.17.0 draft and its rollback are superseded. The separate private-access change stays held.

1. Before updating, sync and reconcile every device, including offline ones. Record app versions, account revision and counts. Download and test a full format-16 backup from each device in an isolated profile. Retain the files securely and verify a restorable server backup. A pack, a conflict extract and a frozen legacy account snapshot cannot replace these backups. Stop if backups cannot be verified.
2. After approval to release the client, update every browser and installed PWA in place, reload or close old tabs and verify the About version on each device. Opening the app adds Dexie stores at version 15. Check settings, counts, session resume and normal snapshot synchronization before considering hosted SQL. Keep stale devices offline.
3. **Device rollback** is a separate operation. A v0.17.6 writer sees the upgraded database as newer and refuses writes. Keep the profile intact. Return to the compatible v15 build or a forward fix and verify counts, active session and unsent answers. If an earlier app is essential, test a pre-upgrade backup in a separate clean profile with synchronization disconnected. Reconcile all later work before any rebind. Never lower the IndexedDB version, clear storage, restore an extract or use a server revert to try to downgrade a device.

#### Hosted row rollout, only with explicit owner approval

**Rehearsed on 2026-12-29** on the non-production test project (free plan, PostgreSQL 17) with `src/sync/rowHosted.test.ts`: every scenario below except Undo, sign-out and reset, which are covered locally. Realistic libraries, ten answers per word with their sessions:

| Words / answers | Library | First upload | of which commit | New device download | One later change | Rollback of all accounts |
| --- | --- | --- | --- | --- | --- | --- |
| 1,000 / 10,000 | 10 MB | 14 s | 2.6 s | 6.6 s | 0.3 s | 7 s |
| 4,000 / 40,000 | 40 MB | 33 s | 11 s | 21 s | 0.2 s | over 1 min (measured with 110,000 small rows) |
| 10,000 / 100,000 | 101 MB | 101 s | 25 s | 63 s | 1.2 s | not possible above 48 MiB |

The commit time grows with the library and has 55 s, so an adoption far above 100 MB is untested. The database used about 1.1 to 1.2 times the library. A tool that sends the rollback may report a timeout while the transaction continues: check whether `public.learning_rows` still exists before repeating it.

1. Rehearse on an authorized disposable project with the production migration set, two test identities and two devices. Apply the pending file inside one explicit transaction (`BEGIN`, complete file, `COMMIT`, roll back on error). Confirm schema cache refresh and authenticated RPC access. Check anonymous and direct table denials, cross-owner isolation, legacy writer rejection, lost response replay, concurrent revision conflicts, resumed parts, offline edits, Undo, sign-out, reset generation and equality against independent backups. Measure commit latency under actual role, gateway and function timeouts, including the 55 s function setting, maximum body size, CPU, peak database use and egress. Rehearse the server revert and a return to row mode. Stop on any mismatch, permission failure or insufficient headroom.
2. Verify the approved SQL revision and tested backups again, pause writes and confirm all device updates. Apply the same transaction once. Compare snapshot and receipt counts and permissions. This changes capability for the whole project. There is no per-user rollout switch. Keep all but the first device closed during initial checks.
3. A missing pull RPC (`PGRST202` or `42883`) keeps snapshot mode for up to ten minutes or until restart. A new empty account can start directly with rows. An existing account first completes a clean snapshot sync. On adoption the full library is committed as rows and the old snapshot is frozen. A refused adoption may pause further attempts for six hours. Check the head, counts and readback after adoption, then open the other devices individually. Verify the same learning records and active question from each. Monitor failures, free space and request latency before resuming study.
4. **Server rollback** requires another write pause, verified fresh backups and approval. Run `supabase/recovery/revert_incremental_history_v0177.sql` in one explicit transaction. It locks the tables, reconstructs the current account data, advances each adopted revision once and removes the row protocol. It refuses if any reconstructed JSON exceeds 48 MiB. On error roll back the transaction, retain the row service and fix forward. Never substitute the frozen snapshot. Verify the new revisions, format-16 data and receipt consistency, reload v0.17.7 clients and reconcile one at a time. Device databases stay at version 15.

#### Capacity planning

The 192 MiB ceiling counts 201,326,592 bytes of live row JSON rendered as PostgreSQL text. It excludes keys, indexes, TOAST overhead or compression, deleted row markers, old snapshots, receipts, pending parts, dead tuples and other accounts. Inline changes target 1 MiB or less. Larger changes use roughly 2 MiB parts with an 8 MiB server limit per part and up to 256 parts. Uploads share a separate 256 MiB logical staging ceiling per owner across devices. A later upload prunes other abandoned operations older than one day and keeps at most three other recent operations. Completion removes its staged parts. Monitor stale storage even when no new upload arrives.

For planning, check the current Supabase dashboard and plan terms before rollout. At 500 MB database space per free project, two maximum logical libraries are already about 403 MB before overhead. Even one plus maximum staging is about 470 MB before overhead. At 5 GB of uncached egress per organization per billing cycle, about 25 uncompressed full-size downloads would consume that amount before request overhead or other traffic. Uploads also consume network time and storage. Incremental pulls help regular practice, while adoption, new devices, recovery and large imports remain expensive. Measure `pg_database_size(current_database())`, `pg_total_relation_size` on snapshots, rows, heads, upload parts and receipts, and actual egress during rehearsal. These calculations are planning estimates, never a supported account count or a guarantee of effective capacity.

Local constraints remain independent. A full backup holds up to 512 MiB of JSON (128 MiB where the browser cannot compress), and automatic sync recovery holds up to eight copies or 256 MiB per owner. Above 48 MiB row conflicts may save only involved records. Downloads labeled **Partial history, for review only** use `kotoba-sync-extract` and cannot be restored as a library. Plan recovery and headroom before allowing libraries to approach any of these limits.

### Held server work (never applied by a release)

`supabase/pending` is outside `supabase/migrations`. Ordinary migration runs leave it alone.

- **Private access** (`20261222130000_private_access_v0170.sql`): apply the SQL, add the owner to `kotoba_private.account_owners`, register `public.require_invitation` as the Before User Created hook, point the email templates at `?account=recovery|signup&token_hash=…`, and only then build with `VITE_KOTOBA_ACCOUNT_ACCESS=1` and consider sign-ups.

### Updating to v0.18.1

From v0.18.0 there is no migration or service configuration change. Device database and backup versions remain 16. Use the normal in-place update after approval. Use npm scripts for development and production builds so the pinned [dictionary](docs/licensing.md#jmdict) is generated. Publish the entire build including the versioned JSON directory. Each device fetches dictionary parts on demand.

### Updating to v0.18.0

No SQL, secret or hosted configuration change. Backup format 16 and the synchronization protocol stay. **Local storage upgrades to IndexedDB version 16**, which adds device-only stores and rewrites no learning record.

1. In v0.17.7 synchronize every device and download a backup on each. Keep these `.json` files: they are the way back.
2. Update every device before writing prompt hints or choosing a question count for a learned pack. An older version drops both when it writes that word or pack.
3. The first start rebuilds saved history once. Expect a few seconds with a large library. Finished sessions are rewritten in idle time afterwards so that each word and sentence is stored once.
4. Backups are now `.json.gz`. v0.17.7 cannot open them; any gzip program turns one back into the `.json` file v0.17.7 reads, up to its 128 MiB limit.
5. Before a release, `node scripts/verify-library.mjs <v0.17.7 checkout> <backup.json>` rehearses all of this with one real library in a throwaway browser profile and prints only counts, times and differences.
6. **Rollback on a device.** An older build next to the upgraded database is read-only and does not understand the stored form of an ongoing session. Prefer a corrected forward release. Otherwise synchronize, remove Kotoba's data on that device, open the older version and sign in or restore the file from step 1. The account needs no rollback.

### Prompt hints (v0.18.0)

No SQL, hosted configuration, IndexedDB version or backup format change. A prompt hint is an optional field of a meaning. Backups, synchronization and spreadsheets carry it. An earlier version ignores it and drops it when it saves that word or uploads a full snapshot, so update every device before writing hints. A pack or ZIP is written as version 4 only when it holds a hint; v0.17.7 refuses such a file before any change and asks for an update. Files without hints stay readable by the versions that read them before. Correcting an earlier export never removes a hint added since unless the file changes that same meaning, which asks first.

### Updating to v0.16.9 (Hide note choices)

v0.16.9 needs no migration and keeps format 16. A Hide note choice is an optional field of the word (`notesHidden`) or sentence (`explanationHidden`); synchronization and backups carry it unchanged. A version before v0.16.9 ignores it (it shows or filters notes as before) and drops it if it saves that word or sentence or uploads a full snapshot, which returns that note to its earlier outcome. Update every installed device in place (Settings → About Kotoba), reload or close other Kotoba tabs and check that each reads “Kotoba v0.16.9” before changing Hide note; a choice dropped by an older device can simply be set again.

### Updating to v0.16.7 (word-level accepted answers)

v0.16.7 needs no migration and keeps format 16. A word's other accepted answers are stored as one more entry of its meaning details (`word-answers`, D41), which every version keeps when it synchronizes, backs up or restores. Versions before v0.16.7 do not accept those answers when grading Type the meaning, and their word editor or Accept & save alternative drops them when it saves that word. Update every installed device in place (Settings → About Kotoba), reload or close other Kotoba tabs and check that each reads “Kotoba v0.16.7” before adding accepted answers; an answer dropped by an older device can be added again. Answers stored with a meaning by earlier versions are unaffected.

### v0.14.7 release procedure

An older format-15 build strips timing when parsing a session and can submit without checking expiry. A device-local clock would also be lost on restore or device transfer. Format 16 therefore requires a full first upload and refuses older writers after adoption. A schema version alone cannot exclude old tabs (A51).

1. Verify the migration, guarded revert and hosted suite on the isolated test project (done: V110, V115, V116). Production was authorized and migrated on 2026-12-12 ([rollout record](STABILIZATION.md#v0147-production-rollout-record)). Back up each device, resolve conflicts, finish pending sync and close all tabs.
2. After release approval, apply the server migration before publishing the client. Check the existing snapshot and receipt fingerprints and authenticated grants. No stored library is rewritten. Older clients can still write their own formats before adoption.
3. Update all devices in place before studying. Reload or close every old tab, including installed PWAs. Sync one device first, then the others. Never run a stale build against the same local database (D12/D16). A stale tab can still bypass timing locally. Do not clear site data.
4. Only before any format-16 adoption, `supabase/recovery/revert_timed_exams_v0147.sql` in one transaction restores the v0.14.4 server functions and removes the new RPCs. The guard refuses once any account uses format 16. After adoption fix forward only.

### v0.17.4

No new SQL, credentials, storage migration or hosted feature flag. Keep incremental history disabled under its existing deployment conditions. Update clients together after verification. An older client can strip optional fields when saving a session or settings and interprets customized grants as the original fixed credit. Close outdated tabs before changing Already familiar choices. Timestamp-only grants retain their original meaning. Folder pickers require directory support. Multiple files and the destination selector remain available without that API.

### Updating to v0.17.6

No SQL, secrets, hosted configuration, database version or format change. Sync each device and download a full backup first, then update every device. v0.17.5 and v0.17.6 can share an account; an older tab keeps the earlier behavior until it reloads. Going back to v0.17.5 needs no conversion: the extra device record it leaves behind is ignored. Whole-library uploads keep their existing 48 MiB limit, about 5,000 words with 30,000 to 40,000 answers. Only the held incremental history sync removes it.

To measure a slow device, open Settings → About Kotoba → Report a problem → **Measure speed**, practice as usual, then return there and choose **Download report**.

### Updating to v0.17.5

No SQL, secrets, database version or manual data conversion changes. Before updating, sync each device and download a full backup. Close older tabs and update all devices before saving new sense-specific Japanese alternatives or manually accepting equivalents. Older clients may strip the new optional fields on write. Historical grants, explicit preferences and earlier attempts are preserved. Previously stored Include previously introduced words values remain as saved. Turn it off in Pack settings for older packs where desired. See [safe sentence enrichment](examples/KOTOBA-PACK-FORMAT.md#add-sentences-to-words-you-already-study).
