# Architecture

Kotoba is a browser-only React/strict TypeScript application built with Vite. A small Node static-file launcher serves the compiled files on Windows. There is no backend API. The production server is implemented using Node standard modules, with fixed loopback binding, SPA route fallback, a restrictive content policy, and no runtime dependency downloads.

## Boundaries

| Directory        | Responsibility                                                        |
| ---------------- | --------------------------------------------------------------------- |
| `src/app`        | Navigation, reactive database context, error notifications, themes    |
| `src/components` | Locally owned shadcn-style Button/Dialog primitives and shared UI     |
| `src/domain`     | Zod contracts, normalization, starter content                         |
| `src/db`         | Dexie schema and repository mutations                                 |
| `src/practice`   | Exercise registry, deterministic generation, persistent controller    |
| `src/analytics`  | Pure attempt-based metrics and classification rules                   |
| `src/transfer`   | Spreadsheet parsing/preview/commit, export, backup validation/restore |
| `src/pages`      | Feature screens; no centralized global state library                  |
| `e2e`            | Isolated production-browser journeys                                  |

React context distributes reactive Dexie queries and local preferences. Dexie remains the source of persisted state. Recharts supplies real charts; Papa Parse handles CSV; ExcelJS is loaded dynamically for XLSX. Source assets use system fonts, CSS, SVG, and Lucide, with no remote resources.

## Schema version 1

`KotobaDB` declares Dexie version 1. Future changes must add a new `version(n).stores(...).upgrade(...)` step; never delete or replace the existing database to migrate it.

- **words**: stable ID; written form; primary/alternate readings; accepted meanings and Japanese variants; part of speech, JLPT, notes, source, tags, pack IDs, archive state, creation and modification timestamps.
- **packs**: stable ID, name, description, explicit starter flag. Membership lives on words. Pack deletion removes membership but keeps words and attempts.
- **examples**: ID, Japanese sentence, translation, vocabulary references, explicit segments (`text`, `blank`, `acceptedAnswers`), optional tiles. No grammar or segmentation inference.
- **sessions**: configuration, seed, immutable question snapshots, cursor, resolved matching targets, hint usage, persisted feedback, planned target count, status, start/end timestamps.
- **attempts**: unique ID, session/question/word references, exercise/variant/skill, prompt and expected snapshots, answer, normalized result, original automatic outcome when available, hint/reveal flags, response time, timestamp, selected distractor ID.
- **settings**: theme, furigana, animations, latest session configuration.
- **metadata**: schema-independent application metadata such as first initialization and starter installation.

One word can belong to many packs while keeping one attempt history. Updates preserve IDs and creation timestamps. Word deletion archives any word referenced by attempts, sentences, or session snapshots. Attempts preserve what was asked at the time, even if vocabulary subsequently changes. Manual overrides are labeled `manual`, retain the original automatic outcome, and do not become independent correctness evidence.

## Exercises and sessions

Each exercise registry entry defines ID, display name, description, skill, eligibility, generation, evaluation, and a rendering strategy. The shared view implements `matching`, `choice`, and `typing` renderers. Add an exercise using an existing strategy by adding a registry entry and extending the Zod identifier enum. A genuinely new interaction requires a renderer, while retaining the same session persistence and analytics contracts. Future contextual exercises can use the reserved `context` skill and existing example model.

Questions contain cloned vocabulary and accepted-answer snapshots. English answers use NFKC, case folding, trim, and whitespace collapse; no fuzzy or substring acceptance. Japanese answers preserve meaningful characters, with kana folding only for reading or when the configured Japanese recall policy allows it. Reading never shows furigana. IME composition prevents Enter submission.

Multiple-choice distractors exclude all normalized overlapping accepted meanings. Reverse choices also exclude identical written forms. Matching rounds exclude both types of ambiguity and normally contain six targets, with smaller valid rounds when necessary. A matching round never has fewer than two pairs; incompatible question counts are explained. Target counts define session length. Matching errors add attempts and allow retry; selecting/deselecting cards adds no attempts.

