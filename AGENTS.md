# Kotoba engineering requirements

Kotoba is a local-first, single-user Japanese vocabulary learning application. Optimize durable vocabulary acquisition per minute of voluntary practice, with a comfortable, satisfying interface. Preserve these requirements in every future change.

## Product invariants

- Prioritize vocabulary recognition, comprehension and recall that directly facilitate Japanese immersion. Use active retrieval, useful corrective feedback, authored context, weak-skill practice and minimal interaction overhead. Kotoba is not a minigame collection or gamification platform.
- Guided pack learning is the primary acquisition workflow: stable small groups (default 10; optional 5/15), hidden-answer discovery, adaptive retrieval practice and Session results. Continue voluntarily using preparation-based group unlocks. Ordinary custom practice always remains available.
- Keep guided progress pack-specific and resumable while vocabulary identities, familiarity and attempts remain globally shared. Use existing evidence to avoid redundant discovery. Never target or use distractors/equivalents from unintroduced future groups. A small evidence-based share of earlier vocabulary is optional, never scheduled.
- Discovery ratings after revealing are editable familiarity, not retrieval attempts. Collection coverage and workflow completion never imply mastery or retention. Preserve active group ordering when preferences or pack membership change; reconcile archive/restore/removal/deletion without losing historical evidence. Full backups must retain interrupted guided journeys.
- No XP, currencies, achievements, survival modes, speed challenges, leaderboards or artificial progression. No sentence-building puzzles, scrambles or odd-one-out games.
- Within-session repetition and performance-based selection are permitted. Use transparent configurable heuristics, clearly identified as engineering hypotheses, never claims of a validated memory model.
- No spaced repetition (including FSRS/SM-2), due dates, overdue vocabulary, daily queues, required daily tasks, streaks, inactivity penalties, or time-based mastery decay.
- Practice is voluntary and immediately accessible. Historical timestamps support history and analytics only.
- Local practice requires no account. v0.5.0 permits optional email/password Supabase Auth/Postgres synchronization and authenticated Azure Neural TTS through a Supabase Edge Function. Vocabulary packs generated externally use the native pack import. No in-app AI requests, telemetry, other cloud dependencies, unnecessary requests or automatic paid upgrades. Cloud credentials remain server-side; only public Supabase project configuration is bundled.
- No Python, Docker, Electron, Tauri, separate native application, general-purpose backend API or microservices. The narrowly scoped Supabase database/RPC and pronunciation Edge Function are permitted for v0.5.0.
- Operate offline after installation while served locally. Fonts and all runtime assets stay local. Preserve the origin `http://127.0.0.1:4173`; fail on occupied ports rather than choosing another.
- Never fabricate vocabulary distractors, attempts, statistics, or simulated persistence. Starter content must remain optional and explicitly identifiable.

## Architecture and data

