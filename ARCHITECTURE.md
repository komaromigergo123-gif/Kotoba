# Architecture · v0.2.1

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

Version 1 tables remain: words, packs, examples, sessions, attempts, settings, metadata. Version 2 adds [vocabularyId+sessionId] and [sessionId+questionId+vocabularyId] attempt indexes and validates stored configurations in place. Matching retry detection uses the latter index instead of scanning a whole session. Version 3 migrates only settings: the legacy furigana flag no longer enables ordinary readings; missing readingDisplay becomes introductions, and Japanese input defaults to enabled for each answer category. Migrations never clear tables or change IDs, timestamps, question snapshots or historical attempt outcomes. Legacy/backup configurations without readingDisplay use introductions at runtime; the old boolean is retained for schema compatibility.

New fields are optional in Zod so v0.1 words, sentences, settings, sessions, questions and attempts remain valid. Missing provenance is not retrospectively invented. Historical skill mapping happens when calculating metrics rather than rewriting history.

Words have stable IDs, primary/alternate readings, multiple accepted meanings/Japanese variants, part of speech, JLPT, tags, notes, source, archive flag, timestamps and many-to-many pack membership. Deleting a pack removes membership only. Deleting a referenced word archives it, retaining attempts, sentence references and interrupted-session snapshots.

Examples retain legacy id/japanese/translation/vocabularyIds/segments/tiles. New contextual fields are targetVocabularyId, targetSurface, contextMeanings, distractors and explanation. An authored target must be a referenced word and its surface must occur in the sentence. Segments must reconstruct the complete sentence exactly. Completion requires one target blank with explicit nonempty accepted answers. Authored distractors must be distinct under kana folding and cannot overlap accepted blank answers. No segmentation, conjugation, target selection or grammar is inferred.

Questions clone target words, expected answers, choices and available authored example. They add phase (initial/corrective/introduction/followup), retryOf and equivalents when applicable. Attempts retain the original prompt/expected/answer/outcome, original automatic result, hint/reveal, duration, timestamp and selected incorrect alternative. New attempts also record phase, optional self-assessment, self-reported familiarity and equivalent-answer provenance. Session mental-reveal state and per-question/word reading-reveal keys persist independently from submission. Attempts add optional readingAssisted, contextualVariant and targetReading snapshots. New mental outcomes are self-assessed and introductions are studied; old revealed records remain unchanged and are labeled through their assessment metadata. Session revision and expected question IDs reject stale submissions.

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

The eligible vocabulary pool honors archives, explicit IDs, packs, selection mode and optional weak dimension. Unpracticed means no history. Weak means at least two recent difficulties and over 25% difficulty evidence. Difficulties include incorrect checked answers, explicit reveals, skips, assisted answers and partial/unknown self-assessments. Initial eligible checked answers, self-assessments and difficulties form the difficulty denominator; successful retries/follow-ups do not dilute it. Untested weak dimensions remain eligible; dimensions at or above 75% independent accuracy are excluded unless that same dimension still has repeated difficulty evidence.

A seeded weighted shuffle forms a queue of unique IDs, using -log(U)/weight priority. Mixed weights are 3 for weak entries, 2 for unpracticed entries and 1 otherwise. Random uses uniform weight. Weights influence order, not duplicate frequency within a coverage cycle. Generation consumes coverage before reshuffling; subsequent unlimited batches reconstruct the unfinished cycle from persisted questions. Eligibility uses short-circuit comparisons instead of building every distractor pool for every word. Unavailable exercises are skipped when another selected exercise is usable; entirely unusable selections receive an eligibility error.

Adaptive selection considers the target's recorded evidence. No evidence starts with introduction. A learner's familiarity indication or known self-assessment permits retrieval; otherwise recognition can establish familiarity. Familiar targets prefer weak/untested retrieval dimensions. Objective-specific tie order is:

- Comprehension: meaning, context meaning, reading, contextual completion, production.
- Production: production, contextual completion, reading, meaning, context meaning.
- Balanced: meaning, production, reading, context meaning, contextual completion.

Adaptive mode supplies its supported exercise set; manual mode honors selected exercises. Success in a strong dimension lowers its priority relative to weaker dimensions. Unpresented single-target adaptive questions are reconsidered against current saved evidence at advancement; presented snapshots remain immutable. Explicit weak-skill requests take priority. Defaults are transparent engineering hypotheses, not a validated memory model.

