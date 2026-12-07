# Kotoba — persistent project context

Reconciled on 2026-12-07 for Kotoba v0.13.5. Read this record of product decisions alongside the current code.

## How to resume development

- Read this file, AGENTS.md, package.json and the latest main commits before planning a patch. Inspect affected implementation and tests. The latest code is authoritative for implementation; this file is authoritative for recorded product intent unless the owner gives newer instructions.
- Do not infer the current version from chat history. Check remote main and local work, avoid overwriting uncommitted changes, and choose the next version from actual scope.
- For each release reconcile this file: mark completed backlog items, record new decisions and remaining issues, retain deferred/rejected ideas. Do not silently turn a suggestion into an approved feature.
- Keep prompts compact and actionable. Owner works through Codex and prefers Medium thinking + Standard speed for normal development; increase only when warranted. No implementation merely because a future idea is recorded.

## Product vision

A simple, efficient Japanese vocabulary trainer for voluntary learning. Prioritize vocabulary recognition, comprehension and recall that directly facilitate immersion in Japanese-language games and other personally chosen material. More engaging than flashcard grinding through varied retrieval exercises, but learning efficiency comes before gamification. One shared vocabulary library, reusable packs and meaningful evidence of actual reading, meaning and production ability.

## UX principles

- Use the approved minimal layout with compact cards, prominent titles, subtle surface borders, restrained purple accents and muted secondary information. Keep useful feedback and controls readily discoverable. Preserve light-theme contrast and practical mobile touch targets.
- Japanese words and English meanings should be large/readable. Reading hidden by default except introduction or explicit reveal; matching pairs show written Japanese without kana clutter. Speaker adjacent to Japanese text, with comfortable spacing, never leaking protected answers.
- Desktop practice supports answer autofocus, customizable bindings, and Enter or Space where appropriate. Show all applicable active bindings on desktop buttons. Give interactive icon-only buttons hover and keyboard-focus tooltips. Mobile practice hides shortcut labels and lets learners focus answers on tap. Use bounded vertical spacing with stable prompts and thumb-reachable primary controls. Ordinary Mental recall content should fit all three ratings without scrolling. Allow long content to scroll and preserve touch targets, safe areas, native Japanese IME, and matching and tile positions during interaction.
- Use consistent mobile button typography and center icons with their labels. Use concise, familiar feedback. Omit redundant contextual labels when the target is highlighted. Show ambiguity only when the board offers another accepted word. Explain specifically when a valid equivalent earns no preparation credit for the intended word.
- Packs opens to a searchable folder overview or the last opened folder on the device. Folders show unique active vocabulary across their packs. Unfiled packs is permanent. Open a folder to search its packs. Moving a pack keeps its learning history. Use wider, denser cards as decision surfaces with a clear stage, a prominent continuation action, a quiet Overview link and compact secondary actions. Put detailed preparation and exam history in Overview or their dialogs.
- Home is a quick continuation point for the most recently practiced pack, with portable recency. Show the action for its exact interrupted activity or next stage and summarize today's study time and distinct words practiced.
- Keep Packs and Practice distinct in navigation, session origin, results and return destinations even though they share an engine. Practice is unrestricted and may itself be pack-scoped. Preserve origin through reload/resume/sync.
- Results: Accuracy, Words practiced and Exam preparation where applicable. The owner approved the v0.10.1 results structure and weighted word progress after testing on Android. Pack practice results show current preparation and the change attributable to the session. New session generates fresh questions. Practice difficult words uses the existing difficulty classification. Exam results lead with score, grade, pack status and study metrics, then exercise performance and mistake review. Ordinary practice offers Reveal. Protected exams offer Skip and advance immediately.
- Settings categories follow actual purpose, not arbitrary placement. Application version/update/install belong together (Application, not Appearance). Keep learning, appearance, audio, keyboard, data/backups and account/sync logically grouped.
- Vocabulary entries support useful readings, English meanings/accepted alternatives and meaningful examples/translations. Distinct senses must not be merged merely because spelling matches. Archive is not deletion. Imports support preview, duplicate review, explicit overwrite/skip decisions including bulk actions, and preserve progress. Packs share global identities rather than duplicating learning evidence.

## Learning decisions (implemented baseline)

