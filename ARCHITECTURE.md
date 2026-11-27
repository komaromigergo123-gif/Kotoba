# Architecture · v0.2.0

Kotoba is a browser-only React/strict TypeScript application built with Vite, served by a small Node static-file launcher. There is no backend API or remote runtime dependency. Binding is fixed to http://127.0.0.1:4173 with strict port handling, SPA fallback and a restrictive content policy.

## Boundaries

| Directory      | Responsibility                                                                                                  |
| -------------- | --------------------------------------------------------------------------------------------------------------- |
| src/app        | Navigation, per-table reactive Dexie queries, memoized grouped metrics, themes and notifications                |
| src/components | Locally owned Button/Dialog/Field primitives                                                                    |
| src/domain     | Version-compatible Zod contracts, normalization, optional curated content                                       |
| src/db         | Versioned Dexie schema and repository mutations                                                                 |
| src/practice   | Exercise registry, weighted coverage selection, adaptive heuristics, shared persistent practice/exam controller |
| src/analytics  | Attempt-based dimensions, provenance, confusion tracking and conservative classification                        |
| src/transfer   | CSV/XLSX preview/duplicate resolution/commit, export and validated backup restore                               |
| src/pages      | Feature screens, sentence authoring, paginated vocabulary/history/results                                       |
| e2e            | Isolated production Chrome journeys, including synthetic large-collection inspection                            |

React state/context remains sufficient. Dexie is persisted truth. Context subscribes to tables independently so session-only updates do not reload vocabulary/history. Attempts are grouped once by word and session; word metrics are memoized by attempt-array identity. Vocabulary sorting/filtering is memoized and renders 50 rows per page. Session history and answer review render 50 rows; sentence management renders 25.

## Database and compatibility

Version 1 tables remain: words, packs, examples, sessions, attempts, settings, metadata. Version 2 adds [vocabularyId+sessionId] and [sessionId+questionId+vocabularyId] attempt indexes and validates stored configurations in place. Matching retry detection uses the latter index instead of scanning a whole session. Migration never clears tables or changes IDs, timestamps, question snapshots or historical attempt outcomes.

New fields are optional in Zod so v0.1 words, sentences, settings, sessions, questions and attempts remain valid. Missing provenance is not retrospectively invented. Historical skill mapping happens when calculating metrics rather than rewriting history.

Words have stable IDs, primary/alternate readings, multiple accepted meanings/Japanese variants, part of speech, JLPT, tags, notes, source, archive flag, timestamps and many-to-many pack membership. Deleting a pack removes membership only. Deleting a referenced word archives it, retaining attempts, sentence references and interrupted-session snapshots.

Examples retain legacy id/japanese/translation/vocabularyIds/segments/tiles. New contextual fields are targetVocabularyId, targetSurface, contextMeanings, distractors and explanation. An authored target must be a referenced word and its surface must occur in the sentence. Segments must reconstruct the complete sentence exactly. Completion requires one target blank with explicit nonempty accepted answers. Authored distractors must be distinct under kana folding and cannot overlap accepted blank answers. No segmentation, conjugation, target selection or grammar is inferred.

Questions clone target words, expected answers, choices and available authored example. They add phase (initial/corrective/introduction), retryOf and equivalents when applicable. Attempts retain the original prompt/expected/answer/outcome, original automatic result, hint/reveal, duration, timestamp and selected incorrect alternative. New attempts also record phase, optional self-assessment, self-reported familiarity and equivalent-answer provenance. Session mental-reveal state persists independently from submission.

## Exercises and answers

Registry entries define ID, labels, skill, eligibility, generation, evaluation and a renderer: matching, choice, typing, mental or introduction. New context exercises use the same engine and persistence path. There is no separate exam engine.

| Exercise                                              | Dimension                |
| ----------------------------------------------------- | ------------------------ |
| matching, ja-en-choice, en-ja-choice, sentence-choice | recognition              |
| ja-en-type, mental                                    | meaning recall           |
| en-ja-type                                            | Japanese production      |
| reading                                               | reading recall           |
| context-meaning                                       | contextual understanding |
| sentence-completion                                   | contextual recall        |

