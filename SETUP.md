# Installation, deployment and recovery

For local use run `npm ci`, `npm run build` and `npm start` with Node.js 22.12+ (or Node 24). On Windows use the npm.cmd equivalents and Launch Kotoba.cmd. Keep the same browser profile and http://127.0.0.1:4173. The server fails on an occupied port. Opening a different origin creates a separate library.

Local practice and JSON backups work without cloud configuration. For an existing installation, save unfinished work and back up devices with pending changes before upgrading. Keep site storage, the installed app and the existing account.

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

Normal use needs no file transfers. Launch, foreground return, reconnection and a 30-second foreground retry check pull revisions. Changed records upload after a 2.5-second debounce; unchanged libraries transfer revision metadata only. Submitted learning state, guided journeys, undo corrections, portable preferences and foreground Study time synchronize. Time-only checkpoints use the existing foreground synchronization cadence. Unsubmitted input and an open unsaved editor are not learning records.

## Recovery and limits

- Settings shows the failed synchronization stage and safe diagnostic details in Settings. Automatic retries pause after a failure so they cannot hide the error. Use **Sync now** to retry a connected library, or **Confirm initial library upload** to retry an initial upload. Unfinished optional reviews of earlier completed groups are reconciled automatically while preserving learning evidence. Do not enable anonymous authentication to resolve an initial-upload error.

- Independent offline library changes produce a conflict. Time from each device combines by stable record ID. Both conflicting library snapshots are retained locally; **Download recovery copies** exports valid backups. Browser settings may ask permission for multiple downloads. **Use local version** or **Use remote version** explicitly selects a complete library and retains recorded Study time from both versions. Discarded snapshots remain recoverable on that device. Each distinct library is kept once; the latest local and remote copies (and the copy an open conflict needs) are protected, and **Remove older recovery copies** lists the others before removing them. When 8 distinct copies or 256 MiB are reached, an operation that needs a new copy stops without changing anything and asks you to download and remove older copies. Recovery copies are account-filtered, are not uploaded and are cleared by sign-out.
- Sync requires [Web Locks](ARCHITECTURE.md#browser-support) in the current browser context. It runs while the application is open, not as guaranteed iOS/Android background work. Network or expired-login failures retain local changes. An offline device remains usable with its connected local library; reauthenticate online if required.
- Logout requires synchronized data and confirmation, then clears the connected local library, device handles, recovery copies and audio cache. A library not yet connected remains local. Account switching never silently uploads a previous library. Download backups before clearing browser storage.
- Full backups validate formats 1–13 and write format 13 (format 13 adds the study-time ledger generation). Device handles, credentials, audio files, sync transport state and local browser voice IDs are excluded. Mobile browsers without directory access retain manual JSON downloads/restores.
- The client caps compact snapshots at 48 MiB; PostgreSQL caps expanded JSON at 64 MiB. Oversized data fails visibly without replacing local data. Local full backups use a separate 128 MiB compact-JSON limit for download, folder backup, recovery copies and restore. A synthetic complete 5,000-word/50,000-attempt snapshot measured 46,388,457 bytes; content length varies. Supabase's 1,000-row default response cap does not truncate the single private snapshot row. Measured on a Free-plan project (A45): the default 8 s statement timeout for signed-in requests limits full-snapshot uploads (first upload, format-13 adoption, study-time reset or restore, keeping the local version in a conflict) to roughly 8.6 MB with v0.14.0 and under 8.6 MB with v0.13.5. Deltas and downloads are unaffected. With the timeout raised to 60 s, 26 MB uploads succeeded, while a 43 MB upload restarted the Free database. Check your library size before adoption ([Phase 5 record](docs/phase-5-release.md#actual-request-limits-a45)).
- Neural audio is generated on demand, cached on this device (10,000 recordings / 500 MiB LRU), then played from cache offline. Authored primary readings are spoken for isolated words; sentences remain intact. No pitch-accent guarantee is made. Autoplay can be blocked by mobile browser policy; tap the speaker. Local fallback uses only available local Japanese voices.
- Apply application updates from **Settings → Application → Apply available update**. Submitted progress and pending synchronization stay in IndexedDB. Finish any unsubmitted answer before accepting a reload.

Official references: [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [Edge authentication](https://supabase.com/docs/guides/functions/auth), [Azure limits](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/speech-services-quotas-and-limits), [GitHub Pages availability](https://docs.github.com/en/pages/getting-started-with-github-pages).

## Migration order for existing installations

Apply only unapplied files, in filename order, in the existing project. Keep the migration history consistent with the chosen SQL Editor or linked CLI workflow. Check each newer writer barrier before promoting a client that writes the new format. v0.14.0 adds `20261208120000_study_time_generations_v0140.sql` (format 13); it was applied to the production project on 2026-12-08 before the release was promoted.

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

Verify authenticated access to `public.save_learning_snapshot_v13(bigint,text,text,boolean,uuid,text)` (the payload is JSON text whose SHA-256 binds the receipt), owner-only reads of `public.learning_snapshot_receipts`, RLS and denied anonymous/direct table writes before a production rollout. The first format-13 write uses a full snapshot; from then on every older RPC fails on the server (`Update Kotoba to v0.14.0`, or an explicit version error for older deltas) and v0.13.x clients also stop at download validation. A study-time reset or restore is uploaded as a full snapshot that names the generation it replaces; deltas cannot change it.

Format-13 rollout checklist: (1) download a full backup on every device; (2) apply the migration (server first) and verify the new RPC, grants and that a v0.13.5 client still synchronizes a format-12 account; (3) update every installed device in place; (4) the first v0.14.0 sync adopts format 13 and older builds are then refused. After adoption keep the barrier: if a defect appears, ship a compatible fix rather than rolling the client back, because an older build cannot open Dexie 14 or write format 13. PGRST202/42883 on upload can indicate a missing migration. Preserve pending local edits, apply the missing migration, update all devices in place and retry Sync now. Local databases upgrade to Dexie 14 on open; an older installed build cannot then open the database and must update. Earlier backups remain restorable.

If the installed app opens to a blank screen, use the same origin and browser profile to open `recover.html` and choose **Update application files**. Reopen the existing app and check Settings → Application. The recovery path refreshes app files while preserving local learning data. Historical upgrade evidence is available at Git revision `3c66075:VERIFICATION.md`.
