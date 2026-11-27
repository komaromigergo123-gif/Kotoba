# Kotoba engineering requirements

Kotoba is a local-first, single-user Japanese vocabulary playground. Preserve these requirements in every future change.

## Product invariants

- No spaced repetition (including FSRS/SM-2), due dates, overdue vocabulary, daily queues, required daily tasks, streaks, inactivity penalties, or time-based mastery decay.
- Practice is voluntary and immediately accessible. Historical timestamps support history and analytics only.
- No mandatory accounts, authentication, external AI APIs, local LLMs, paid/cloud services, synchronization, telemetry, or unnecessary network requests.
- No Python, backend API, Docker, Electron, Tauri, server database, or microservices.
- Operate offline after installation while served locally. Fonts and all runtime assets stay local. Preserve the origin `http://127.0.0.1:4173`; fail on occupied ports rather than choosing another.
- Never fabricate vocabulary distractors, attempts, statistics, or simulated persistence. Starter content must remain optional and explicitly identifiable.

## Architecture and data

- React, strict TypeScript, Vite, Tailwind, locally owned shadcn-style UI, Lucide, React Router, Dexie/IndexedDB, Zod, ExcelJS, Papa Parse, Recharts, Vitest, Playwright, npm.
- Keep feature-oriented boundaries in `src/`; keep business logic outside React where practical. Use React state/context rather than adding a global state library without a concrete requirement.
- Preserve stable IDs and history. Pack membership is many-to-many on words. Never merge distinct vocabulary by written form alone.
- Use versioned Dexie migrations and versioned validated full backups. Never clear normal user data during tests or migrations.
- Preserve immutable question and expected-answer snapshots. Attempts are the source of analytics truth. Distinguish automatic correctness, incorrectness, manual overrides, hints, skips, and reveals.
- Recognition (matching and both choice directions), recall (typing), reading, and future context remain independent skills. Untested skills are unknown. Strong status requires ample independent recall evidence. Centralize classification rules and test changes thoroughly.
- No fuzzy/substring English acceptance. Japanese kana folding is policy-controlled. Preserve IME composition safety. Distractors and matching pairs must be unambiguous.
- Submitted attempts and session progress must save atomically. Prevent duplicate submissions and preserve interrupted sessions. A matching target counts as one planned question; retries count as attempts. Never emit a one-pair matching round.
- Sentence segmentation, blanks, accepted answers, and tiles must be explicit, never inferred using unreliable Japanese heuristics.
- Confirm destructive actions. Archive referenced words. Deleting packs never deletes words. Validate imports/backups before mutation and use transactions to prevent partial changes.
- Treat imported content as text. Reject XLSX formula cells and keep CSV protection reversible. Preserve Unicode and multi-value round trips.

## Interface and verification

- Calm dark-first gaming companion style with restrained violet accents, good Japanese system-font fallbacks, generous spacing, responsive sidebar/navigation, accessible labels/focus, keyboard controls, and reduced-motion support.
- No placeholder actions or nonfunctional pages. Show honest empty states and clear denominator/sample-size information.
- Install with `npm.cmd ci` on Windows. Build with `npm.cmd run build`. Normal launch is `Launch Kotoba.cmd` or `npm.cmd start` after building.
- Run focused tests during changes. Run `npm.cmd test`, production build, and relevant Playwright journeys before completion. Browser tests use fresh profiles; never reset the user's normal browser database.
- Playwright uses installed Chrome. Screenshots/console/layout inspection are available through `scripts/inspect-browser.mjs`. Keep `README.md`, `ARCHITECTURE.md`, and verification notes aligned with actual behavior.
- Use npm and retain `package-lock.json`. Do not force breaking dependency downgrades to satisfy audit output; inspect compatibility and test.
- Use conventional readable formatting. Do not put the full application in one file or add broad abstractions speculatively.

See `ARCHITECTURE.md` for schema, exercise extension, import formats, and learning status rules.