- React, strict TypeScript, Vite, Tailwind, locally owned shadcn-style UI, Lucide, React Router, Dexie/IndexedDB, Zod, ExcelJS, Papa Parse, Recharts, Vitest, Playwright, npm.
- Keep feature-oriented boundaries in `src/`; keep business logic outside React where practical. Use React state/context rather than adding a global state library without a concrete requirement.
- Preserve stable IDs and history. Pack membership is many-to-many on words. Never merge distinct vocabulary by written form alone.
- Use versioned Dexie migrations and versioned validated full backups. Never clear normal user data during tests or migrations.
- Preserve immutable question and expected-answer snapshots. Attempts are the source of analytics truth. Distinguish automatic correctness, manually accepted correctness, historical overrides, incorrectness, hints, skips and reveals.
- Independent accuracy uses eligible unassisted initial checked answers, including failures, as its denominator. Report corrective success, recognition, recall, assisted performance and self-assessment separately. No eligible checks means Not assessed. Interpret historical mental recall using assessment metadata; its inherent reveal is not failure. Partial/unknown ratings, skips/reveals and assistance remain difficulty evidence, and cannot promote Strong by shrinking accuracy denominators.
- Reading display defaults to new-word introductions only, independently of legacy furigana booleans. Current-word Show reading (Alt+Shift+F by default) records assistance. Never expose answers in reading recall, Japanese answer prompts or protected assessments. Feedback includes readings.
- Use locally bundled WanaKana for optional Japanese answer conversion with per-category preferences. Preserve native IME composition, caret/selection, English spaces, explicit accepted forms and kanji requirements. Use configured submission bindings for typing and configured Continue bindings for natural reveals and progression. Space remains text input in a focused answer field. Mental ratings and introductions advance directly. Matching evaluates and saves pairs without per-pair confirmation; deferred exams use neutral correctness-independent progression.
- Temporary exercise, weak-word, mistake and exam launches never overwrite saved Quick Practice defaults. Japanese-only completion requires explicit author approval for disambiguation; normal authored translations are context, not hints.
- Recognition, meaning recall, Japanese production, reading recall, contextual understanding and contextual recall remain independent dimensions. Untested dimensions are unknown. Strong status requires ample initial independent recall across separate sessions. Self-assessment, equivalently accepted answers, corrective retries and historical manual overrides remain ineligible for independent target correctness. New manual acceptance receives ordinary practice credit under the usual eligibility rules. Centralize classification rules and test changes thoroughly.
- Cover eligible selected vocabulary before cycling. Use explicit weights rather than duplicate word objects. Carry coverage and weighting into unlimited batches; finish cleanly when filtered eligibility is exhausted. Unavailable exercises must not block usable mixed sessions.
- Assessments use the shared session engine, distinct vocabulary, no corrective repetition, and no hints or reveals before submission. Deferred feedback must not leak answers or correctness through rendering.
- No fuzzy/substring English acceptance. Japanese kana folding is policy-controlled. Preserve IME composition safety. Distractors and matching pairs must be unambiguous.
- Submitted attempts and session progress must save atomically. Prevent duplicate submissions and preserve interrupted sessions. A matching target counts as one planned question; retries count as attempts. Never emit a one-pair matching round.
- Sentence segmentation, blanks and accepted answers must be authored explicitly. Word building generates character tiles from authored vocabulary forms and eligible distractors.
- Sentence targets, surface forms, context meanings, blank answers and optional distractors are authored. Resolve every imported sentence reference through duplicate-resolution ID mappings transactionally. Keep v0.1 backups readable.
- Confirm destructive actions. Support separate archive/restore and explicit permanent vocabulary deletion. Permanent deletion removes library entries and relevant live sentence references, retains immutable attempts/snapshots and declares deleted historical IDs, and ends affected active sessions transactionally. Deleting packs never deletes words. Validate imports/backups before mutation and use transactions to prevent partial changes.
- Treat imported content as text. Reject XLSX formula cells and keep CSV protection reversible. Preserve Unicode and multi-value round trips.

## Interface and verification

- Every visible sentence must serve a practical purpose. Use concise functional titles and actions; no marketing copy, slogans, poetic headings, decorative welcome text or repeated explanations of obvious controls. Do not introduce new fluff.
- Revealed vocabulary feedback leads with outcome, prominent English meaning, Japanese form/readings, then the authored example and translation. Show each item once. Omit exact dictionary-like restatements without deleting authored data; preserve useful linguistic explanations. Pronunciation controls belong beside the Japanese text they pronounce, never an English heading. Revealed Japanese production/reading/completion answers carry word audio in the existing Japanese feedback row when no appropriate Japanese prompt control exists. Preserve eligible Japanese prompt speakers and sentence speakers; avoid duplicate word controls and duplicate vocabulary rows.
- Practice shortcuts use the shared dispatcher and persisted, conflict-checked bindings. In a focused exercise answer input, permit only Enter for submission and eligible Alt or Ctrl chords. Preserve native text operations, IME and AltGr. Keep unrelated editors and dialogs isolated, suppress repeats, preserve desktop autofocus on the next typing question and leave touch focus to the user. Display all applicable active bindings on desktop buttons and keep standalone shortcut instructions out of exercises. Single-step undo reverses real evidence transactionally, preserves a separate correction audit and is unavailable in protected assessments or after conflicting changes.
- Quick capture and practice editing preserve stable IDs, familiarity and submitted snapshots. Future questions use edited content; duplicate senses require an explicit choice. Folder backups require browser permission, verified successful writes before retention, cross-tab serialization and device-only handles excluded from portable backups.
- Anki importing and listening-only recall remain outside the roadmap. v0.6.0 integrates multiple example sentences into vocabulary details/editing; basic sentences need only Japanese and translation, with authored contextual configuration under Advanced. Preserve existing authored sentences and local Japanese pronunciation.
- Japanese vocabulary and meaning are primary. Use readable, contrasting typography and clear spacing; minimize nested cards, banners, decorative containers and competing actions. Keep essential instructions, accessibility labels, errors, import guidance and data protection warnings. Keep essential evidence methodology in concise labeled dialogs; remove redundant explanations.
- Centralize Japanese pronunciation through the shared service and compact Lucide controls. Prefer cached neural audio, then authenticated on-demand Azure synthesis, then browser SpeechSynthesis. Keep the bounded audio cache out of synchronization and portable backups. Use only actually available Japanese voices with localService=true, handle voiceschanged and saved-voice fallback, and never silently use remote or non-Japanese voices. Prefer authored primary readings for isolated words; speak authored sentences intact. Only the configured authenticated Azure proxy may request remote audio; preserve local-only operation and the desktop launch workflow.
- Centralize audio eligibility for buttons, shortcuts and autoplay. Protect reading recall, hidden Japanese production, concealed completion and protected/deferred assessments. Record pre-answer audio assistance only on successful utterance start, preserve correct assisted answers, and keep post-answer playback and discovery outside independent evidence. Never invent old audio metadata. Persist preferences in full backups. Cancel stale audio on question/session/navigation changes; Alt+P respects IME composition.

