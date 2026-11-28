# Architecture · v0.3.0

Kotoba is a local-first React/strict TypeScript browser application. Vite builds local assets; a Node static launcher binds only to http://127.0.0.1:4173 and fails on occupied ports. There is no backend API, remote runtime service, authentication, telemetry, language model or scheduling system.

## Boundaries

| Directory      | Responsibility                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------- |
| src/app        | Navigation, independent reactive Dexie tables, memoized grouped metrics                                 |
| src/domain     | Backward-compatible Zod contracts, normalization, optional authored starter content                     |
| src/db         | Dexie versions and transactional repository mutations                                                   |
| src/practice   | Registry/renderers, policy, assessment presets, coverage, shared persistent controller, familiarization |
| src/analytics  | Evidence classification, skill/objective profiles, matched assessment comparisons                       |
| src/components | Owned accessible UI and focused evidence/setup summaries                                                |
| src/pages      | Feature screens and memoized/bounded library search                                                     |
| src/transfer   | Validated CSV/XLSX previews, duplicate remapping, exports, full backups                                 |
| e2e            | Fresh installed-Chrome contexts and explicitly synthetic verification fixtures                          |

React state/context remains sufficient; Dexie is authoritative. Attempts are grouped by word/session once and metrics are memoized by attempt-array identity. Vocabulary/history/review render 50 rows; sentence management renders 25. Reading search indexes are memoized by vocabulary identity. Selection scope uses ID sets rather than nested full-library membership scans.

## Database, identity and compatibility

Dexie version 1 tables: words, packs, examples, sessions, attempts, settings, metadata. Version 2 adds attempt indexes [vocabularyId+sessionId] and [sessionId+questionId+vocabularyId]; version 3 migrates settings to introductions-only readings and per-category kana conversion. Versions never clear normal data or rewrite historical snapshots. v0.3.0 adds optional fields without changing tables/indexes, so no database migration is needed. Missing retrieval preferences retain typed legacy behavior; new default configurations use mixed typed/mental retrieval.

Optional fields: Word.familiarity (familiar/partial/unfamiliar); Question/Attempt.recallDirection (meaning/production/reading); Config.retrieval, mentalDirection, mixedNew, assessmentKind and per-word preferredRecallDirections for temporary missed practice. Existing schemas remain readable. Full backups retain format version 3 and validate versions 1/2/3; use v0.3.0 to retain the new fields when restoring new backups. Old assistance metadata remains missing; it is never invented.

Word IDs represent vocabulary senses. Packs are many-to-many references, never separate copies of progress. Archive/restore changes only archive state/timestamp. Confirmed permanent deletion transactionally removes library entries, removes sentences targeting them or left without references, and detaches other live references. Immutable attempts/question/example snapshots remain, declared through optional session.deletedVocabularyIds. Affected active sessions become abandoned and advance their revision, rejecting stale submissions. Current library/pack counts exclude deleted words; overall historical analytics retain them. History loading never reconstructs library entries. Reimport without an explicit old ID creates a new identity; an explicit stable ID is a deliberate identity link, not a written-form merge.

Familiarity is editable library self-report after viewing complete answers, not an attempt. setFamiliarity writes only words; it never changes checked history, archives words or establishes objective knowledge. Word editing and overwrite preserve it. Full backups preserve it; ordinary vocabulary spreadsheets carry vocabulary content, not learning metadata. Familiarization uses 1/2/3, mouse/touch, skip and clear controls and is optional from packs/selected/filtered vocabulary.

## Exercises, snapshots and input

Registry entries own eligibility, generation, evaluation and rendering: matching, choice, typing, mental, introduction. All practice/exam/assessment sessions share one engine and transaction path.

| Exercises                                             | Dimension                                                 |
| ----------------------------------------------------- | --------------------------------------------------------- |
| matching, ja-en-choice, en-ja-choice, sentence-choice | recognition                                               |
| ja-en-type                                            | meaning recall                                            |
| en-ja-type                                            | Japanese production                                       |
| reading                                               | reading recall                                            |
| context-meaning                                       | contextual understanding                                  |
| sentence-completion                                   | contextual recall                                         |
| mental                                                | meaning/production/reading from immutable recallDirection |
| introduction                                          | study/familiarity, no objective accuracy                  |

Historical mental snapshots without direction are interpreted as meaning, their only former direction. Legacy recall maps ja-en-type to meaning and en-ja-type to production. Unresolved legacy context stays legacy/unknown. Historical outcomes/snapshots are never rewritten.

Mental recall uses a single renderer/controller: Enter/Space reveals, 1/2/3 rates and advances atomically. Production snapshots prompt English and reveal written forms/readings/accepted alternatives; reading snapshots never offer pre-answer readings. Meanings/examples are shown after reveal. Ambiguous production prompts disclose that other stored entries share the definition; spoken responses are never verified automatically. Old mental reveal flags are interpreted using assessment metadata, not as failure.

