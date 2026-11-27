# Kotoba · 言葉

A local Japanese vocabulary playground for Windows and a modern browser. Practice whenever you feel like it. No accounts, AI services, telemetry, daily tasks, streaks, or spaced repetition.

## First-time installation

Install **Node.js 22.12+** (Node 24 LTS is recommended) and Chrome or Edge. Open a terminal in this folder:

```powershell
npm.cmd ci
```

Internet access is needed to install dependencies. All application assets and fonts are local or supplied by the operating system after installation.

## Normal startup

Double-click **Launch Kotoba.cmd**. It builds the production application, starts the local static-file server, and opens **http://127.0.0.1:4173**. Keep its terminal open; press Ctrl+C to stop it.

Alternatively:

```powershell
npm.cmd run build
npm.cmd start
```

The server binds only to `127.0.0.1`, and fails if port 4173 is occupied. It never silently changes ports. Use this exact URL and the same browser profile: IndexedDB storage belongs to the origin. `localhost` and `127.0.0.1` have different storage. Internet access is unnecessary while running locally. The local server must remain running; this is not an installed PWA.

On first launch, choose **Add starter collection** for 60 explicitly marked everyday, gaming, and software words, or import/add your own words. No learning results are fabricated.

## Included

- Matching pairs, both multiple-choice directions, both typing directions, and kanji reading. Mixed and unlimited sessions, per-pack practice, keyboard controls, IME support, hints, reveals, skips, manual acceptance, and resumable interrupted sessions.
- Search, filters, sorting, word details, create/edit/archive/delete, multiple pack membership, bulk pack assignment, and pack management.
- Transactional CSV/XLSX import with preview and explicit duplicate resolution; exports, downloadable Excel template, and example spreadsheets in `examples/`.
- Actual answer history, session review/results, weak-word practice, separate recognition/recall/reading analytics, and conservative documented learning statuses.
- Dark/light/system themes, reduced motion, storage persistence requests, validated versioned JSON backup/restore, and an explicitly confirmed reset.

## Protecting your data

Use **Settings → Download full backup** regularly. Browser storage is not a filesystem backup. Request persistent browser storage in Settings; the browser may decline. Clearing site data, private browsing, changing browser profiles, or using a different origin changes or removes local data.

Restoring a backup validates it completely, then asks for confirmation before replacing current data in one database transaction. Deleting a pack keeps its words. Deleting a word with history, sentence references, or session snapshots archives it instead.

## Spreadsheet format

Required: `japanese`, `reading`, `meanings`. Optional: `id`, `accepted_japanese`, `part_of_speech`, `jlpt`, `tags`, `packs`, `notes`, `source`, `readings`.

Use **JSON string arrays** for multiple values: `meanings` = `["to eat","eat"]`, `packs` = `["Everyday essentials"]`. `reading` is the primary reading; the optional `readings` column stores alternate readings. Preserve exported IDs to update the same vocabulary entry without losing practice history. Distinct readings or meanings are never automatically merged solely by written form.

XLSX uses `Vocabulary`, `Sentences`, and `Instructions` sheets. Download the template in Vocabulary → Import or Settings. `examples/vocabulary.xlsx` and `examples/vocabulary.csv` are working examples. Sentences support explicit blank segments, accepted answers, vocabulary IDs, translations, and optional tiles; v0.1 displays examples but does not offer contextual exercises. See [ARCHITECTURE.md](ARCHITECTURE.md).

Limits: 10 MB and 10,000 vocabulary rows per import. Invalid rows must be corrected before any changes can be committed. Spreadsheet formula cells are rejected. CSV exports protect formula-like cells and leading apostrophes with a reversible apostrophe prefix. Imported content is rendered only as text.

## Development and verification

```powershell
npm.cmd run dev       # Same fixed origin; stop the production server first
npm.cmd test          # Vitest with isolated fake IndexedDB
npm.cmd run build     # Strict TypeScript + production bundle
npm.cmd run test:e2e  # Installed Chrome; fresh isolated contexts
npm.cmd run examples  # Regenerate the example spreadsheets
```

The Playwright suite starts the production server when needed and can reuse one already running on port 4173. Browser contexts are isolated: it does not reset your regular Chrome profile. Install Google Chrome for the default `channel: 'chrome'`; Edge users can change that setting in `playwright.config.ts` to `msedge`.

Source organization and exercise extension guidance are in [ARCHITECTURE.md](ARCHITECTURE.md). [AGENTS.md](AGENTS.md) preserves the product constraints. [VERIFICATION.md](VERIFICATION.md) records the completed verification and known limits.

## Current limits

- Single-user, single-device browser storage; no synchronization or cloud hosting.
- Full backups are capped at 50 MB in the restore interface. Large XLSX files are parsed in-browser and may briefly block the UI. Table virtualization and a worker-based spreadsheet pipeline are appropriate next improvements for large collections.
- Japanese IME behavior has automated composition-event coverage; testing with your particular native IME is still useful.
- Example sentences are managed through XLSX import; contextual exercises are intentionally outside v0.1.
- shadcn-style Button/Dialog source is owned locally, using Radix, CVA, and Tailwind utilities; application styling uses a small custom token system.

Recommended next milestone: real-use feedback and large-collection performance (pagination/virtualization, spreadsheet workers), followed by richer sentence authoring before any contextual exercises.