- Guided introduction uses small stable groups (default 10), alternating introductions and preparation before the official final exam. Finish early/save and resume accurately; don't mark incomplete groups complete. Use actual evidence, never fabricate mastery.
- A word's single visible preparation bar represents all applicable exercise requirements. No grinding only easy recognition to reach 100%. Independent reading, meaning and production matter; contextual requirements apply only when valid authored content exists.
- Preparation uses one qualifying initial success per applicable exercise, with the first initial observation per exercise, word and session. The denominator is the sum of applicable weights. Matching pairs 5, Japanese → English 4, English → Japanese 5, Meaning recall 14, Word building 15, Kanji reading 14, Mental recall 20, Sentence completion 16 and Scaffolded completion 7. Existing rules for manual acceptance, assistance, reveals and retries apply. Each exercise earns its own credit once.
- Nine active practice exercises plus Vocabulary introduction. Meaning in context retired after actual use showed that learners could answer from the highlighted word alone, duplicating Meaning recall. Preserve old attempts, exams, statistics, authored context and backups.
- Per-word adaptive sequencing favors recognition for unfamiliar words, then independent recall as evidence grows. Scaffolded completion can introduce contextual practice before independent Sentence completion. Priorities stay flexible, context requires valid authored examples, and every eligible unfinished preparation requirement can be selected.
- Default Mental recall asks the learner to recall both meaning and reading before checking the answer. Knew it means both, Partially knew includes one or an incomplete recall, and Did not know means neither. Historical evidence and explicit directional variants remain readable.
- Preparation starts with distinct words and adds further unfinished exercise requirements for each selected word to reach ten scored targets when eligible. Completed exercises can supply matching support only. Pack practice caps distinct words at ten including support; the candidate shortlist reaches 20 and unlimited batches retain targets. Learned packs use equal vocabulary weighting and all applicable exercises in ordinary continuation. Difficult-word practice remains targeted.
- Difficulty independent of preparation; repeated failures flag even mastered words, successful streak clears automatic difficulty. v0.8.0 uses two unsuccessful initial observations in last five valid observations for a skill and three consecutive independent successes in that skill. Recognition cannot clear recall weakness. Manual flag popup asks whether to remove automatically after a correct streak: Yes allows eligible recall streak after marking; No stays until manually removed; dismiss cancels. Existing manual marks remain persistent. Preserve undo and portable metadata.
- Word building replaces required written-form typing. Character-based vocabulary construction is approved. Handwriting, stroke order and general sentence-building games are outside the roadmap. Construction evidence is separate from unaided Japanese production. Historical typing still earns preparation credit. Unanswered typing questions in interrupted practice are converted on resume. Submitted feedback and ongoing protected assessments keep their snapshots.
- Sentence completion accepts the exact authored written and kana answers for that blank. A word’s primary reading applies when its written form is the literal blank. Authors supply kana for contextual inflections in accepted blank answers.
- The protected official exam tests each active word exactly once with equal scoring weight. Target 50% Meaning recall, 20% Word building, 15% Kanji reading and 15% Sentence completion, with eligibility-aware redistribution. Completion at 90% or above marks the pack learned. Prior formats preserve exam access, grades and learning achievements. Identify earlier formats and changed pack vocabulary in history.
- No spaced repetition, daily queues, due dates, XP, currencies, reward streaks, artificial waiting or time decay. Correct-answer streak for difficulty recovery is not a daily reward streak. Avoid adding minigames or customization without practical benefit.

## Current release baseline and verification

