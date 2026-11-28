# Kotoba · 言葉 · v0.2.2

A local Japanese vocabulary learning application for Windows and a modern browser. Practice whenever you choose, with active retrieval, authored context and useful feedback. No accounts, AI services, telemetry, streaks, XP or spaced repetition scheduling.

## Install and launch

Install Node.js 22.12+ and Google Chrome (Node 24 LTS recommended):

```powershell
npm.cmd ci
```

Double-click **Launch Kotoba.cmd**, or:

```powershell
npm.cmd run build
npm.cmd start
```

Keep the server terminal open. Kotoba runs offline after installation at **http://127.0.0.1:4173**. The server binds only to loopback and fails if the port is occupied. Use the same origin and browser profile to access your IndexedDB data. Fonts and runtime assets stay local.

## Practice

**Quick practice** uses your saved defaults. Use **Save as Quick Practice preferences** for intentional changes; starting an individual exercise, weak-word session, missed-word session or exam never overwrites them. Select Comprehension, Production or Balanced in Practice, or turn off adaptive selection and choose exercises directly. The exercise library contains matching, both choice directions, meaning recall, Japanese production, kanji reading, mental recall, meaning in context, and typed or scaffolded sentence completion.

Adaptive practice introduces unfamiliar vocabulary with its reading, meanings and available example. “I already know this word” records self-reported familiarity; it is not objectively correct recall. Unfamiliar words can receive recognition scaffolding; familiar words favor retrieval in weak or untested dimensions. Learning objectives break ties between equally weak dimensions.

Initial coverage uses a shuffled queue. Mixed order gives weak words weight 3, unpracticed words weight 2 and other words weight 1, without duplicating words. Every eligible word is covered before cycling. Unlimited batches preserve coverage and weighting and finish cleanly if the selected pool becomes empty.

Filtered unlimited batches stop at the current pool size before rechecking eligibility. Tiny adaptive pools introduce each word only once per batch and avoid identical adjacent exercises whenever another eligible interaction exists.

Incorrect/revealed answers may receive a delayed corrective retry. Defaults: three intervening questions and at most one corrective follow-up per word. Introduction follow-ups can also establish familiarity after that gap. Follow-ups need enough remaining questions; short sessions do not gain immediate repeats. Planned progress includes inserted follow-ups. These are configurable engineering hypotheses, not a validated memory model. No history timestamp schedules practice or reduces learning status.

Mental recall needs no typing: **Enter or Space** reveals, then **1** = Did not know, **2** = Partially knew, **3** = Knew it. Selecting a rating saves and advances immediately. Introductions also advance directly: **Enter or Space / 1** studies, **2** records familiarity. **1–4** selects a choice; **Enter or Space** advances feedback. **Enter** submits typed answers; Space stays available inside text fields. Held keys and native Japanese IME composition cannot submit or advance. Focused buttons keep their own activation. Optional timed advancement applies only to immediate correct feedback.

Matching needs only card selection: choose a Japanese card and its meaning, or use **1–6 / A–F**. Correct pairs stay completed with a check; incorrect cards briefly say “Try again” and stay available. No confirmation is required between pairs or at the end of a round. Attempts and progress save atomically; reload resumes completed pairs. Exams record each target once, with neutral Saved styling for deferred feedback.

Reading display has three preferences: **Hidden until requested**, **Show during new-word introductions only** (default), and **Always show where appropriate**. Ordinary practice starts without readings even for migrated users who enabled the old furigana setting. **Show reading / Alt+R** reveals only the current word/question and records reading assistance. Matching and reverse-choice cards never show readings automatically. Reading recall, Japanese answer prompts and protected assessments never expose the answer. Post-answer feedback includes readings.