The controller persists the submitted attempt, feedback, and resolved progress in a single transaction. A transaction rejects submissions while feedback already exists, preventing duplicate answer records. Advancing is transactional. Hints persist independently of the current React state. Refresh restores feedback and the current round. Leaving through navigation asks for confirmation and marks a session abandoned; browser reload keeps it resumable. Unlimited sessions generate more seeded batches and can be finished voluntarily.

Random selection uses a seeded PRNG; IDs remain unique UUIDs. Consecutive target selection avoids the last target when alternatives exist. Mixed selection weights repeated-error words 3×, unpracticed words 2×, and other words 1×. Weak selection contains only practiced words with at least two recent errors and below 75% independent accuracy. Archived entries are excluded from new sessions.

## Analytics

Raw attempts are authoritative. No stored mastery caches, elapsed-time decay, due dates, review queues, or streaks exist. Overall independent accuracy is independently correct answers divided by **all** attempts, including retries, skips, reveals, hints, and overrides. Those outcomes are also reported separately; their counters can overlap when a hint precedes an incorrect answer.

Classification uses the most recent **20 attempts per word and skill**, sorted by historical timestamps, without an age cutoff. Rules are centralized in `src/analytics/metrics.ts`:

| Category    | Rule                                                                                                                                               |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unpracticed | No attempts                                                                                                                                        |
| Struggling  | At least two incorrect attempts and independent accuracy below 50%                                                                                 |
| Strong      | At least 12 recent attempts, overall accuracy ≥85%, at least two tested skills, at least six independent recall successes and recall accuracy ≥85% |
| Familiar    | At least five recent attempts and overall accuracy ≥75%, unless Strong                                                                             |
| Learning    | All other practiced words                                                                                                                          |

Untested skills remain unknown. Matching and both choice directions test recognition; both typing directions test recall; kanji reading tests reading. Recognition alone cannot produce Strong. These statuses describe observed performance, not a scientifically validated memory probability.

## Import, export, and backup

Vocabulary columns: `id`, `japanese`, `reading`, `meanings`, `accepted_japanese`, `part_of_speech`, `jlpt`, `tags`, `packs`, `notes`, `source`, plus optional `readings` for alternate kana readings. Lists use JSON string arrays; packs use names. Zod validates domain objects before storage. The preview distinguishes new, changed, unchanged, potentially duplicate, and invalid rows with spreadsheet row numbers. IDs are authoritative; matching written form and reading only produces a duplicate suggestion, never an automatic merge. Users choose skip, create separately, or the exact existing entry to update.

All rows validate before commit. One transaction covers pack creation, vocabulary updates, and optional examples. A failure rolls back the entire import. Exported/reimported IDs retain attempts. Reversible CSV apostrophe escaping protects formula-like values, whitespace-prefixed formulas, and literal leading apostrophes. XLSX imports reject formula cells. Nothing is rendered as HTML.

Sentence columns: `id`, `japanese`, `translation`, `vocabulary_ids`, `segments`, `tiles`. The last three are JSON arrays. An example segment is `{"text":"水","blank":true,"acceptedAnswers":["水","みず"]}`. Vocabulary references are explicit stable IDs.

Backups have `format: "kotoba"`, `version: 1`, export timestamp, and all seven tables. Validation checks all entities, uniqueness, and vocabulary/pack/session/question/attempt references before the confirmation dialog. Restore clears and writes all tables in one transaction. Unsupported versions are rejected rather than guessed.

## Dependency notes

The lockfile pins compatible stable packages. ExcelJS 4.4 uses UUID only for `v4()` in conditional formatting. Its transitive UUID dependency is overridden to the compatible CommonJS-capable 11.x release to remove the older buffer-bounds advisory. The browser ExcelJS bundle is shipped upstream; this app does not invoke UUID buffer APIs or conditional-format rule creation. CSV/XLSX browser round trips are covered in Playwright.