- Calm dark-first gaming companion style with restrained violet accents, good Japanese system-font fallbacks, generous spacing, responsive sidebar/navigation, accessible labels/focus, keyboard controls, and reduced-motion support.
- No placeholder actions or nonfunctional pages. Show honest empty states and clear denominator/sample-size information.
- Install with `npm.cmd ci` on Windows. Build with `npm.cmd run build`. Normal launch is `Launch Kotoba.cmd` or `npm.cmd start` after building.
- Run focused tests during changes. Run `npm.cmd test`, production build, and relevant Playwright journeys before completion. Browser tests use fresh profiles; never reset the user's normal browser database.
- Playwright uses installed Chrome. Screenshots/console/layout inspection are available through `scripts/inspect-browser.mjs`. Keep `README.md`, `ARCHITECTURE.md`, and verification notes aligned with actual behavior.
- Use npm and retain `package-lock.json`. Do not force breaking dependency downgrades to satisfy audit output; inspect compatibility and test.
- Use conventional readable formatting. Do not put the full application in one file or add broad abstractions speculatively.
- Support at least 5,000 words and 50,000 attempts using grouped/memoized analytics, indexed lookups and bounded table rendering. Measure representative changes using clearly labeled synthetic fixtures kept out of normal user storage; never invent benchmark results.

## Mandatory Git workflow

Follow these rules for this and all future implementation tasks. After completing an implementation:

1. Review Git status and the diff.
2. Include all relevant source code, tests, documentation and dependency lockfiles.
3. Exclude generated artifacts, temporary files, credentials, personal vocabulary and user data.
4. Commit the completed changes with a descriptive commit message.
5. Push the commit to the configured GitHub repository. Publish each application release through the deployment branch. For Kotoba Pages, promote to `main` after applying and verifying any required production migration. Follow branch protections and use a pull request if required.
6. Verify the remote commit and, for application releases, the GitHub Pages deployment. If a release dependency blocks deployment, push the verified changes to the working branch and report the specific blocker.

Do not leave completed work uncommitted or unpushed. The user should not need to manually commit, push or synchronize completed development work.

Every commit subject must start with the applicable application version: `vX.Y.Z — Concise description of actual changes`. Documentation-only commits use the current application version. Never use only a version number or replace the version prefix with `fix:`/`feat:`. Do not rewrite published history to rename older commits. Follow the subject with a detailed body summarizing implemented functionality, corrected bugs, important behavioral decisions, data compatibility/migrations, verification results and known limitations where applicable. Run `git diff --check` before committing.

- Keep objective weights, evidence classification and knowledge thresholds centralized and testable. Comprehension must not force production because it is untested; manual exercise and weak-skill restrictions remain authoritative.
- Mental recall defaults to recalling meaning and reading together. Keep targeted Japanese production and reading directions and historical meaning-only attempts. Record assistance where observed and keep subjective ratings separate from checked evidence.
- Familiarity markings are editable self-report after viewing answers, never retrieval attempts or mastery. Preserve markings on edits/overwrites and in full backups. Assessment comparisons require matched vocabulary, skill, renderer, prompt, accepted answers and policy; never equate different distributions.

Use the existing remote configuration and preserve the working branch. Never force-push, discard unrelated user changes or commit sensitive information. Reconcile conflicting remote changes safely. If authentication or permissions prevent pushing, request the necessary approval and clearly report the blocker.

Include the commit hash, commit message, branch and push status in the final completion report.

See `ARCHITECTURE.md` for schema, exercise extension, import formats, and learning status rules.

## Usage-efficient development (v0.5.0)