Introduction follow-ups have a separate followup phase and may occur after the configured gap using recognition or retrieval if the learner reported familiarity. Incorrect/revealed answers and low self-assessments may insert a corrective retry after the gap, bounded by the per-word retry budget. Defaults: three intervening questions, one corrective follow-up. Retries require room before the end of the planned batch, preventing padding with immediate identical repeats. Contextual retries use another eligible authored sentence when available, preserving the failed skill and context variant; choice retries rotate answer positions. Inserted questions increase planned progress. Corrective success does not become independent evidence. Matching errors are retried within the round in practice and their repeated attempts are explicitly corrective; exams resolve each target after one submission.

The controller saves attempt, feedback, question insertions and resolved progress in one transaction. Matching, mental ratings and introductions also advance in that same transaction. Matching keeps no ordinary feedback screen: local incorrect feedback expires after 450 ms without blocking the next pair, correct pairs remain resolved, and the final pair advances automatically. Deferred matching tracks chosen English IDs separately from correctness and uses identical neutral Saved styling and progression for correct/incorrect pairs. A submission is rejected if feedback exists or the target is already resolved, preventing duplicates. Advancing is transactional. Persisted hints, mental/reading reveals and matching progress survive reload. Explicit feedback IDs guard advancement. Quick Practice settings change only through an explicit save; temporary sessions never persist config overrides. Unlimited sessions finish if weak/unpracticed filtering exhausts the pool; those batches cap at the eligible pool size before rechecking selection. New batches use the same weights and coverage rules. Tiny adaptive pools do not repeat introduction cards within a batch and vary adjacent exercises when alternatives are eligible. Finishing is voluntary and immediate. Navigation abandonment retains history; browser reload resumes.

## Exams and assessment

Configurations add objective, adaptive/manual choice, practice/exam/assessment mode, immediate/deferred feedback, auto-advance interval, retry gap/budget and optional weak dimension. Old configurations remain valid.

Custom exams use selected packs/IDs, exercises, counts, objectives and furigana policy. They do not insert corrective retries. Deferred rendering hides feedback, correctness coloring, solutions and matching answer-link resolution; hints/reveals are unavailable. Assessment additionally forces distinct vocabulary, finite length, no furigana and no pre-submission assistance. Requested counts cap at the eligible distinct pool. The recall preset selects objective-appropriate typing/reading exercises; recognition can be explicitly selected and remains separately reported.

Results show eligible independent accuracy, separate recognition/recall, corrective and assisted performance, full/partial/unknown self-assessment, sample sizes and immutable answer review. Missed-word practice includes incorrect answers, skips/reveals, assistance and partial/unknown mental recall, excludes valid equivalents, covers every selected ID and prefers its originally failed exercise. Matching failures use recognition; unavailable authored exercises fall back to appropriate typing. Temporary missed practice resets exam restrictions without overwriting defaults.

## Analytics rules

Attempt history is authoritative. No due dates, stored mastery caches, time decay, daily queues or progression systems exist. Historical recall maps only ja-en-type to meaning and en-ja-type to production; unresolved legacy context remains legacy/unknown rather than claiming a new tested dimension.

Independent eligibility (centralized in eligibleIndependent) requires an initial checked correct/incorrect outcome, no hint/reveal/reading assistance, no self-assessment or familiarity, no equivalent, and no corrective/introduction/followup phase. Both eligible successes and failures enter the denominator. Independent accuracy = eligible correct / eligible checked; null means Not assessed. Recognition uses only its dimension; recall uses the other mapped dimensions. Corrective success counts unassisted, non-equivalent checked corrective answers separately. Assisted performance counts checked answers with hint/reading assistance. Skips, explicit reveals, introductions, manual overrides and equivalents are separate counts.

Self-assessment uses existing assessment metadata ahead of legacy result/reveal flags: full recall = knew / assessed, partial = partial / assessed, unknown = did-not-know / assessed. No fractional credit or fabricated automatic result is assigned. Mental-only sessions have no objective accuracy. Historical self-assessments, including legacy revealed records, share these metrics across results, Home, History, vocabulary details and charts. Known does not schedule corrective retries; partial/unknown may schedule delayed follow-up within the same retry budget.