Mental recall reveals before an explicit three-level self-assessment; it never sets automatic correctness. Introduction shows the complete entry and optional example, then records study/familiarity without objective credit. Both are omitted from protected deferred-exam interactions.

English comparison is NFKC/case/whitespace normalization against explicit accepted definitions. There is no fuzzy or substring acceptance. Japanese normalization preserves meaningful characters; kana folding is configured, and reading always folds kana. Kana readings are accepted for Japanese production only when configured. IME composition, keyCode 229 and native isComposing all suppress Enter submission.

Reverse production snapshots include Japanese variants from explicitly stored entries sharing the prompted normalized definition. Responses exclusive to another equivalent entry are accepted but flagged equivalent and are not independent target evidence. No additional attempt is written for the alternative entry. Target-specific accepted forms take precedence if their normalized spelling also appears on an equivalent entry.

Choice/matching exclude normalized overlapping meanings and ambiguous written forms. Distractors always come from actual vocabulary or authored sentence choices. Matching targets count individually toward planned progress; a round never contains fewer than two pairs.

## Selection and adaptive heuristics

The eligible vocabulary pool honors archives, explicit IDs, packs, selection mode and optional weak dimension. Unpracticed means no history. Weak means at least two recent errors and independent accuracy below 75%. Untested weak dimensions are eligible; dimensions at or above 75% are excluded.

A seeded weighted shuffle forms a queue of unique IDs, using -log(U)/weight priority. Mixed weights are 3 for repeated-error entries, 2 for unpracticed entries and 1 otherwise. Random uses uniform weight. Weights influence order, not duplicate frequency within a coverage cycle. Generation consumes coverage before reshuffling; subsequent unlimited batches reconstruct the unfinished cycle from persisted questions. Eligibility uses short-circuit comparisons instead of building every distractor pool for every word. Unavailable exercises are skipped when another selected exercise is usable; entirely unusable selections receive an eligibility error.

Adaptive selection considers the target's recorded evidence. No evidence starts with introduction. A learner's familiarity indication permits retrieval; otherwise recognition can establish familiarity. Familiar targets prefer weak/untested retrieval dimensions. Objective-specific tie order is:

- Comprehension: meaning, context meaning, reading, contextual completion, production.
- Production: production, contextual completion, reading, meaning, context meaning.
- Balanced: meaning, production, reading, context meaning, contextual completion.

Adaptive mode supplies its supported exercise set; manual mode honors selected exercises. Success in a strong dimension lowers its priority relative to weaker dimensions. Defaults are transparent engineering hypotheses, not a validated memory model.

Introduction follow-ups may occur after the configured gap using recognition or retrieval if the learner reported familiarity. Incorrect/revealed answers and low self-assessments may insert a corrective retry after the gap, bounded by the per-word retry budget. Defaults: three intervening questions, one corrective follow-up. Retries require room before the end of the planned batch, preventing padding with immediate identical repeats. Inserted questions increase planned progress. Corrective success does not become independent evidence. Matching errors are retried within the round in practice and their repeated attempts are explicitly corrective; exams resolve each target after one submission.

The controller saves attempt, feedback, question insertions and resolved progress in one transaction. A submission is rejected if feedback exists or the target is already resolved, preventing duplicates. Advancing is transactional. Persisted hints and mental reveals survive reload. Unlimited sessions finish if weak/unpracticed filtering exhausts the pool; those batches cap at the eligible pool size before rechecking selection. New batches use the same weights and coverage rules. Tiny adaptive pools do not repeat introduction cards within a batch and vary adjacent exercises when alternatives are eligible. Finishing is voluntary and immediate. Navigation abandonment retains history; browser reload resumes.

## Exams and assessment

Configurations add objective, adaptive/manual choice, practice/exam/assessment mode, immediate/deferred feedback, auto-advance interval, retry gap/budget and optional weak dimension. Old configurations remain valid.

