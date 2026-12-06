# Kotoba setup

v0.12.4 uses the existing format-12 synchronization RPC. Hosted installations upgrading from before v0.12.0 still need the [v0.12.0 migration](#upgrading-to-v0120). Local-only installations update in place.

The localhost application remains at http://127.0.0.1:4173. Existing IndexedDB is preserved. Cloud features require the setup below; local practice and manual backups work without it.

## 1. Supabase (Free plan)

1. Create a Free Supabase project. Enable email/password authentication; retain email confirmation. Disable anonymous sign-ins. No service-role key is used by the browser or audio function.
2. Apply the files in `supabase/migrations/` in timestamp order in the project's SQL Editor, or use the CLI migration route below.
3. In Authentication → URL Configuration, set Site URL to `https://komaromigergo123-gif.github.io/Kotoba/` and allow that URL plus `http://127.0.0.1:4173`. Confirm email in the received message, then sign in manually; this application does not consume credentials from URL fragments.
4. Copy the project URL and publishable key (the public legacy anon key also works) from Project Settings → API. Never use a secret/service-role key as frontend configuration.

CLI route, if SQL was not applied through the dashboard:

```powershell
npx.cmd supabase@latest login
npx.cmd supabase@latest link --project-ref YOUR_PROJECT_REF
npx.cmd supabase@latest db push
```

The optional Supabase plugin can also provide project access for a later setup session. It is not required to run Kotoba.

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
3. Pages is configured for GitHub Actions. The public repository is eligible on GitHub Free; no visibility or paid-plan change is needed. Push to `main` or run **Actions → Deploy Kotoba → Run workflow** after changing variables.
4. Open `https://komaromigergo123-gif.github.io/Kotoba/`. A deployment without the variables runs local-only and displays the missing setup in Settings. Hash routes under `/Kotoba/` avoid GitHub Pages deep-link 404s. Do not use the Pages origin to migrate the desktop database: origins have separate storage.

## 4. First desktop upload and phone installation

1. On **localhost**, download a full backup in Settings. Sign in (or create and confirm your email account).
2. Select **Connect device / download existing library** to inspect the server and create a device-local migration recovery copy. If the server is empty, select **Confirm initial library upload**. Kotoba verifies the uploaded revision and content. Your local learning data is retained.
3. On the phone, open the Pages URL online, sign into the same account, and select **Connect device / download existing library**. An empty phone downloads the existing library; it never sends an empty replacement.
4. Android Chrome: menu → Install app. iOS Safari: Share → Add to Home Screen → Open as Web App. Open online once, then practice offline. If iOS creates a separate installed-app profile, sign in and connect inside that app once. No running PC is needed.

Normal use needs no file transfers. Launch, foreground return, reconnection and a 30-second foreground retry check pull revisions. Changed records upload after a 2.5-second debounce; unchanged libraries transfer revision metadata only. Submitted learning state, guided journeys, undo corrections, portable preferences and foreground Study time synchronize. Time-only checkpoints use the existing foreground synchronization cadence. Unsubmitted input and an open unsaved editor are not learning records.

## Recovery and limits

- v0.5.1 shows the failed synchronization stage and safe diagnostic details in Settings. Automatic retries pause after a failure so they cannot hide the error. Use **Sync now** to retry a connected library, or **Confirm initial library upload** to retry an initial upload. Unfinished optional reviews of earlier completed groups are reconciled automatically while preserving learning evidence. Do not enable anonymous authentication to resolve an initial-upload error.

- Independent offline library changes produce a conflict. Time from each device combines by stable record ID. Both conflicting library snapshots are retained locally; **Download recovery copies** exports valid backups. Browser settings may ask permission for multiple downloads. **Use local version** or **Use remote version** explicitly selects a complete library and retains recorded Study time from both versions. Discarded snapshots remain recoverable on that device until explicit logout/site clearing. Recovery copies are account-filtered and are not uploaded.
- Sync requires Web Locks (current Chrome/Safari). It runs while the application is open, not as guaranteed iOS/Android background work. Network or expired-login failures retain local changes. An offline device remains usable with its connected local library; reauthenticate online if required.
- Logout requires synchronized data and confirmation, then clears the connected local library, device handles, recovery copies and audio cache. A library not yet connected remains local. Account switching never silently uploads a previous library. Download backups before clearing browser storage.
- Full backups validate formats 1–12 and write format 12. Device handles, credentials, audio files, sync transport state and local browser voice IDs are excluded. Mobile browsers without directory access retain manual JSON downloads/restores.
- The client caps compact snapshots at 48 MiB; PostgreSQL caps expanded JSON at 64 MiB. Oversized data fails visibly without replacing local data. Existing full-backup imports cap files at 50 MiB. A synthetic complete 5,000-word/50,000-attempt snapshot measured 46,388,457 bytes; content length varies. Supabase's 1,000-row default response cap does not truncate the single private snapshot row. Actual project API/time/egress limits must be checked after configuration; no live-capacity claim is made.
- Neural audio is generated on demand, cached on this device (10,000 recordings / 500 MiB LRU), then played from cache offline. Authored primary readings are spoken for isolated words; sentences remain intact. No pitch-accent guarantee is made. Autoplay can be blocked by mobile browser policy; tap the speaker. Local fallback uses only available local Japanese voices.
- Apply application updates from **Settings → Application → Apply available update**. Submitted progress and pending synchronization stay in IndexedDB. Finish any unsubmitted answer before accepting a reload.

Official references: [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [Edge authentication](https://supabase.com/docs/guides/functions/auth), [Azure limits](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/speech-services-quotas-and-limits), [GitHub Pages availability](https://docs.github.com/en/pages/getting-started-with-github-pages).

## Upgrade existing v0.5.3 installations to v0.6.0

No Azure key, resource, voice, origin, Supabase project, password, account binding or paid tier needs to be recreated.

1. Download a full backup on each device with unsynchronized edits. Preserve the existing installation and browser/site storage.
2. In the existing Supabase project's **SQL Editor**, run the entire repository file **supabase/migrations/202611290002_learning_v060.sql** once, after the existing 202611290001 migration. Alternatively use your already linked Supabase CLI migration workflow with **supabase db push**. This adds the v6 revision RPC, protects new snapshots from older-client writes and exposes only the signed-in owner's audio usage. Existing rows, RLS and quotas are retained. No Edge Function redeployment or new environment variables are needed. This session tests the SQL locally; it does not claim to have deployed it to your project.
3. Desktop: close Kotoba tabs and the existing launcher, run **git pull --ff-only**, **npm.cmd ci**, **npm.cmd run build**, then **Launch Kotoba.cmd**. Use the same **http://127.0.0.1:4173** origin and Chrome profile.
4. Mobile: connect online, close other Kotoba tabs/windows, open Settings, wait for **Apply available update**, accept it and verify **Kotoba v0.6.0**. Reopen Settings if a previous recovery worker's update was already waiting. Reopen the existing installed app. Do not uninstall, sign out or clear site data. The existing v0.5.3 recovery page remains available if startup fails.
5. Update every device before synchronizing new changes. If older devices have pending edits, keep their backups and upgrade in place; do not overwrite or reset their local library. Conflicting offline versions still require the existing explicit recovery choice in Settings. Verify Sync now, resume interrupted learning, and test an already cached speaker offline.

If the SQL migration is missing, upload fails safely with PGRST202/42883 diagnostics; local edits stay pending. Apply the migration and retry Sync now. Once a server snapshot is format 6, v0.5.x clients cannot write to it. Main database version 7 also prevents older tabs reopening the new local database. Format-6 backups require v0.6.0; old backups remain readable.

**Audio storage** shows device-local count/bytes and offers 1/32/100/250/500 MiB limits plus confirmed clearing. The maximum stays 10,000 entries and each recording stays capped at 1 MiB. Browser quota may be smaller than the chosen cap. **Refresh account usage** calls japanese_audio_usage and displays real current-month reservations and account allowance, separately from cached bytes. Existing Azure Free F0 and account/project quotas are unchanged; no bulk synthesis is triggered.

## Generate vocabulary packs in ChatGPT

Set up a dedicated project using the [ChatGPT project instructions](examples/KOTOBA-PACK-PROJECT.md). Import the resulting `.kotoba.json` file from Packs. The [pack format guide](examples/KOTOBA-PACK-FORMAT.md) covers schema, review and duplicate handling.

## Upgrading synchronization to v0.9.0

Back up existing devices in Settings → Data & backups. For hosted synchronization, apply `supabase/migrations/202612020002_packs_v090.sql` after the v0.8.0 migration and upgrade each device to v0.9.0. The resulting RPC stores snapshot format 9 and prevents old clients from overwriting it. Existing snapshots remain readable. Local-only installations upgrade IndexedDB on open and can import backup formats 1–9.

## Updating to v0.9.1

This release uses the v0.9.0 database and synchronization contracts. Open Settings → Application to check for or apply updates. On v0.9.0, use Settings → Appearance for the initial upgrade if needed.


## Upgrading to v0.10.0

1. Download a full backup from Settings → Data & backups on each device with pending changes. Save and exit any active session.
2. For hosted synchronization, open the existing Supabase project. After `202612020002_packs_v090.sql`, run the full [v0.10.0 migration](supabase/migrations/202612020003_word_building_v0100.sql) in the SQL Editor. Alternatively, if the existing project is linked and its migration history is tracked by the CLI, run `npx supabase db push` from the repository root. The migration adds the format-10 writer and prevents older clients from overwriting a format-10 snapshot. Existing snapshots are upgraded on their next write.
3. For GitHub Pages, merge the release commit into `main` after applying the SQL migration. A push to `main` starts the Deploy Kotoba workflow. Retain the existing public configuration variables and wait for the Pages deployment to succeed. Desktop installations can pull the release, run `npm ci` and `npm run build`, then launch with the same Chrome profile at `http://127.0.0.1:4173`.
4. Update every syncing device before resuming synchronization. In the installed PWA, use Settings → Application → Apply available update, verify v0.10.0, and run Sync now if a retry is needed. Resume an interrupted session from its usual entry point.

Local-only installations can skip Supabase. IndexedDB opens at version 11 without rewriting existing records. Backups written by v0.10.0 use format 10. The pronunciation Edge Function uses the existing deployment and settings.


## Upgrading to v0.11.0

1. Save and exit active learning on each device. Download a full backup on devices with pending changes.
2. Run the [Study time migration](supabase/migrations/20261203172101_study_time_v0110.sql) in the existing Supabase project after the v0.10.0 migration. The format-11 writer and legacy write guard install without rewriting existing snapshots. Confirm the new RPC exists and the snapshot table still has RLS before promoting the release to GitHub Pages.
3. Deploy through `main` and update each device in place from Settings → Application. Verify Kotoba v0.11.0. Desktop users can rebuild and launch at the same local origin. Older clients need the update once their account writes format 11.
4. Resume learning and synchronize as usual. Study time begins with v0.11.0. Older backups still restore all learning evidence they contain.

Local-only use requires the app update. Dexie creates its Study time table at database version 12. The backup download and optional account sync include timing records. Existing Azure speech configuration carries forward.

## Upgrading to v0.12.0

Apply `supabase/migrations/20261203185000_progressive_learning_v0120.sql` before promoting the application to `main`. Verify that authenticated users can execute `public.save_learning_snapshot_v12(bigint,jsonb)`, that anonymous users cannot, and that authenticated users still lack direct update privileges on `learning_snapshots`.

The first format-12 write uses a full snapshot. Accounts continue to support format-11 writers until that write. After it, clients must update to v0.12.0 to synchronize. Backups from earlier versions remain restorable. The application upgrades existing IndexedDB libraries to version 13 on open.
