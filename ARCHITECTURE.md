# Architecture · v0.3.2

Kotoba is a local-first React/strict TypeScript browser application. Vite builds local assets; a Node static launcher binds only to http://127.0.0.1:4173 and fails on occupied ports. There is no backend API, remote runtime service, authentication, telemetry, language model or scheduling system.

## Boundaries

| Directory      | Responsibility                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------- |
| src/app        | Navigation, independent reactive Dexie tables, memoized grouped metrics                                 |
| src/domain     | Backward-compatible Zod contracts, normalization, optional authored starter content                     |
| src/db         | Dexie versions and transactional repository mutations                                                   |
| src/practice   | Registry/renderers, policy, assessment presets, coverage, shared persistent controller, familiarization |
| src/guided     | Versioned pack journeys, stable groups, discovery, acquisition policy and shared-engine coordination    |
| src/analytics  | Evidence classification, skill/objective profiles, matched assessment comparisons                       |
| src/components | Owned accessible UI and focused evidence/setup summaries                                                |
| src/pages      | Feature screens and memoized/bounded library search                                                     |
| src/transfer   | Validated CSV/XLSX previews, duplicate remapping, exports, full backups                                 |
| e2e            | Fresh installed-Chrome contexts and explicitly synthetic verification fixtures                          |

React state/context remains sufficient; Dexie is authoritative. Attempts are grouped by word/session once and metrics are memoized by attempt-array identity. Vocabulary/history/review render 50 rows; sentence management renders 25. Reading search indexes are memoized by vocabulary identity. Selection scope uses ID sets rather than nested full-library membership scans.

## Database, identity and compatibility

Dexie version 1 tables: words, packs, examples, sessions, attempts, settings, metadata. Version 2 adds attempt indexes [vocabularyId+sessionId] and [sessionId+questionId+vocabularyId]; version 3 migrates settings to introductions-only readings and per-category kana conversion. Version 4 adds packLearning keyed by packId. Versions never clear normal data or rewrite historical snapshots. Missing retrieval preferences retain typed legacy behavior; new default configurations use mixed typed/mental retrieval.

Optional fields: Word.familiarity (familiar/partial/unfamiliar); Question/Attempt.recallDirection (meaning/production/reading); Config.retrieval, mentalDirection, mixedNew, assessmentKind and per-word preferredRecallDirections for temporary missed practice. v0.3.1 adds Pack.wordOrder, Session.guided (pack/group/phase), and Config.guidedCheck to protect mixed mental/typed checks. Full backups write format 4 and validate versions 1/2/3/4; old backups default to empty guided state. Restore new backups with v0.3.2 or newer to preserve audio evidence. Old assistance metadata remains missing; it is never invented.

Word IDs represent vocabulary senses. Packs are many-to-many references, never separate copies of progress. Archive/restore changes only archive state/timestamp. Confirmed permanent deletion transactionally removes library entries, removes sentences targeting them or left without references, and detaches other live references. Immutable attempts/question/example snapshots remain, declared through optional session.deletedVocabularyIds. Affected active sessions become abandoned and advance their revision, rejecting stale submissions. Current library/pack counts exclude deleted words; overall historical analytics retain them. History loading never reconstructs library entries. Reimport without an explicit old ID creates a new identity; an explicit stable ID is a deliberate identity link, not a written-form merge.

Familiarity is editable library self-report after viewing complete answers, not an attempt. setFamiliarity writes only words; it never changes checked history, archives words or establishes objective knowledge. Word editing and overwrite preserve it. Full backups preserve it; ordinary vocabulary spreadsheets carry vocabulary content, not learning metadata. Optional selected/filtered familiarization remains in Vocabulary; pack cards lead with guided acquisition.

## Guided pack learning

packLearning has an explicit model version 1, pack-specific preferences, ordered historical groups and a completedCollection event used to label subsequently added vocabulary. Each group stores stable vocabulary IDs, per-word discovery source/rating, the revealed discovery ID, phase (discover/practice/check/complete), session references and explicit early-finish/check-skip flags. Attempt-derived counts are computed, not copied into journey statistics. Deleted vocabulary IDs and deleted-pack declarations retain historical group references.

Group creation follows Pack.wordOrder (imported rows append stable resolved IDs), then creation timestamp and stable ID. Group sizes 5/10/15 apply only to future groups. Discovery hides all answers, reuses RecallCard with mental practice, persists reveals and writes post-answer familiarity without attempts. Prior pack introductions, familiar markings, studied/known evidence, explicit unassisted full self-recall or two independent checked recall successes avoid redundant discovery. This recognizes prior encounters, never mastery.

src/guided/policy.ts centralizes engineering defaults. Up to ceil(0.6 × current words) unfamiliar targets get scaffolding (mental retrieval instead for mental preference). The first pass covers every current word before cycling; scaffolded words then receive independent recall. Core skill selection reuses OBJECTIVE_POLICY/chooseAdaptive with only objective-appropriate recall dimensions. Typed/mental/mixed interaction is independent of ordinary manual exercise preferences. Existing authored examples accompany discovery and answer feedback. A typical unfamiliar ten-word group has 16 initial questions. Optional earlier review adds about 20% (four questions for that example), with weighted difficulty/limited-evidence selection and lower previous-review counts taking precedence for broader coverage. There is no scheduling or use of age.