Reading policy defaults to introductions even if legacy furigana is true. canShowReading prohibits Japanese answers, reading recall, mental production/reading and protected tests. Matching never auto-shows readings. Show reading/Alt+R persists a question/word key; submission records readingAssisted. Feedback includes readings. Separate persisted WanaKana toggles cover production/reading/completion; English never converts. Pending syllables/caret/selection/spaces and native IME composition are preserved; Enter/keyCode 229 cannot submit during composition. Use system IME for kanji.

English acceptance is normalized exact authored alternatives, never fuzzy/substring semantics. Japanese kana folding follows policy; readings always fold kana. Production includes explicitly stored equivalent entries sharing the prompted definition, but equivalent-only answers do not establish correctness for either target. Target-specific forms take precedence. Choice/matching reject overlapping meanings and ambiguous written forms; distractors are actual vocabulary or authored text.

Rejected typing feedback shows submitted/expected answers. Manual acceptance keeps automaticResult incorrect, result manual and immutable expected snapshots. An optional explicitly approved alternative updates word meanings/readings/Japanese variants or the authored context meaning/blank answers transactionally. It cancels the pending retry for that rejection. Context persistence rejects examples changed since generation, rolling back the entire override. No automatically inferred homophone or conjugation is accepted.

## Central selection policy

src/practice/policy.ts owns engineering hypotheses, not a validated memory model. Adaptive practice supplies supported exercises; manual mode honors its exact set. Weak-skill restrictions filter eligibility before selection. Unavailable exercises do not block a usable mixed pool. src/practice/engine.ts exports the same exerciseEligible logic used by setup's eligible-count preview.

| Objective     | Recognition | Meaning | Reading | Context meaning | Production | Completion |
| ------------- | ----------: | ------: | ------: | --------------: | ---------: | ---------: |
| Comprehension |           2 |       6 |       4 |               4 |          0 |          0 |
| Production    |        0.25 |       1 |       3 |             0.5 |          8 |          5 |
| Balanced      |           1 |       5 |       3 |               3 |          5 |          3 |

Sampling is seeded and weighted by skill, not renderer count. Untested dimensions use their objective weight rather than automatically outranking known skills. Repeated difficulty multiplies a skill's weight by 2. Consistent success reduces weight by up to 75%; self-assessed success contributes at most 70% confidence, requires two observations, and excludes assistance/corrective/followup ratings. Self-assessment remains separate from checked knowledge. Familiarity/known responses avoid redundant introductions; unfamiliar vocabulary can use recognition scaffolding. Current saved evidence reconsiders only unseen upcoming adaptive single-target prompts. Presented prompts stay immutable.

Typed/mental/mixed preference transforms eligible meaning/production/reading retrieval only after choosing a skill (mixed uses a seeded 50% draw). Context exercises retain their authored interactions. Manual exercises are never transformed. Missed mental practice preserves the failed direction per word rather than reverting to meaning. Exams do not undergo adaptive interaction conversion, preventing deferred-answer leaks. Explicit weak-skill practice remains within its dimension.

Pool selection honors archives, explicit IDs, packs and voluntary new/unfamiliar/weak/familiar/mixed/all filters. Weak means at least two difficulties and over 25% difficulty evidence; self-ratings participate without becoming objective checks. Reading-assisted successful meaning indicates written recognition difficulty, not incorrect meaning. Initial eligible successes/failures and difficulties form weak evidence; successful retries cannot dilute difficulty. Unknown weak dimensions remain available.

Unique-ID coverage queues use -log(U)/weight ordering. Mixed weights: weak/marked-unfamiliar 4; new 2 (optional less/more = 1/5); introduced without initial meaning checks 2.5; familiar/overall Strong 1; other practiced 1.5. Random/all is uniform. Coverage completes before cycling, including unlimited batches. Filtered unlimited sessions finish on exhaustion. No timestamps influence selection, decay, due dates or queues.

## Correction and persistence

Attempt, feedback, question additions and resolved progress save in one transaction, guarded by question ID/revision. Matching targets count individually, rounds contain at least two pairs, practice pair failures remain available, and repeated attempts are corrective. Matching and mental/introduction submissions advance without another confirmation. Deferred matching uses correctness-independent Saved state and chosen IDs; reload retains progress.

Defaults: three intervening questions, at most one corrective question per word (configurable 0–3). Introduction follow-ups also require a gap. Corrections and introduction follow-ups share a session addition cap of ceil(initial targets / 4), in addition to the per-word retry limit; the cap grows only when new initial targets are generated for unlimited practice. No unrelated padding is added near a finite end; missed-word practice remains available after finishing. Planned counts include additions and the UI shows remaining questions/follow-ups. Context retries choose another eligible authored example, retaining the failed skill/variant. Choice positions rotate. Manual acceptance cancels the rejected-answer retry. Corrections/follow-ups never become independent initial evidence. Unlimited snapshots still grow with session length; no speculative storage rewrite was added.

## Assessment and comparison

Assessment presets: meaning, reading, production, mixed receptive, balanced, and explicitly labeled directional self-assessment. Objective tests exclude mental/introduction; deliberate self-assessments use mental only and report no checked score. Assessments force finite distinct vocabulary, no retries/readings/hints/pre-submission answer reveals and cap to eligible distinct vocabulary. Defaults are deferred; reload preserves answers/progress. Custom exams retain immediate/deferred choice. Both use the shared engine.