- Read relevant source and existing tests once; reuse infrastructure and avoid speculative refactoring or unrelated benchmarks. Run focused tests while changing behavior. At completion run the full unit suite and production build once, plus relevant fresh-profile Chrome journeys. Repeat only after changes/failures justify it. Inspect changed interfaces rather than exhaustive screenshot tours.
- Prioritize synchronization correctness, account isolation, durable pending changes and PWA offline installation. Validate downloaded backups transactionally, compare server revisions atomically and preserve both conflicting snapshots. Never upload a library to a different account implicitly. Credentials, device handles, browser voice IDs and audio caches stay local.
- Complete integration code, migrations, configuration templates and mocked tests without live credentials. Never fabricate live service, real-device or audible-quality verification. Do not repeatedly retry blocked external operations; defer interaction-dependent setup to one concise final checklist and preserve a resumable checkpoint.

## v0.6.0 release invariants

- Navigation is exactly Home, Practice, Vocabulary, Packs, Statistics, Settings. Old /sentences and /history redirect without deleting evidence. Home lists resumable activities and immediate actions, not exercise or pack catalogs.
- Manual difficulty is reversible self-report in Word.manuallyDifficult, never an attempt or an accuracy adjustment. effectiveDifficulty centralizes its union with automatic difficulty; never multiply both penalties. Respect selected packs, guided boundaries, skill restrictions and coverage.
- Main database version 7 is a schema compatibility barrier with no data rewrite. Portable backups write version 6 and read 1-6. Audio cache version 2 migrates existing blobs, retains metadata separately and defaults to 10,000 recordings / 500 MiB; the recording safety limit stays 1 MiB. Audio limits/caches remain device-only.
- Deploy 202611290002_learning_v060.sql before new-client synchronization. New clients use save_learning_snapshot_v6; legacy writes are rejected after an account has format 6. Fingerprints retain format-5 acknowledgement equality for unchanged content; protocol upgrade alone must not invent an offline conflict. RLS, revision locks, owner separation and recovery snapshots remain mandatory.
- Mobile active learning hides global navigation. Exit preserves the exact submitted session/phase; Finish is explicit and confirmed. Preserve native IME, dispatcher shortcuts, audio protection and undo eligibility. Emulated Android viewport/keyboard resizing is not physical Galaxy verification.

## v0.6.1 interface and interruption invariants

- Discovery, practice and difficult-word review use the shared Save & exit and confirmed Finish session controls described under v0.13.4. Keep all-group answer review out of the active exercise.
- Per-pack group size, learning objective, guided practice interaction and earlier-vocabulary preference belong only in Settings > Learning > Pack settings with a pack selector. Preserve saved questions and stable active group boundaries.
- Pack launches resume matching ordinary sessions; genuine ordinary conflicts identify the exact activity and offer direct resume or confirmed finish-and-start. Early group completion never closes an unrelated ordinary activity. Repair only explicitly contradictory completed-group sessions; preserve valid interrupted activities and all evidence.
- No global routine synchronization status. Keep status, diagnostics and manual controls in Account & synchronization, with concise actionable failure/conflict notifications elsewhere.
- Pronunciation cleanup must be owned by its question/introduction; never cancel another activity from an inactive hook. Browser-blocked neural autoplay must permit manual neural retry without silently substituting a local voice. Keep safe playback-source/fallback diagnostics in Settings only.


## v0.6.3 pack navigation and recovery invariants

- Order Packs by meaningful learning activity, persisting explicit activity across reloads and synchronization; viewing/editing/renaming are not learning. Never change pack vocabulary order for recency.
- Learning overview is a separate read-only route. Opening it never starts/resumes sessions, writes learning state or triggers pronunciation; Resume learning explicitly enters the activity.
- Finish group early ends the current activity while preserving original group membership, introductions/ratings, phase and exact remaining saved questions/feedback. Resume unfinished groups before assigning new groups. Save & exit preserves the exact active state.
- Recover legacy finishedEarly/complete groups from actual saved introductions and interrupted sessions, including historical groups before later saved groups. Preserve attempts/snapshots and later groups, serialize session continuation, invalidate only conflicting undo checkpoints, and keep Home/Packs/overview/guided state consistent. No artificial completion or passing threshold.

## v0.7.0 progression and efficient verification