Japanese answer fields offer a local **あ / A** toggle, enabled by default separately for production, reading and completion. [WanaKana](https://wanakana.com/docs/global.html) converts lowercase romaji to hiragana and uppercase to katakana while preserving incomplete syllables; submission finalizes a trailing n. English fields never convert. Toggle preferences survive reload. This is kana conversion only; use your system IME for required kanji. Accepted answers and kana policies remain unchanged.

Finish any session whenever you like. Reload resumes saved progress and feedback. Navigating away asks before marking an active session abandoned. Results and History offer detailed answer review and practice covering every missed word.

## Exams and assessment

Choose **Custom exam** in Practice to reuse the same engine with your vocabulary packs, exercise selection, count, objective and furigana preference. Feedback can be immediate or deferred. Deferred feedback hides correctness and solutions until the results.

The **Recall assessment preset** selects objective-appropriate recall exercises, samples distinct eligible vocabulary up to the requested count, disables furigana, hints and pre-submission reveals, and never retries failed questions. Recognition is reported separately if you manually include it. Repeat an assessment voluntarily on another occasion to gather independent evidence across sessions. Exams have no corrective retries.

## Authored sentences

Use **Sentences → Add sentence** to author an explicit target, the exact text before/inside/after its blank, translation, accepted context meanings, accepted blank answers, optional incorrect choices and explanation. **Preview questions** shows the generated prompts and accepted answers before saving. Editing/deleting sentences preserves historical question snapshots.

Optional contextual examples add three explicitly marked words and four authored sentences. They never create practice results or overwrite your entries. The original optional 60-word starter collection remains available on first launch.

Sentence completion normally includes its authored English translation to identify the intended expression; this is context, not assistance. An optional Japanese-only variant uses only sentences whose author checked “Sufficiently disambiguated for Japanese-only completion” (XLSX japanese_only = true). Contextual meaning recall withholds translations before submission. Japanese grammar, conjugations and blanks are never inferred. Author every valid conjugated form and kana alternative. Contextual meaning recall accepts only authored meanings. English recall uses normalized exact alternatives, not fuzzy or substring matching. For ambiguous English-to-Japanese prompts, explicitly stored words sharing that definition are accepted as equivalents; such a response does not credit independent correctness to the prompted or alternative vocabulary entry. Manual acceptance remains separate.

## Learning statistics

Six dimensions stay separate: recognition, meaning recall, Japanese production, reading recall, contextual understanding and contextual recall. Historical typing directions map to their justified dimensions without rewriting snapshots. Untested dimensions display unknown/sample size zero.

Independent accuracy = unassisted initial checked successes / eligible initial checked answers, including genuine incorrect answers. Independent recall and recognition are reported separately. Hints/readings, explicit reveals, skips, overrides, self-assessment, introductions, introduction follow-ups, equivalents and corrective retries do not dilute that denominator. No eligible answers means **Not assessed**. Corrective success = unassisted checked corrective successes / unassisted checked corrective answers. Assisted checked performance has its own denominator.

Mental recall reports full recall = Knew it / completed self-assessments, partial = Partially knew / completed self-assessments, and unknown = Did not know / completed self-assessments. For 15 known, 3 partial and 2 unknown, results show **75% / 15% / 10%**. Historical mental reveals are interpreted using their existing assessment metadata without rewriting history or creating objective correctness. Results, Home, History, word details and Statistics share these definitions.

Partial/unknown self-assessments, skipped/revealed answers, errors and assistance remain difficulty evidence for weak-word selection and conservative status. Known self-assessments reduce unnecessary recognition scaffolding but cannot establish objective Strong status or schedule corrective repetition. Status uses each dimension's last 20 attempts without time decay. Strong requires at least 12 distinct successful word/skill/session observations, six independent recall successes, recall evidence in at least three sessions, two tested successful dimensions and 85% overall and recall accuracy. Recognition or repeated answers in one session cannot produce Strong. See ARCHITECTURE.md for all rules.

Statistics shows sample sizes, assistance/retry/self-assessment counts, repeated incorrect alternative selections, and weak-dimension practice. These are conservative descriptions of observed performance, not memory probabilities.

## Vocabulary, imports and backups

Search/filter/sort vocabulary, edit words and assign multiple packs. Archive hides entries from new practice; Restore makes them active again. Both are available individually and in bulk. **Permanently delete** removes selected library entries, including archived/practiced words, after confirmation. It removes sentences targeting those words (or left without vocabulary) and detaches other sentence references. Recorded attempts and immutable historical snapshots remain in History, overall statistics and full backups; historical vocabulary text is retained. Affected active sessions end as abandoned with saved progress intact. Active library counts, pack membership counts and practice eligibility exclude deleted entries. Deleting a pack never deletes its words. Vocabulary, history and answer review use pagination; analytics groups attempts once instead of rescanning history per word.

Required vocabulary columns: japanese, reading, meanings. Optional: id, accepted_japanese, part_of_speech, jlpt, tags, packs, notes, source, readings. Multiple values use JSON string arrays, for example ["to eat","eat"]. Keep stable exported IDs to preserve history. Import provides **Overwrite all duplicates**, **Skip all duplicates**, and **Create separate entries for all duplicates**, with individual overrides, duplicate/unresolved filters, live planned counts and 50-row preview pages. A single existing candidate is linked automatically without overwriting content; multiple candidates require individual selection or creation of a separate entry. Duplicate suggestions never merge distinct senses automatically.

Overwrite preserves the existing ID, creation date, learning history and pack memberships, adds incoming packs, updates vocabulary content, and restores archived entries by default. **Keep overwritten entries archived if already archived** explicitly preserves their archive status. Candidate selections show Active/Archived and the planned restoration. Skipping never changes existing vocabulary or pack memberships.

XLSX contains Vocabulary, Sentences and Instructions sheets. Download the template from Import or Settings. Working examples are examples/vocabulary.xlsx and examples/vocabulary.csv. Sentences-only XLSX imports are supported with an empty Vocabulary sheet and existing vocabulary IDs.

Sentence columns: id, japanese, translation, vocabulary_ids, segments, tiles (legacy optional), target_vocabulary_id, target_surface, context_meanings, distractors, explanation, japanese_only (optional true/false author approval). See **examples/CONTEXT-PACK-GUIDE.md** for a complete pack-generation contract. Duplicate resolution remaps both vocabulary_ids and target_vocabulary_id transactionally for overwrites, separate entries and skips linked to existing vocabulary. Skipped archived targets remain ineligible for active contextual practice until restored; preview explains this. The whole import rolls back if a reference is unresolved.

Limits: 10 MB / 10,000 rows per worksheet. Imports validate before committing, reject XLSX formulas and render all imported content as text. Standard ExcelJS and openpyxl workbook layouts are covered, including inline strings, absolute worksheet relationships and namespace-prefixed SpreadsheetML. A local XML compatibility adapter handles ExcelJS's literal tag-name limitation without editing cell text. Unreadable/encrypted workbooks receive an actionable error. CSV formula protection is reversible and preserves Unicode/multiple values.

Use **Settings → Download full backup** regularly. Version 3 backups include all data and explicit historical references for permanently deleted vocabulary; restore these with v0.2.2 or newer. Version 1 (v0.1) and version 2 backups remain readable. Restore validates first, asks for confirmation, and replaces data in one transaction. Database version 3 is unchanged; the optional historical-reference field needs no table migration, data clearing or snapshot rewrite. Browser storage is not a filesystem backup; request persistent storage in Settings and keep separate backup files.

## Development and verification

```powershell
npm.cmd run dev
npm.cmd test
npm.cmd run build
npm.cmd run test:e2e
npm.cmd run examples
node scripts/inspect-browser.mjs
```

Playwright uses installed Chrome with fresh isolated contexts and the production server on the fixed origin. Tests never reset your normal browser database. The inspection script records screenshots, layout, console and external-request checks in artifacts/. Unit/integration tests use fake IndexedDB.

To rerun the synthetic memory-only benchmark:

```powershell
$env:KOTOBA_BENCHMARK = 'after'
npm.cmd test -- src/performance.test.ts
```

ARCHITECTURE.md describes schemas and extension points. AGENTS.md preserves the product constraints. VERIFICATION.md records actual measurements, tests and practical limitations.

## Practical limits

Single-device browser storage, no synchronization. XLSX parsing and full-backup validation run on the main thread; unusually large files can pause the interface. Restore files are capped at 50 MB. Unlimited session snapshots grow with practice length. Native IME coverage uses browser composition events rather than every Windows IME. Sentence quality and sufficient contextual disambiguation require author review; Kotoba does not infer arbitrary Japanese grammar. Old v0.1 data cannot reconstruct unrecorded assistance or retry details; new attempts retain explicit provenance.