- v0.8.0: skill-specific preparation, difficulty recovery/popup, Home recency, session origin, simplified results, mobile controls; Dexie 9, backup/sync format 8.
- v0.8.1: ten-word pack practice cap and lower mobile controls.
- v0.9.0: portable native pack format, consistent file/JSON previews, library-wide duplicate review, exclusion exports, meaning-aware vocabulary/accepted alternatives, meaning-linked examples, contextual rotation, portable pack folders. Dexie 10 and backup/sync format 9; hosted SQL migration required.
- v0.9.1: moved update/install/version to Application settings, worker checks on launch/foreground/reconnect/request and prompt waiting-worker display; explicit safe reload; stabilized mobile prompt layout; compact pack cards and separate creation/search/folder/exclusion-export controls. Removed in-app AI generation and downloadable catalogue; native/spreadsheet transfers and external ChatGPT project files remain. No migration for this release. Latest commit reports 267 unit tests, build, browser journeys and installed v0.9.0 upgrade. Actual physical-device/live-service behavior is not established by emulation.
- v0.9.2: completed the focused-answer shortcuts backlog. Alt+R reveals, Alt+Z undoes and Alt+Shift+F shows eligible readings. Alt+F is a browser menu shortcut. R reveals outside text fields, Enter submits or continues, and Ctrl+Z keeps native undo in editors and session undo outside them. Explicit saved bindings take priority over conflicting defaults, including legacy Alt+R for reading. Keyboard settings reject new conflicts and reset to the new defaults. Desktop autofocus, touch behavior, IME and assessment protection remain in place. No data migration.
- v0.10.0: Word building, revised session metrics and experimental per-word results. Dexie 11, backup/sync format 10 and a hosted SQL migration. Historical typing can resume, and official exam history identifies the earlier configuration.
- v0.10.1 adds navigable pack folders, persistent device-local folder location, hover and focus tooltips, desktop shortcut labels, contextual kana answers and weighted preparation. Adaptive replacement now normalizes saved exercise configurations. Dexie 11 and backup/sync format 10 carry forward.
- v0.10.2 addresses the owner's phone spacing and button alignment findings, simplifies exercise progress and target cues, and improves equivalent-answer notices and feedback. Saved tile arrangements and the backup and synchronization formats carry forward. This patch needs no migration.
- v0.11.0 adds foreground-only Study time for answers, introductions, feedback, guided practice, exams and other active learning. It excludes historical elapsed durations, uses local calendar dates, and attributes time only to the actual pack activity. General practice stays unattributed to packs even when scoped to one or more packs. No inactivity timeout or live exercise timer. Study time stays independent of progression, selection, scoring and difficulty. Dexie 12, backup/sync format 11 and an owner-scoped Supabase migration preserve portable records and merge duplicate IDs across devices.
- The owner confirmed update detection, phone exercise spacing and mobile button alignment are satisfactory and that obsolete written-form typing appears fixed. Reopen these issues only when evidence shows a regression. The owner did not request historical time reconstruction.
- Older docs may contain outdated descriptions. Check source and release commits rather than treating historical sections as current.

## Open backlog

1. Some Word building boards remain genuinely ambiguous when the authored tiles already form another accepted word or a saved board contains its tiles. Keep those accepted answers and the learner-facing explanation.

## Deferred / not approved: integrated AI pack generation

Owner is undecided; do NOT implement or reintroduce in-app generation until explicitly requested. v0.9.1 intentionally removed it. External ChatGPT/native pack import remains the workflow.
If revisited: one plain-language request field and one generation action, no difficulty selector and no fixed user-facing word cap. Select all useful topic vocabulary irrespective of difficulty; batching/quotas handled internally with resumable results. Check whole library for duplicates, respecting genuinely distinct senses/readings; avoid reteaching existing terms. Useful natural Japanese examples and accurate English translations, readings, structured validation, optional dictionary checks and preview before import; never promise perfect semantic accuracy or exhaustive game script coverage. No extra subscription desired, no automatic paid upgrades. Prior ChatGPT hosted authorization and alternative provider eligibility/quotas were unresolved; verify current official terms and technical feasibility before implementation. Never expose API secrets or use unofficial account token workarounds.

## Technical and release workflow

- Local-first React/TypeScript/Vite/Dexie app with optional Supabase sync and Azure speech proxy. Existing desktop origin http://127.0.0.1:4173 and hosted https://komaromigergo123-gif.github.io/Kotoba/ are distinct installations. Preserve origin/profile, offline/PWA recovery, cached audio, stable identities, attempts, backups, settings, interrupted sessions and sync conflict recovery.
- Avoid new tech, dependencies, broad refactors, live cloud configuration changes, or schema migrations without a concrete reason. Server credentials never committed. Preserve old-reader/writer barriers and give exact migration instructions when necessary. Do not assume migrations are applied to a live project.
- Efficient verification: inspect targeted code once, use existing helpers, parameterized unit tests for policies and a few representative integrated journeys. Remove obsolete assertions and consolidate genuine duplication, not important coverage. Run focused tests during changes, maintained unit suite and production build at end; rerun affected checks after fixes. Historical PWA upgrade/recovery when startup, service worker, database or sync changes warrant it. Avoid repeated full runs, exhaustive screenshot tours, optional benchmarks or live endpoints without need. Mock and mute all audio tests; never consume Azure quota. Report what actually ran and distinguish physical devices/live services from emulation.
- For every application release, bump the version, update docs and context, and commit with a version-prefixed subject. Apply and verify any required production migration, then publish automatically through `main` and verify the remote commit and successful GitHub Pages deployment. Use a pull request if branch protections require it. If production deployment is blocked, push the release to the working branch and identify what is needed to finish publishing. Report concise changes, limitations, migration steps and user actions. Documentation-only context maintenance need not bump version or run application tests.
- This is a public repository: record product context only, no personal information, credentials or private learning data.

