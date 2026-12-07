# Kotoba architecture

## Runtime and UI

React, strict TypeScript, React Router and Vite serve a local-first PWA. Tailwind, owned shadcn-style UI primitives, Radix Dialog, Lucide and local/system fonts supply the interface. Dexie/IndexedDB, Zod, ExcelJS, Papa Parse, WanaKana and Recharts cover storage, validation, transfer, kana input and charts; Vitest, fake-indexeddb, PGlite and Playwright cover verification. Use npm and the checked-in lockfile; never force breaking downgrades to satisfy audit output. No Python, Docker, Electron, Tauri, separate native app, general-purpose backend API, microservices or global state library without a concrete requirement. Keep feature-oriented boundaries in `src/`, business logic outside React where practical, and conventional readable files rather than one large module. Fonts and runtime assets stay local.

`src/main.tsx` initializes Dexie before mounting the router and account boundary. Localhost uses browser routes and Pages uses hash routes under its repository base. The shell owns navigation, update signals, optional background sync and backups. Vocabulary, Statistics and Settings load lazily. `src/app/context.tsx` subscribes to IndexedDB tables and derives indexed attempt groups and metrics. The session, library and current view have separate owners. Shared controls and theme tokens live in `src/components` and `src/styles.css`.

## Local model and portable boundaries

| Area | Ownership and persistence |
| --- | --- |
| Library | `words` have stable IDs, multiple pack memberships, meanings, readings and tags. Folders contain packs. Examples refer to vocabulary and may contain authored targets, segments and alternatives. Archive, deletion and import resolution are distinct transactional operations. |
| Learning | `sessions` store ordered question snapshots, seed, index, state and origin. `attempts` store immutable observations tied to question, session and vocabulary. `packLearning` stores ordered groups, introductions, preferences and durable unlocks. `undoCheckpoints` and `corrections` support guarded one-step rollback and an audit of invalidated evidence. |
| Study time | `src/study` tracks foreground activity separately, checkpointing stable IDs, local days and activity scopes. Concurrent devices merge by record ID. |
| Portable data | `src/transfer/files.ts` writes format 12 and validates formats 1–12, including referential checks and historical normalization, before a transactional restore. Native packs and CSV/XLSX are content interchange. A full backup also includes learning history, settings and valid interruptions. |
| Device data | Dexie database `kotoba` is version 13. `deviceState` holds local handles, transport and recovery state. Browser credentials, audio blobs, local voice IDs and folder handles stay out of portable backups. The audio cache uses separate storage. |
| Sync | The client compares owner and revision, downloads and validates remote snapshots, builds deltas against a known matching base, and serializes writes. The authenticated format-12 RPC uses owner checks, a revision precondition, transaction protection and legacy-writer barriers. Conflicts preserve both snapshots until an explicit choice. Never upload a library to a different account implicitly. Fingerprints keep acknowledgement equality for unchanged content, so a protocol upgrade alone never invents an offline conflict. |

Use versioned migrations for schema changes; never clear normal user data in tests or migrations. Support at least 5,000 words and 50,000 attempts with grouped/memoized analytics, indexed lookups and bounded table rendering; measure with labeled synthetic fixtures outside user storage and never invent benchmark results. Keep evidence classification, objective weights, knowledge thresholds and audio eligibility centralized and tested. Trace old backups, saved sessions, accounts with older writers, and historical evidence before removing a type. Early formats can still carry retired exercise IDs and group phases. The old weighted preparation module has a live caller in exam unlock compatibility. Preserve historic question boards and expected answers. Official exam sessions store a content fingerprint string (`packContents`): since v0.14.0 it ends with a `sentence-completion-v1` entry for tested sentences; word-only strings from earlier versions remain valid through `currentExamContents` while their words match, and no stored fingerprint is ever rewritten.

## Learning execution

- The exercise registry in `src/practice/exercises.ts` supplies eligibility, generation and presentation metadata. New sessions use the active catalog. Saved questions dispatch by their persisted exercise ID. Generation uses seeded randomness and eligible authored content.
- `src/practice/engine.ts` owns planning, start/resume, submission, advancement and finish. Validate the active question and revision and save the attempt and session state together. Undo uses an explicit checkpoint. Manual acceptance and saving a vocabulary alternative are separate actions.
- `src/guided` owns group lifecycle, recovery, continuation and origin. `src/progression` owns applicable preparation, weights, exam result and historical access. `src/analytics` derives learning and difficulty measures. The owner-approved policy lives in [PRODUCT_SPEC.md](PRODUCT_SPEC.md).
- `src/components/JapaneseInput.tsx` manages composition, selection and WanaKana. Shared shortcut policy respects inputs, IME, dialogs and protected exercises. Pronunciation policy controls eligibility, playback start, assistance persistence and post-answer playback for buttons, autoplay and shortcuts.
- `src/transfer` validates external content, maps identities transactionally, protects CSV formulas and rejects XLSX formulas. Native pack import resolves duplicates against the entire library. `src/backup` validates folder writes and manages retention using its manifest and verified digests.

## Startup and optional services

The static server binds the fixed localhost origin. Workbox precaches the app shell and static assets. Startup diagnostics and the standalone recovery page can refresh app files while preserving learning storage. Updates are prompted and applied on an explicit reload. Offline cache behavior, IndexedDB migration and authenticated sync require separate verification.

Supabase provides optional email/password auth, owner-scoped snapshot access and RPCs. The optional Japanese audio Edge Function validates bearer identity and allowed origins, reserves quota before synthesis and sends escaped text to Azure. Only public Supabase configuration is bundled. Device tests use fake transport, PGlite and muted browser media. [Setup and migration order](SETUP.md) · [Verification workflow](TESTING.md)