- Pack progression is Introduction → Preparation → Final exam. Preparation derives from shared historical attempts under the current release rules below. Recognition alone, assistance, corrective retries, reveals and skips cannot maximize preparation. Mental ratings contribute separately from independent correctness. No waiting, decay or spaced repetition.
- Official final exams use deferred objective assessment, stable question snapshots and equal per-word scoring. Incomplete submissions receive zero for unanswered targets and cannot become official completed best scores or mark packs learned. Preserve historical contents fingerprints and interrupted exams across backups/sync.
- Main database version 8 protects optional officialExam metadata. Backups write format 7 and read formats 1–7. Deploy 202611300001_progression_v070.sql after both earlier migrations before new-client synchronization. v7 snapshots reject older RPC writers.
- Automated tests must be silent. Use e2e/fixtures.ts for browser tests, mocked SpeechSynthesis and HTMLMediaElement playback, and mocked neural audio HTTP requests. Never invoke live Azure synthesis or spend allowance. Real voice and live-service checks require a separate explicit manual task.
- Keep large synthetic performance benchmarks opt-in via KOTOBA_BENCHMARK. Run focused checks during implementation, then one final unit suite, production build and relevant integration journeys. Repeat only for changed behavior or diagnosed failures. Avoid exhaustive screenshot tours, duplicate browser matrices and unrelated research. Preserve useful scoring, local fallback, migration, synchronization and PWA regression checks.
- Session controls use Save & exit and Finish session. Confirm incomplete finishing. Keep Undo separate. Practice remains available without progression requirements.

## v0.7.2 permanent desktop design requirements

- Center page content in the workspace remaining beside navigation, including ultrawide desktops. Keep page-specific bounded widths: compact Home/actions and Practice setup, a dedicated active-learning stage, wider Vocabulary, and multi-column Packs/Statistics/Settings. Never apply one universal page width or stretch narrow exercise forms across the screen.
- Apply desktop composition from 1000px; preserve mobile safe areas, touch targets, virtual-keyboard flow, immersive navigation and existing fixed matching geometry. Keep responsive sidebar transitions functional.
- Keep Japanese prompts prominent (72–96px desktop where suitable), with smaller sentence/English prompts, readable meanings/readings/examples, comfortable inputs and consistent progress/session controls. Keep pronunciation adjacent to the Japanese it speaks.
- Use bounded top spacing and document flow, never feedback-dependent viewport centering. On phones, position the prompt independently of answers and session controls. Allow long content and dialogs to scroll. Matching rows retain identical dimensions through selection, submission, feedback and undo; long Japanese and meanings scroll within cards without moving audio controls.
- Settings uses explicit Appearance, Learning, Audio, Keyboard, Data & backups, Account and Application categories, with URL-backed selection and stable groups. Do not mix unrelated cards or use automatic column balancing. Statistics may place knowledge and charts side by side. Vocabulary columns must preserve access to every row action at smaller desktop widths.
- Preserve restrained dark/light themes and violet accents. Add no filler, pack catalog on Home, hints, matching keyboard badges, global Quick add or routine synchronization indicators.
- For visual changes, inspect representative affected renders and pair visual review with geometry checks. Choose viewports based on the change. Keep exhaustive renderer, viewport and theme matrices opt-in unless specifically relevant. Keep automated audio silent and use isolated synthetic profiles.

## Settings and secondary information (v0.7.2 follow-up)

- Never add native details/summary disclosures or accordion substitutes. Delete nonessential explanation; use a clearly named dialog for essential secondary evidence, history or editors. Keep actual choice selects, deliberate feature checkboxes and accessible focus/close behavior. Recovery diagnostics remain readable without a disclosure.
- Keep Settings concise, predictable and responsive: visible category buttons on mobile; a sticky category rail and wider readable controls on desktop. Keep category navigation distinct from the six main pages. Account/sync alerts link directly to the Account section.
- Keep practice preferences, pack preferences and Japanese input together; audio cache with pronunciation; backup download/restore, automatic backups and storage under Data & backups. Destructive actions retain explicit confirmation and synchronization warnings. Do not reintroduce the nonfunctional ChatGPT sign-in explanation card.
- Preserve form fields inside their owning form when removing a disclosure. Secondary editors that use controlled values may use dialogs. Large group vocabulary lists render only when their explicit dialog opens, without learning writes or audio.

## Historical v0.7.3 weighted progression compatibility

- Retain the historical weighted preparation formula in `src/progression/weights.ts` solely for preserving already earned pack exam access and older milestone readiness. Do not apply it to new attempts.
- Shared customizable Reveal answer (R plus legacy context keys) and New session (Enter on results) respect inputs, native IME, dialogs, held keys and exam protection. Keep button keycaps hidden on mobile.
- Hide elapsed session and answer duration in learner interfaces; retain internal timing fields, timestamps, backup/sync formats and audio caches. No migration for this release.