All questions run through generateQuestions and the existing persisted session controller. targetIds restrict targets while retaining the eligible introduced pack pool for distractors/equivalents. Future vocabulary never enters that pool. Existing delayed correction budgets/gaps apply to practice. The check uses distinct current words, objective-appropriate recall, protected answers, mental/typed preference and zero correction. Mental reveal is inherent self-assessment; checked and self-assessed results remain separate. Difficult-word practice preserves a failed skill/direction and returns to group results.

Journey operations serialize fresh reads/writes transactionally across tabs. Session attempts/progress retain the existing atomic path. An idempotent coordinator derives the next phase from completed session references; interruption between a session's last answer and phase transition is recoverable. One ordinary active session can coexist with guided sessions; there is at most one active guided session per pack. Ordinary Practice ignores guided sessions. Guided navigation preserves active progress and Quick Practice defaults.

Archive/removal/deletion terminates an affected guided phase while retaining immutable questions/attempts, then plans remaining eligible targets without repeating already checked targets. Discovery excludes inactive members. Restored IDs can participate again. Early finishes keep unintroduced or unpracticed entries eligible for later groups; attempted entries count only as workflow coverage, never successful recall. Permanent deletion declares historical IDs; deleting a pack retains declared historical journey state and shared vocabulary while ending its active guided sessions. Backup validation checks group identities, references, phase ordering and conflicting sessions before a single replacement transaction.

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

## Pronunciation and presentation (v0.3.2)

`src/pronunciation/speech.ts` owns one SpeechSynthesisUtterance, voice discovery/voiceschanged, local Japanese filtering (`localService` and ja language identifiers), saved-URI fallback, rate, start/end/error notifications and cancellation. It never falls back to a remote/non-Japanese voice. React observes its small external snapshot for voice availability and active-button styling; persistent preferences remain in Dexie through existing app context. There are no added dependencies or runtime network requests.

`policy.ts` centralizes exercise audio eligibility. `useSessionAudio` passes a fresh session guard for both manual/Alt+P playback and autoplay; the service rechecks that guard on utterance start. Reading recall, Japanese production and completion protect concealed targets. Japanese options have uniform controls in ordinary practice; new optional choice.reading snapshots preserve authored pronunciation for every option. Protected checks allow post-reveal feedback audio; deferred exams and assessments remain silent throughout the active session, including saved feedback. Results review uses immutable targetReading and question/example snapshots, including retained deleted-word history.

`assistance.ts` serializes successful pre-answer starts into optional Session.audioAssistedKeys. Submission waits for any already-started assistance write and saves optional Attempt.audioAssisted in the existing atomic attempt/progress transaction. Canceling pending synthesis at submission prevents a delayed start from being recorded afterward. Unavailable/failed requests add nothing. Introductions and post-answer playback add no assistance. Historical attempts are not rewritten. Independent eligibility excludes audio-assisted checks; correct assisted meaning remains correct, contributes to assisted performance, and identifies written-recognition difficulty rather than incorrect meaning recall. Self-report audio is classified with other assistance; it cannot lower the independent denominator or manufacture Strong evidence. Adaptive/shared-introduction checks also exclude assisted positive self-report.

`PronunciationButton` uses a compact Lucide volume icon. Matching/choice speakers are sibling buttons, never nested inside answer controls. `usePrimaryAudio` handles Alt+P, composition/repeat guards and question/session cleanup. App navigation and disabling audio cancel synthesis. A single optional after-reveal word may be followed by its example on completion; no timer or speech queue is used, and cancellation suppresses stale callbacks. Introductions reuse the same service with no retrieval evidence. Library rows and matching rounds never autoplay.

Optional Settings.pronunciation validates enable, voiceURI, rate 0.6–1.3, autoWord and autoSentence. Existing data defaults to enabled/automatic/1.0/no autoplay. No Dexie migration or backup version increment is required for these optional additive fields. Versions 1–4 remain readable. Audio-aware restoration requires v0.3.2 or newer; older applications may omit unknown optional fields. Windows setup follows [Microsoft's text-to-speech installation guidance](https://support.microsoft.com/en-us/education/learning-accelerators/download-languages-and-voices-for-immersive-reader-read-mode-and-read-aloud): add Japanese with Text-to-speech in Language & region, or install speech from existing language options, then restart Chrome. Installation needs connectivity; runtime uses only voices Chrome actually exposes as local. Synthetic speech may misread words/pitch accent.

UI titles/actions are functional. Home leads with an active guided continuation and practice actions, compact headline metrics and the exercise library. Guided discovery hides answers until reveal and shows written form once, followed by larger reading/meaning/example/translation. Source metadata remains in Vocabulary details. Statistics/results retain calculations and separate self-report from checked evidence, while methodologies and assistance breakdowns expand on demand. Untested skill cards are omitted; result actions precede detailed breakdowns. AGENTS.md makes this minimal-interface policy permanent.

## Verification workflow

Support at least 5,000 words/50,000 attempts with grouped/memoized analytics, indexed per-word/session lookups and bounded tables. Memory-only synthetic benchmark: KOTOBA_BENCHMARK=v030 npm.cmd test -- src/performance.test.ts. Browser benchmark uses only a fresh synthetic context. Production assets/fonts are local. npm lockfile, strict TypeScript, Vitest, installed Chrome journeys and console/layout inspection remain the verification workflow; measurements and limits are in VERIFICATION.md.