## v0.12.0 — Application interface and progressive group learning

- Use the v0.11.0 Packs design as the visual reference throughout Kotoba. Give desktop layouts room to group related information and use purpose-designed mobile rows, stacks and dialogs. Preserve the active exercises and session results.
- Home centers on the latest pack continuation, any interrupted independent practice and today's recorded activity. Practice centers on activities with separate setup and saved Quick Practice preferences.
- Vocabulary uses search, pack, tag, status, sort and archive controls. Learners can create and assign tags while editing, edit tags in bulk and manage Unicode tag names. JLPT and parts of speech have retired from active vocabulary and exports. Legacy files remain readable.
- Statistics emphasizes recorded study time, words practiced, checked accuracy by exercise and current difficult words. Mental recall ratings stay separate from checked accuracy.
- Normal guided continuation alternates introductions with weighted preparation of the newest group. The initial gate is 40% of the existing per-word preparation averaged across its active vocabulary. Introduced groups stay available, future vocabulary stays outside the guided practice pool, and unrestricted Practice stays available.
- Existing introductions, evidence, historical exam access, study time and interrupted snapshots carry forward. The next group is offered on continuation after the active session. Once recorded, the unlock survives undo and later eligibility changes.

## v0.12.1 — Exercise usability and answer acceptance

- Mental recall uses Check answer and natural introduction reveals use Continue. Both use the configured Continue bindings. Feedback advances with Continue, typed answers submit with Check answer, and Reveal answer is reserved for giving up. Desktop buttons list the applicable active bindings. Preserve native keyboard editing, IME, autofocus and protected assessments.
- Pack practice results show the whole-number preparation total plus the session’s preparation gain across the entire active pack. The gain uses percentage points and displays up to two decimals. Word progress uses the same weighted evidence comparison.
- Accept manually credits the current ordinary practice attempt under the usual correctness, preparation and difficulty rules and leaves vocabulary unchanged. Accept & save alternative explicitly saves the wording as well. The original automated verdict remains on the attempt. The earlier blanket exclusion is superseded for new acceptances. Historical overrides and protected assessments retain their scoring.
- Undo removes the answer and its credit using the single-step checkpoint. Explicitly saved alternatives and durably unlocked groups remain available. The v0.12.0 database and format-12 backups and sync RPC carry forward.
- Automatic romaji conversion supports du/dzu for づ and di/dzi for ぢ alongside the existing zu for ず and ji for じ.

## v0.12.2 — Matching rounds, Undo and kana input

- New matching practice aims for five distinct, unambiguous pairs. Prioritize pending targets and add introduced words from the current scope as needed. Keep filler separate from scored progress, keep the ten-word pack practice limit, and preserve saved rounds and assessment safeguards.
- Undo uses the enabled button's action and configured binding. A fresh, empty exercise answer field allows Ctrl+Z to undo the last answer. After any edit, including deletion back to empty, Ctrl+Z stays with native text editing. Plain letter shortcuts remain ordinary text in the answer field.
- Convert romaji hyphens and hyphens next to committed kana to ー. Preserve standalone punctuation, repeated vowels, native composition and the existing romaji aliases. No migration is required.

## v0.12.3 — Preparation and exams

- Aim for ten unfinished scored vocabulary requirements in group and full-pack preparation. Matching rounds can score several requirements on one screen. Keep up to ten distinct words including support. Prioritize the newest group and offer the next introduction after the active session at the existing 40% gate.
- Use the five-type official exam mix only for new exams. Keep earlier assignments and earned access. Deferred protected answers advance immediately after saving. Use Continue and Finish exam where correctness stays hidden.
- Keep horizontal lookalikes out of new Word building distractors. Preserve written distinctions, repeated target characters, accepted alternatives and saved boards.
- Exam results use prominent scores and grades, recorded metrics, exercise accuracy and readable answer review. Preserve assessment analytics internally. Practice mistakes starts ordinary practice from actual wrong or skipped answers using current eligible content.
- Database version 13 and backup/sync format 12 carry forward.

## v0.12.4 — Progressive group repair and guided introduction results