## v0.8.0 learning and verification

- Derive bounded preparation from independent exercise evidence and a separate unassisted mental recall requirement. Use authored eligibility and the same requirements for generation, pending questions and exam gating. Preserve earned legacy unlocks, official exam protections and interrupted state. Completed-pack practice uses equal initial vocabulary weights and covers the pack before cycling. Difficulty stays independent of preparation.
- Use explicit activity purpose for pack sessions and preserve origin through navigation, backups and synchronization. Home provides one recent-pack action using meaningful learning history. Use compact session controls and preserve native scrolling, safe areas and IME behavior.
- Centralize recent difficulty and recovery. Manual Yes uses a later eligible recovery streak and No stays marked. A legacy manual mark stays persistent. Persist the per-word choice and timestamp in portable data. Dexie v9 is a no-rewrite barrier. Backups read 1–8 and write 8. Deploy `202612020001_skills_v080.sql` before using the v8 synchronization RPC.
- Inspect relevant files once and reuse findings, code and fixtures. Use parameterized rule tests and a few representative integrated journeys. Remove obsolete assertions and consolidate duplicate behavior without dropping meaningful scoring, learning, audio, compatibility or recovery coverage. Keep benchmarks, exhaustive browser matrices and live-service tests opt-in. Mock outbound synthesis and mute all automated audio.
- During development run only focused affected checks. At the end run the full maintained unit suite and production build once. Rerun affected checks after failures. For database, synchronization, service worker or startup changes, run the relevant historical upgrade fixture. State which checks used local browser emulation or mocked services and which used actual hardware or live services.

## v0.10.0 Word building and results

- Word building replaces required written-form typing. Character-based word construction is an approved vocabulary exercise. Handwriting, stroke order and general sentence-building games are outside the roadmap.
- Keep construction evidence separate from unaided recall. Historical typing retains its renderer, evidence and preparation credit. Ordinary incorrect attempts never remove earned preparation. Preserve saved tile arrangements, protected exams and historical scores. Compare official scores within their exam configuration.
- Preserve the approved per-word progress section in pack practice results. Derive changes by removing the current session’s attempts under identical eligibility. Exclude matching support pairs from independent preparation credit.
- Dexie 11 protects the new question snapshots without rewriting data. Full backups write format 10 and read formats 1–10. Apply `202612020003_word_building_v0100.sql` before deploying the format-10 synchronization client.

## v0.10.1 folder navigation, shortcuts and preparation

- Follow the approved minimal visual direction with bounded workspaces, compact cards, prominent titles, subtle borders, restrained purple accents and muted secondary text. Preserve usable light and dark themes and mobile touch targets.
- Use the shared shortcut label on desktop buttons with an active binding, including custom bindings, and hide these labels on mobile. Preserve native keyboard editing, IME handling, assessment restrictions and actions scoped to the current exercise. Use the shared hover and keyboard-focus tooltip on every interactive icon-only button and give each control its own accessible name.
- Packs presents folders as navigable cards. Preserve the device-local location across navigation and reopening. Explicit URLs, browser history and learning resume determine the actual route. Folder vocabulary counts deduplicate active word IDs. Unfiled packs is permanent. Create and import default to the open folder and honor explicit destinations. Moves change folder assignment while preserving pack identity and learning data.
- Use Word building for newly generated vocabulary construction and replace unanswered legacy typing on ordinary practice resume. Preserve checked evidence, feedback, undo and already-started protected assessments. Sentence completion accepts exact authored contextual kana. Derive a reading from the word only when its written form is the literal blank. Authors list contextual readings with accepted alternatives.
- Preparation uses the applicable weights in the progression policy, with one qualifying initial success per exercise. Keep full precision until display. Incorrect answers preserve credit. Difficulty, selection policy, historical exam access and scoring remain independent of the weights. Session results use the same eligibility for the current total and the calculation without that session’s evidence.

## Mobile exercise layout and learner feedback

