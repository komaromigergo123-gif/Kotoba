# Product design and simplification audit (2026-12-15, review only)

Requested by owner issue #10 §7 after the v0.15.3 release. **Nothing here is implemented.** Each proposal needs owner approval. IDs `PD-01`… are stable for later decisions.

**Evidence.** I inspected the v0.15.3 screens captured by `e2e/v0153.spec.ts`: the pack card at 1280, 390 and 360 px in both themes, and Overview while learning and after passing at 1440 and 390 px. I also used the committed visual baseline screens (`docs/visual-baseline/screens/`: Home, Practice, Statistics, Session results, Settings → Learning, exercises, exam and dialogs) and read the route components. All captures are synthetic Chromium viewports, not physical devices. The baseline predates some v0.15 changes, so the layout findings for those screens should be confirmed against a fresh inventory before anyone implements them.

Priority: **H** blocks or slows a frequent task. **M** adds friction or duplication on a common screen. **L** is polish.

## Findings and proposals

| ID | P | Screen | Problem (evidence) | Proposal: keep / move / remove |
| --- | --- | --- | --- | --- |
| PD-01 | H | Home | Home has four headed blocks: Continue learning, Today, Quick actions, and four action cards. On a 390 px phone the cards fall below the bottom navigation, and two of them (Difficult words and Custom practice) just repeat Practice. The learner opens Home to continue, so one action should dominate. | **Keep** the Continue learning card as the hero. Its primary action should be the pack's real next step (Practice, Learn new words, Resume), with the stage line from the pack card. **Move** Today into one compact line under the hero (“14m today · 23 words · 2 sessions”) that links to Statistics. **Replace** the four cards with one row: Quick practice (primary or secondary), Difficult words (n), and Add word. Custom practice stays in Practice. |
| PD-02 | H | Practice hub | Quick practice, then an Activities grid with Difficult words, Custom practice and Vocabulary review. Each card has an icon, title, description and a Set up button, which is three nested levels for a choice of three. Vocabulary review is cut off at phone height. | **Keep** Quick practice as the hero, plus Preferences. **Replace** the activity cards with a plain list of rows (title, one-line description, chevron). A row opens its setup directly. Show the live difficult-word count on its row, like the pack card does. |
| PD-03 | M | Session results | The ordinary results page has three to five buttons of mixed styles in a centered wrap: New session, Practice difficult words, Return to Practice (ghost), Review mistakes, Undo. The order differs between ordinary, pack and difficult results, and on phones none of them sits in the thumb area. | Put the primary action (New session, Continue, or Practice difficult words again) in the phone action footer used during exercises, with Return below it. **Move** Review mistakes and Undo into a secondary row under the metrics. **Keep** the metrics row. |
| PD-04 | M | Statistics | Statistics repeats Today from Home (time, goal bar, two cards). It then shows History filters, four metric cards (Study time, Words practiced, Sessions completed, Accuracy), a Study time chart, Accuracy by exercise and Difficult words. With an empty or small library most of the page is empty states and a long list of “Not yet assessed”. | **Keep** History with its filters. **Collapse** Today into one row with Edit goal. **Merge** the four History cards into a single summary line. **Hide** Accuracy by exercise until at least one exercise has checked answers, and replace the long not-assessed sentence with “Not assessed yet: 8 exercises”. **Replace** the Statistics Difficult words block with the v0.15.3 Difficult words list, filtered by the selected packs, so recovery is visible in one consistent form. |
| PD-05 | M | Pack card / Packs | v0.15.3 fixed the duplicated grade and status. Two issues remain. The pack icon is a large decorative tile that carries no information, and the More actions dialog mixes learning items (Word readiness, Custom practice) with management. | **Remove** the decorative icon or reduce it to a small inline mark. **Move** Word readiness into Overview only, where it now lives. Rename the dialog to “Manage pack” and limit it to Add word, Move to folder, Export, Edit and Delete. Keep Custom practice in the Practice hub's pack selection. |
| PD-06 | M | Overview | In v0.15.3, Overview's primary action sits top-right on desktop but under the description on phones, out of thumb reach. Groups always appear as a grid of panels, even when a pack has only one group. | On phones, **put** the primary action in a bottom footer, as the exam entrance does. **Render** a single group as a plain list section rather than a lone card. Consider showing per-group difficult counts once the Difficult words list has proved useful. |
| PD-07 | M | Settings → Learning | Pack settings is a full form (pack picker, group size, objective, interaction, earlier vocabulary) inside global Settings, but it changes one pack. Learners look for it in that pack. | **Move** Pack settings into Overview → Manage pack → Learning preferences, without the pack picker. **Keep** a link from Settings → Learning (“Pack learning preferences are in each pack's Overview”). |
| PD-08 | M | Introductions and exercises | Exercise screens are well protected by regression tests and stay as they are. The open questions are about wording and progress: the header shows position n / N, and difficult-word practice now also changes difficulty, but nothing tells the learner during the session that a word recovered. | **Keep** the layout. **Add** a short feedback line when an answer completes a recovery (“水 is no longer difficult in Reading recall”). The data already exists, so this needs no policy change. |
| PD-09 | L | Exam and history | The entrance and navigator were redesigned in v0.15.2 and work. Exam history is a dialog of links that opens a full page, then returns to the pack, which loses the Overview context. | **Return** from historical results to the page that opened them (Overview), as the difficult-word results already do with `from=`. |
| PD-10 | L | Vocabulary | The row actions and bulk selection are dense but purposeful. A word's difficulty appears only as a flag toggle. | **Show** the same reason and streak chips as the Difficult words list in Vocabulary details, so manual marks and automatic weakness are explained in one place. |
| PD-11 | L | Dialogs | Nested flows still exist: Overview → Word readiness dialog → per-word rows, and Group → View words dialog → Word readiness. Both show the same per-word readiness rows. | **Keep** one Word readiness view with a group filter, instead of separate group and whole-pack dialogs. |

## What should stay as it is

- The one-handed phone action footer, matching and word-building stability, the exam navigator, and the conflict dialog policy (D29 C). These are recent, tested and aligned with the permanent requirements.
- The six-destination navigation. No screen justifies adding or removing a destination.
- Settings categories as URL-backed sections.

## Suggested order if approved

1. PD-01 (Home) and PD-03 (results footer). These are the most frequent screens and the biggest gain for one-handed use.
2. PD-02 (Practice list) and PD-04 (Statistics consolidation).
3. PD-05–PD-07 (pack management and preferences in Overview).
4. PD-08–PD-11 (polish).

None of these needs a migration, a format change or a scoring or progression change.

## Owner decisions (v0.16.0)

Owner issue #11 replaced these proposals with revised decisions, recorded as D32 in [STABILIZATION.md](../../STABILIZATION.md). They were implemented in v0.16.0:

| ID | Status in v0.16.0 |
| --- | --- |
| PD-01 | Done as revised: desktop dashboard with Continue learning beside a prominent Today, compact Quick practice, Difficult words (n) and Add word; phones stack them. Custom practice only in Practice. |
| PD-02 | Done: compact activity rows that open their setup, live difficult count. |
| PD-03 | Done: secondary actions near the metrics, primary action and Return in a sticky phone footer. |
| PD-04 | Done as revised: one summary panel, accuracy breakdown hidden until assessed, difficult-word count with an on-demand list grouped by pack or combined. |
| PD-05 | Done: no decorative icon, Manage pack with management only. |
| PD-06 | Done as revised: Overview is informational with tabs; no launch actions and no practice footer. |
| PD-07 | Done: Learning preferences in Manage pack; Settings links to them. |
| PD-08 | Revised: no in-exercise notices; results show session-specific difficulty changes. |
| PD-09 | Done: historical exam results return to Overview's Exams tab. |
| PD-10 | Revised: amber automatic and violet manual flags instead of a Vocabulary details redesign. |
| PD-11 | Done: one Word readiness list with a group filter. |