- A saved 76-word journey with two unfinished assignments reproduced the continuation problem. The old coordinator chose the first unfinished group before checking the previous group's gate. The old availability exception also accepted missing introduction evidence or an empty group scope. A fresh, fully introduced group with eligible unfinished requirements still needed 40% in the baseline. The original Zelda snapshot was not available for inspection.
- One eligibility-driven continuation uses the unrounded 40% gate, prioritizes the current group during preparation and keeps later words out of its practice. Premature assignments stay in place with their existing identity, introductions, vocabulary ratings, snapshots and evidence. Existing earned unlocks survive recovery, backup, undo and synchronization.
- The previous results renderer treated any early-finish marker as an interruption, even on a completed introduction. Completed activities use the shared Session results layout. Saved interruptions resume directly. The Next group unlock bar normalizes the current objective to 100% at the earned unlock and full-pack Exam preparation returns after the final introduction.
- Database version 13 and backup/sync format 12 carry forward.

## v0.13.0 — Learning methodology

- Recalculate preparation under the active weights using existing qualifying evidence. Preserve durable group unlocks, earlier exam access and learned packs. Keep the 40% newest-group gate and the normalized Next group unlock indicator. Continue assigning some practice to earlier introduced groups within the ten-word cap.
- Preserve existing Meaning in context snapshots and results. New sessions and preferences omit it. A retired-only configuration starts Meaning recall. An interrupted exam retains all assigned questions. Resumed preparation keeps completed evidence and rechecks pending requirements as it advances.
- Dexie 13, backup/sync format 12 and recorded Study time carry forward. No migration is required.

## v0.13.1 — Guided learning and Pack Overview

- Show Session results immediately after initial adaptive guided practice. Learners choose whether to continue or return to the pack. Keep the 40% gate and all v0.13.0 exercise weights, practice priorities and official exam rules.
- Retire the separate Recall check. Existing active and paused checks carry forward as historical records. Preserve introductions, questions, attempts, preparation and study time. Genuine interrupted initial practice remains resumable. Dexie 13 and backup/sync format 12 carry forward.
- Give every introduced card its actual preparation bar and percentage, including the current group. Keep the normalized Next group unlock at the top. Label the immediate next group Next group whether or not its assignment is saved.

## v0.13.2 — Home and pack actions

- Keep Today to Study time and Words practiced. Use muted seconds alongside hours and minutes. Accuracy stays in Statistics.
- Show Difficult words directly on eligible pack cards. Apply the same difficulty classification to the introduced vocabulary within the pack's current guide scope and use the pack practice engine. Keep official exam retakes available as a secondary action when the current pack can sit another exam.
- Use the exact saved activity to distinguish Practice from Resume practice and to label interrupted introductions and exams. Keep the primary action and Overview at the bottom of every pack card. Dexie 13, backup/sync format 12 and the hosted RPC carry forward.

## v0.13.3 — Mobile input, audio and results

- Use the shared Japanese input for immediate conversion of committed romaji. Disable keyboard prediction hints in Japanese fields and leave native composition intact until commit.
- Reserve the speaker's violet highlight for playback. Place vocabulary and sentence speakers beside the Japanese they pronounce after feedback becomes available. Preserve protected prompts and deferred assessment feedback.
- Show Word progress inline after initial guided practice. Include earlier vocabulary practiced during the activity and label words that were only introduced. Exclude matching support and historical credit from activity gains.
- Distinguish enabled secondary actions from disabled controls in both themes. Dexie 13, backup and sync format 12, and the hosted RPC carry forward.


## v0.13.4 — Exercise layout and Android kana input

- Introduction and Practice are the learner-facing steps of initial group learning. Show both steps from the start of introduction and mark Introduction complete during the group's initial practice. The last revealed word offers Start practice alongside the existing familiarity options. The initial practice planner and Session results remain intact, including unfamiliar-word follow-ups and earlier-group review.
- Active exercises share the compact header, question progress and action layout. Pack-level details belong in overviews or Session options. Save & exit preserves unfinished sessions. Finish session retains the existing confirmed behavior. Later preparation, ordinary practice and exams omit the initial step indicator.
- Automatic romaji input should display completed kana before Android Latin composition commits. Preserve the keyboard's editing buffer during composition and convert the committed value with WanaKana. Native Japanese candidate selection and direct Latin mode retain their normal input.
- Dexie 13, backup/sync format 12 and the hosted RPC carry forward. Physical Samsung Keyboard verification is pending.

## v0.13.5 — Mobile exercise layout

- Put Undo, Reveal answer and confirmed Finish session in the mobile exercise footer according to existing eligibility rules. Keep the desktop Session options menu.
- Lower the mobile exercise content using bounded viewport spacing. Reserve room for the bottom safe area and let long questions or keyboard-resized sessions scroll in document flow.