- Use the shared responsive exercise stage with bounded space before the prompt and between the prompt, answers and actions. Keep the prompt anchored through in-place reveals and retain the same header when feedback replaces a question. Keep primary controls within thumb reach, including all three Mental recall ratings without scrolling for ordinary content. Let long content scroll naturally and preserve readable Japanese, touch targets, safe areas and native keyboard behavior. Keep matching and character tile geometry stable through interaction.
- Center button labels and group icons with their labels. Use consistent mobile text sizing and line heights, allow wrapping and preserve focus, disabled states, desktop shortcuts and icon-only tooltips.
- Show the current position and total with a thin bar for bounded sessions. Show the actual completed count for unlimited sessions. Use one clear target cue for Meaning in context, with a named expression when the sentence cannot highlight it. Place the speaker beside the text it pronounces.
- Write concise feedback that tells learners what happened. Check the saved tile multiset and accepted answer forms before showing a Word building ambiguity notice. Keep every authored target spelling buildable, prefer distractors that avoid other equivalent words, and tell learners when a valid equivalent earns no progress for the intended word. Keep protected assessment safeguards and independent evidence rules.

## v0.11.0 Study time and Packs

- Count focused, visible learning with one centralized monotonic tracker and one browser Web Lock per origin. Include thinking, introduction, matching rounds, reveals and feedback. Pause outside learning and on blur, hidden, page hide or freeze. Use bounded checkpoints and discard ambiguous suspended gaps. No live timer, manual controls, inactivity cutoff, telemetry or historical elapsed-time recovery.
- Store foreground-only time separately from attempts. It never affects learning evidence, difficulty, progression, scoring or selection. Use the date at the activity location and split at local midnight. Attribute time only to the explicit pack activity. Whole-collection and custom Practice have no pack attribution. Backups and synchronization use stable time-row identities and keep the greatest cumulative checkpoint per ID.
- Dexie 12 adds the timing table. Backups read versions 1–11 and write 11. Apply `20261203172101_study_time_v0110.sql` before publishing the format-11 synchronization client. Preserve owner checks, revision locking, recovery copies and legacy-writer barriers.
- Use wide, dense folder and pack cards. Pack cards are decision surfaces with a concise stage, at most one supporting statistic, one prominent continuation action, a quiet Overview link and compact secondary actions. Keep full preparation and exam evidence in the overview or an accessible dialog. Preserve touch targets, responsive folder navigation and the exact interrupted activity.
- The owner confirmed update availability, phone exercise spacing and button alignment. Obsolete written-form typing appears fixed. Reopen these items when evidence shows a regression.

## Persistent project context

Before planning or implementing changes, read [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) alongside these engineering requirements. Verify the current version and recent commits instead of relying on conversational history. Reconcile the context file after each release, including completed backlog items, product decisions and deferred ideas. Do not implement deferred ideas without explicit approval.

## v0.12.0 release invariants

- Extend the v0.11.0 Packs interface across desktop and mobile. Home is a continuation dashboard, Practice is activity-oriented, Vocabulary favors practical organization, and Statistics emphasizes documented learner-facing metrics. Preserve active exercises and session results.
- Keep JLPT and parts of speech out of active vocabulary and new exports. Read legacy transfer formats and backups without losing stable identities, authored context or evidence. Make tags discoverable in editors, bulk actions and the tag manager.
- Use one pack continuation policy from Home, Packs, Overview and results. Alternate guided introductions with preparation and use the newest group's unrounded weighted average, initially 40%, to unlock the next group. Persist an unlocked transition. Never use future vocabulary for guided targets, partners, distractors, equivalent answers or tile sources. Keep full-pack eligibility for scoring and keep unrestricted Practice available.
- Keep the ordinary pack session limit at ten words, including matching support. Preserve existing exam access, the 90% learned threshold, study time, introduced groups and exact paused or interrupted snapshots. Require a compatible writer before synchronizing new portable fields.

## v0.12.1 exercise usability and answer acceptance

- Use the Continue bindings when seeing the answer is part of the exercise. Use Check answer for Mental recall and ordinary typed submissions, Continue for introduction reveals and immediate feedback, and Reveal answer when giving up. Deferred exam submissions use Continue and Finish exam.
- Pack practice results show the whole-number preparation total and the session’s gain in percentage points with up to two decimals. Derive the gain from the same weighted preparation and the same full active pack.
- The previous blanket exclusion of manual overrides applies to historical overrides only. New acceptance preserves the automated verdict and receives ordinary practice correctness, preparation and difficulty recovery under existing eligibility rules. Keep manual acceptance out of protected assessments. Saving an alternative is a separate, explicit vocabulary edit. Undo removes the attempt’s credit and keeps any saved alternative and durable group unlock.
- Keep WanaKana and native IME behavior. Accept both du and dzu for づ, both di and dzi for ぢ, and preserve zu for ず and ji for じ.

## v0.12.3 preparation and exams