Custom exams use selected packs/IDs, exercises, counts, objectives and furigana policy. They do not insert corrective retries. Deferred rendering hides feedback, correctness coloring, solutions and matching answer-link resolution; hints/reveals are unavailable. Assessment additionally forces distinct vocabulary, finite length, no furigana and no pre-submission assistance. Requested counts cap at the eligible distinct pool. The recall preset selects objective-appropriate typing/reading exercises; recognition can be explicitly selected and remains separately reported.

Results show independent correctness over all attempts, dimension sample sizes, initial/retry/self-assessment/override counts and immutable answer review. Missed-word practice explicitly selects every missed ID, resets assessment restrictions, and uses meaning recall with a full coverage count.

## Analytics rules

Attempt history is authoritative. No due dates, stored mastery caches, time decay, daily queues or progression systems exist. Historical recall maps only ja-en-type to meaning and en-ja-type to production; unresolved legacy context remains legacy/unknown rather than claiming a new tested dimension.

Independent objectively correct means result correct with no hint/reveal/self-assessment/familiarity/equivalent flag and no corrective/introduction phase. Overall independent accuracy divides independent successes by all attempts; dimension metrics omit introduction exposures. Other outcomes remain counted and separately visible.

Each word/dimension uses its most recent 20 attempts sorted by timestamp, without an age cutoff. Untested dimensions have no accuracy. Learning status is centralized:

| Status      | Rule                                                                                                                                                                                                                                         |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unpracticed | No recorded attempts/exposures                                                                                                                                                                                                               |
| Struggling  | At least two recent incorrect answers and below 50% independent accuracy                                                                                                                                                                     |
| Strong      | At least 12 distinct independent skill/session successes, six independent meaning/production/contextual recall successes, recall success in at least three sessions, two successful dimensions, and at least 85% overall and recall accuracy |
| Familiar    | At least five recent non-introduction attempts and 75% independent accuracy, unless Strong                                                                                                                                                   |
| Learning    | Other practiced entries                                                                                                                                                                                                                      |

Within one word, each skill/session pair contributes at most one observation toward the 12 required for Strong. Recognition, self-assessment and immediate corrective retries cannot establish Strong. Reading stays separate from meaning/production recall. These statuses describe observed evidence, not scientifically validated probabilities. Confusion tracking groups repeated incorrect selected alternatives by target/alternative ID and reports pairs with at least two occurrences.

## Transactional transfer and backup

Vocabulary columns and CSV protection remain compatible with v0.1. XLSX adds optional contextual sentence columns; existing workbooks remain readable. The template and examples/CONTEXT-PACK-GUIDE.md document the exact contract. Sentences-only XLSX permits an empty Vocabulary sheet. Files are limited to 10 MB/10,000 rows per worksheet and formulas are rejected. Imported content is always text.

Preview indexes existing IDs and written-form/reading signatures; signature matches only suggest duplicate candidates. Explicit update resolution constructs an incoming-to-retained ID map. Commit remaps both sentence reference fields, validates schemas/reference closure and duplicate destinations/IDs, creates packs, writes words and sentences in one transaction. Unknown skipped references or any invalid sentence roll back all changes. Word IDs and attempt history remain stable.

Full backups now export format kotoba/version 2 and accept version 1 or 2. Validation checks entities, uniqueness and pack/word/session/question/attempt references before confirmation; restore replaces all tables atomically. Unsupported versions are rejected. Immutable question/answer snapshots remain intact. Restore UI caps files at 50 MB.

## Performance and limits

The reproducible synthetic benchmark in src/performance.test.ts uses 5,000 words and 50,000 attempts in memory, never normal browser storage. It measures pool selection, the grouped-analytics workflow and a 12-question manual generation mix. The large-collection Playwright journey loads explicitly synthetic fixture data in an isolated context and checks bounded rendering, search and statistics. Actual results and measurement limitations are in VERIFICATION.md.

Parsing XLSX and validating backups remain on the main thread. Unlimited session snapshots grow with session length and are not compacted, preserving interrupted sessions/history. No workers or alternate state infrastructure were introduced without evidence. Native IME behavior is covered through composition-event automation, not every Windows IME implementation.

ExcelJS is dynamically imported and bundled locally. Its compatible UUID override remains in place; no breaking dependency downgrade was used. No CDN fonts/assets, network telemetry or runtime downloads are present.