Results show skill and snapshot pack evidence. Shared words legitimately appear in each relevant pack's sample without duplicating their attempt. Optional completed-assessment comparison matches only eligible initial checked attempts with identical vocabulary ID, skill, renderer, prompt, accepted answers, kana acceptance and context variant. Different exercises/distributions, changed context, manual/self-assessment evidence are not equated. Report matched sizes, previously/currently correct, newly correct and now incorrect counts. No retention causation or future scheduling is claimed.

## Evidence and knowledge

eligibleIndependent centralizes initial checked correct/incorrect eligibility: no hint/reveal/reading assistance/self-rating/familiarity/equivalent/introduction/correction/followup. Accuracy includes eligible failures. No eligible checks means Not assessed. Recognition, recall, assisted checked performance, corrective success, skips/reveals, overrides and equivalents have distinct denominators/counts.

Self-assessment reports known/partial/unknown by direction and assistance channel: explicitly unassisted, reading-assisted, other-assisted, historical unknown assistance. Its inherent reveal is not a failure. A reading-assisted Knew rating stays successful self-report, can identify written recognition weakness, and cannot establish independent written recall. Positive self-ratings do not dilute objective Strong difficulty limits.

Per-skill/objective profiles use recent evidence (up to 20 checked/other attempts per dimension and 20 self-assessments per dimension), no age cutoff:

| Label                      | Rule                                                                                                                                                                                                                                   |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Not assessed               | No eligible checks or relevant difficulty; positive self-report stays separately visible                                                                                                                                               |
| Needs practice             | At least 2 relevant difficulties and over 25% difficulty evidence                                                                                                                                                                      |
| Developing                 | Some eligible checked/difficulty evidence below stronger thresholds                                                                                                                                                                    |
| Familiar                   | At least 3 eligible checks, 75% accuracy, at most 25% difficulty                                                                                                                                                                       |
| Strong evidence, skill     | 4 distinct successful skill/session observations, at least 3 successful sessions, 85% accuracy, at most 15% difficulty                                                                                                                 |
| Strong evidence, objective | Skill conditions plus 6 observations, 4 independent meaning/production/contextual successes across 3 sessions; successful meaning in 3 sessions required for Comprehension, production in 3 sessions for Production, both for Balanced |

Comprehension profiles cover recognition/meaning/reading/context meaning; Production covers production/reading/completion; Balanced covers all six. Untested component skills remain visible. The legacy overall status/filter remains available: Unpracticed, Learning, Struggling (>50% difficulty, >=2), Familiar (5 checks, 75%, <=25% difficulty), Strong (6 observations, 4 recall successes across 3 sessions, two successful dimensions, 85% overall/recall accuracy, <=15% difficulty). Objective profiles are explicitly separate from that broad historical summary. All labels describe observed evidence, not memory probabilities or scientific mastery.

Results include distinct practiced words, independent checks/successes and elapsed wall-clock duration labeled to include interruptions. No active-time estimate is fabricated from legacy answer duration. Active-duration instrumentation, efficiency trends and additional contextual reporting are explicitly deferred; see VERIFICATION.md.

## Authored context and transfer

Sentences explicitly store target ID/surface, context meanings, exact segments/accepted blank answers, optional distractors/explanation and Japanese-only author approval. Segments reconstruct the sentence; blanks must target the explicit surface. No grammar, segmentation or conjugation is inferred. Context meaning highlights authored surfaces and withholds complete translation before answering. Completion includes authored translation as context (not assistance); Japanese-only needs explicit author approval. Multiple eligible examples vary using the session RNG. Editing/deleting live examples leaves immutable history intact.

CSV/XLSX imports validate before mutation, then transactionally resolve every vocabulary_ids and target_vocabulary_id through duplicate ID mappings. Bulk overwrite/skip/separate actions retain individual overrides; ambiguous candidates require explicit resolution. Overwrite preserves ID/creation/history/familiarity/existing packs, adds incoming packs and restores archives unless keep-archived is selected. Skip leaves existing content/membership untouched. Distinct senses never merge by written form alone.

XLSX uses ExcelJS and a local namespace-aware ZIP/XML adapter for standard Excel/openpyxl layouts; formulas/DTDs/encrypted workbooks are rejected. Content renders as text. CSV formula protection is reversible; Unicode/multi-values round trip. Limits remain 10 MB/10,000 rows per worksheet, 50 MB backups. Backups validate IDs/references/deleted declarations before a replacement transaction. No schema change to contextual import columns in v0.3.0.

## Performance and verification

Support at least 5,000 words/50,000 attempts with grouped/memoized analytics, indexed per-word/session lookups and bounded tables. Memory-only synthetic benchmark: KOTOBA_BENCHMARK=v030 npm.cmd test -- src/performance.test.ts. Browser benchmark uses only a fresh synthetic context. Production assets/fonts are local. npm lockfile, strict TypeScript, Vitest, installed Chrome journeys and console/layout inspection remain the verification workflow; measurements and limits are in VERIFICATION.md.