- Aim for ten eligible unfinished scored requirements in both progressive group and full-pack preparation. Cover distinct vocabulary first, then select additional unfinished types for the same words. Matching support stays unscored and shares the ten-distinct-word cap. Preserve newest-group priority and the 40% gate on the next continuation.
- The v0.12.3 official exam format used five types. Preserve its saved assignments, grades and earned access. For the current four-type format, use the v0.13.0 policy below.
- Protected deferred exam submissions advance atomically and immediately, including Skip and the last answer. Use Continue and Finish exam for typed or constructed submissions. Preserve immediate ordinary practice feedback and existing custom exam options.
- Keep visually indistinguishable horizontal-line distractors off new Word building boards. Preserve required multiplicities, accepted alternatives, and saved boards.
- Exam results prioritize score, grade, status, study metrics, exercise performance, and mistake review. Keep technical assessment terminology internal. Practice mistakes uses incorrect and explicitly skipped answers, current eligible content, and the ordinary practice engine. Keep earlier exam history accessible without equating different formats or pack contents.

## v0.12.4 progressive recovery and introduction results

- Route all guided reads and writes through saved group order and the same preparation gate. A later assigned group only becomes current after the preceding live group completes its initial activities and has access. Treat empty or incomplete scopes as insufficient evidence for the unavailable-exercise exception. Determine availability from the entire introduced scope through the current group, including safe matching partners and authored examples.
- Preserve group and word identities, evidence, study time, valid paused snapshots and durable unlocks. Defer a premature group in place and resume from prior preparation. Preserve its introduced vocabulary. Reuse an existing group before assigning new membership.
- Show shared Session results for normal guided completion. Report independent checked accuracy when available and identify introduction study time by scope. Resume interrupted work directly. Use Next group unlock as the primary progressive preparation indicator and show actual preparation on every introduced group card and retain word and exam preparation in detail views. The bar reaches 100% at the unrounded 40% gate or a confirmed unavailable-exercise unlock.

## v0.13.0 learning methodology

- Keep nine active practice types plus Vocabulary introduction. Meaning in context duplicated Meaning recall in actual study. Keep its saved identifier, authored content, historical questions and evidence readable. Use the active catalog for new exercises and normalize old preferences at launch.
- Use one qualifying initial success per applicable exercise. The weights are Matching pairs 5, Japanese → English 4, English → Japanese 5, Meaning recall 14, Word building 15, Kanji reading 14, Mental recall 20, Sentence completion 16 and Scaffolded completion 7. Normalize by the applicable total. Keep separate credit, valid historical successes and durable progression. Compare session gains with the same weights on both sides.
- Use flexible, per-word priorities. Favor recognition early and independent recall as evidence grows. Favor Scaffolded completion before Sentence completion when an authored example is eligible. Keep softer priorities, question variety, earlier-group review and the 40% gate. A Mental recall Knew it rating means the learner recalled both meaning and reading and can satisfy only Mental recall.
- New official exams target 50% Meaning recall, 20% Word building, 15% Kanji reading and 15% Sentence completion. Plan across the entire exam using eligible authored examples. Preserve saved exams, earned access, grades and the 90% learned threshold. Identify earlier formats in history.

## v0.13.1 guided learning and Pack Overview

- End initial guided practice at Session results. Continue only on learner action using the existing weighted preparation gate. Preserve initial question counts, adaptive exercise selection, earlier-group eligibility and the official exam.
- Project legacy Recall check groups as finished with initial practice. On learning continuation, retire active check sessions while preserving session snapshots, earned preparation, attempts and study time. Retain the old fields for backups and synchronization. Preserve genuine guided practice interruptions.
- Show actual preparation on every introduced group card and the normalized Next group unlock above the cards. Label only the immediate next group Next group, including an existing saved assignment.


## v0.13.4 active learning and kana input

- Name the initial group steps Introduction and Practice. Use the two-step indicator during those activities. Preserve the existing adaptive initial practice planner, familiarity choices, earlier review, preparation gate and Session results.
- Active exercises share a compact header with Save & exit and activity context. Desktop retains Session options. On phones, Undo, Reveal answer and Finish session sit in the bottom controls when available. Save & exit preserves unfinished work. Finish session retains its confirmation and existing semantics. Keep pack details in overview pages or desktop Session options and assistance beside the relevant prompt.
- Display completed kana during Latin predictive composition in automatic romaji mode. Preserve the browser's composition range and native Japanese candidates, direct Latin mode, editor selections, answer autofocus and shortcuts. Chromium composition events and resized viewports are separate checks from physical Android verification.