Reading policy is hidden/introductions/always. The default is introductions, never the legacy boolean. canShowReading and automaticReading prohibit answer-revealing readings, assessments and deferred exams; matching never auto-displays readings. Reading recall and Japanese production/completion cannot request them. Alt+R and Show reading persist the current question/word key; submission records readingAssisted and excludes it from independent evidence. Post-submission feedback still includes readings.

JapaneseInput delegates transliteration to locally bundled WanaKana toKana with IMEMode for pending syllables, transforming only romaji spans and retaining Japanese text, spaces and punctuation. Selection offsets are restored after controlled updates. Conversion is bypassed during native IME composition. Final submission converts pending romaji with IMEMode disabled. Separate persisted production/reading/completion toggles default on; English answers have no conversion. Kanji requirements remain governed by explicit accepted forms/acceptKana.

Sentence completion snapshots translation or japanese-only variant. Authored translations render normally for completion, never as assistance, and remain hidden for context-meaning. Japanese-only generation requires explicit sentence japaneseOnly author approval (optional XLSX japanese_only = true/false); no linguistic disambiguation is inferred. Historical snapshots lacking a variant use translation for completion rendering without rewriting the snapshot.

Each word/dimension uses its most recent 20 attempts sorted by timestamp, without an age cutoff. Untested dimensions have no accuracy. Learning status is centralized:

| Status      | Rule                                                                                                                                                                                                                                                                               |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unpracticed | No recorded attempts/exposures                                                                                                                                                                                                                                                     |
| Struggling  | At least two recent difficulties and over 50% difficulty evidence                                                                                                                                                                                                                  |
| Strong      | At least 12 distinct independent skill/session successes, six independent meaning/production/contextual recall successes, recall success in at least three sessions, two successful dimensions, and at least 85% overall and recall accuracy, with at most 15% difficulty evidence |
| Familiar    | At least five eligible initial checked attempts and 75% independent accuracy, with at most 25% difficulty evidence, unless Strong                                                                                                                                                  |
| Learning    | Other practiced entries                                                                                                                                                                                                                                                            |

Within one word, each skill/session pair contributes at most one observation toward the 12 required for Strong. Recognition alone, self-assessment and corrective retries cannot establish Strong. The difficulty guard includes each dimension's last 20 non-introduction objective records and the last 20 self-assessments; skips/reveals cannot promote a word by shrinking accuracy denominators. Reading stays separate from meaning/production recall. These statuses describe observed evidence, not scientifically validated probabilities. Confusion tracking groups repeated incorrect selected alternatives by target/alternative ID and reports pairs with at least two occurrences.

## Transactional transfer and backup

Vocabulary columns and CSV protection remain compatible with v0.1. XLSX adds optional contextual sentence columns; existing workbooks remain readable. The template and examples/CONTEXT-PACK-GUIDE.md document the exact contract. Sentences-only XLSX permits an empty Vocabulary sheet. Files are limited to 10 MB/10,000 rows per worksheet and formulas are rejected. Imported content is always text.

Preview indexes existing IDs and written-form/reading signatures; signature matches only suggest duplicate candidates. Explicit update resolution constructs an incoming-to-retained ID map. Commit remaps both sentence reference fields, validates schemas/reference closure and duplicate destinations/IDs, creates packs, writes words and sentences in one transaction. Unknown skipped references or any invalid sentence roll back all changes. Word IDs and attempt history remain stable.

Full backups now export format kotoba/version 2 and accept version 1 or 2. Validation checks entities, uniqueness and pack/word/session/question/attempt references before confirmation; restore replaces all tables atomically. Unsupported versions are rejected. Immutable question/answer snapshots remain intact. Restore UI caps files at 50 MB.

## Performance and limits

The reproducible synthetic benchmark in src/performance.test.ts uses 5,000 words and 50,000 attempts in memory, never normal browser storage. It measures pool selection, the grouped-analytics workflow and a 12-question manual generation mix. The large-collection Playwright journey loads explicitly synthetic fixture data in an isolated context and checks bounded rendering, search and statistics. Actual results and measurement limitations are in VERIFICATION.md.

Parsing XLSX and validating backups remain on the main thread. Unlimited session snapshots grow with session length and are not compacted, preserving interrupted sessions/history. No workers or alternate state infrastructure were introduced without evidence. Native IME behavior is covered through composition-event automation, not every Windows IME implementation.

ExcelJS is dynamically imported and bundled locally. Its compatible UUID override remains in place; no breaking dependency downgrade was used. No CDN fonts/assets, network telemetry or runtime downloads are present.
