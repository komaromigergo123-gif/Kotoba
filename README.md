# Kotoba · 言葉 · v0.2.0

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

**Quick practice** uses your remembered preferences. Select Comprehension, Production or Balanced in Practice, or turn off adaptive selection and choose exercises directly. The exercise library contains matching, both choice directions, meaning recall, Japanese production, kanji reading, mental recall, meaning in context, and typed or scaffolded sentence completion.

Adaptive practice introduces unfamiliar vocabulary with its reading, meanings and available example. “I already know this word” records self-reported familiarity; it is not objectively correct recall. Unfamiliar words can receive recognition scaffolding; familiar words favor retrieval in weak or untested dimensions. Learning objectives break ties between equally weak dimensions.

Initial coverage uses a shuffled queue. Mixed order gives repeated-error words weight 3, unpracticed words weight 2 and other words weight 1, without duplicating words. Every eligible word is covered before cycling. Unlimited batches preserve coverage and weighting and finish cleanly if the selected pool becomes empty.

Filtered unlimited batches stop at the current pool size before rechecking eligibility. Tiny adaptive pools introduce each word only once per batch and avoid identical adjacent exercises whenever another eligible interaction exists.

Incorrect/revealed answers may receive a delayed corrective retry. Defaults: three intervening questions and at most one corrective follow-up per word. Introduction follow-ups can also establish familiarity after that gap. Follow-ups need enough remaining questions; short sessions do not gain immediate repeats. Planned progress includes inserted follow-ups. These are configurable engineering hypotheses, not a validated memory model. No history timestamp schedules practice or reduces learning status.

Mental recall needs no typing: **Space** reveals, then **1** = Did not know, **2** = Partially knew, **3** = Knew it. Self-assessment stays separate from objective correctness. Other keyboard controls: **1–4** for choice; **1–6 / A–F** for matching; **Enter** checks/continues. Japanese IME composition does not submit. Optional automatic advancement after correct answers is available in Practice.

Finish any session whenever you like. Reload resumes saved progress and feedback. Navigating away asks before marking an active session abandoned. Results and History offer detailed answer review and practice covering every missed word.

## Exams and assessment

Choose **Custom exam** in Practice to reuse the same engine with your vocabulary packs, exercise selection, count, objective and furigana preference. Feedback can be immediate or deferred. Deferred feedback hides correctness and solutions until the results.

The **Recall assessment preset** selects objective-appropriate recall exercises, samples distinct eligible vocabulary up to the requested count, disables furigana, hints and pre-submission reveals, and never retries failed questions. Recognition is reported separately if you manually include it. Repeat an assessment voluntarily on another occasion to gather independent evidence across sessions. Exams have no corrective retries.

## Authored sentences

Use **Sentences → Add sentence** to author an explicit target, the exact text before/inside/after its blank, translation, accepted context meanings, accepted blank answers, optional incorrect choices and explanation. **Preview questions** shows the generated prompts and accepted answers before saving. Editing/deleting sentences preserves historical question snapshots.

Optional contextual examples add three explicitly marked words and four authored sentences. They never create practice results or overwrite your entries. The original optional 60-word starter collection remains available on first launch.

Japanese grammar, conjugations and blanks are never inferred. Author every valid conjugated form and kana alternative. Contextual meaning recall accepts only authored meanings. English recall uses normalized exact alternatives, not fuzzy or substring matching. For ambiguous English-to-Japanese prompts, explicitly stored words sharing that definition are accepted as equivalents; such a response does not credit independent correctness to the prompted or alternative vocabulary entry. Manual acceptance remains separate.

## Learning statistics

Six dimensions stay separate: recognition, meaning recall, Japanese production, reading recall, contextual understanding and contextual recall. Historical typing directions map to their justified dimensions without rewriting snapshots. Untested dimensions display unknown/sample size zero.

Independent correctness excludes hints, reveals, manual overrides, self-assessment, introductions, equivalent answers and corrective retries. Status uses each dimension's last 20 attempts without time decay. Strong requires at least 12 distinct successful word/skill/session observations, six independent recall successes, recall evidence in at least three sessions, two tested successful dimensions and 85% overall and recall accuracy. Recognition or repeated answers in one session cannot produce Strong. See ARCHITECTURE.md for all rules.

Statistics shows sample sizes, assistance/retry/self-assessment counts, repeated incorrect alternative selections, and weak-dimension practice. These are conservative descriptions of observed performance, not memory probabilities.

## Vocabulary, imports and backups

Search/filter/sort vocabulary, edit words, assign multiple packs, archive referenced words and manage packs. Deleting a pack never deletes its words. Vocabulary, history and answer review use pagination; analytics groups attempts once instead of rescanning history per word.

Required vocabulary columns: japanese, reading, meanings. Optional: id, accepted_japanese, part_of_speech, jlpt, tags, packs, notes, source, readings. Multiple values use JSON string arrays, for example ["to eat","eat"]. Keep stable exported IDs to preserve history. Duplicate suggestions never merge distinct vocabulary automatically; explicitly choose skip, create separately or an existing update target.

XLSX contains Vocabulary, Sentences and Instructions sheets. Download the template from Import or Settings. Working examples are examples/vocabulary.xlsx and examples/vocabulary.csv. Sentences-only XLSX imports are supported with an empty Vocabulary sheet and existing vocabulary IDs.

Sentence columns: id, japanese, translation, vocabulary_ids, segments, tiles (legacy optional), target_vocabulary_id, target_surface, context_meanings, distractors, explanation. See **examples/CONTEXT-PACK-GUIDE.md** for a complete pack-generation contract. Duplicate resolution remaps both vocabulary_ids and target_vocabulary_id transactionally. A skipped unknown target needs explicit resolution; the whole import rolls back if a reference is unresolved.

Limits: 10 MB / 10,000 rows per worksheet. Imports validate before committing, reject XLSX formulas and render all imported content as text. CSV formula protection is reversible and preserves Unicode/multiple values.

Use **Settings → Download full backup** regularly. Version 2 backups include all data; v0.1 version 1 backups remain readable. Restore validates first, asks for confirmation, and replaces data in one transaction. Database version 2 migrates in place without clearing user data or rewriting historical snapshots. Browser storage is not a filesystem backup; request persistent storage in Settings and keep separate backup files.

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
