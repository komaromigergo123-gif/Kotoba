# Visual baseline

Reference appearance and layout metrics of the stabilization interface after Phase 3 (application-wide UI consistency) on `stabilization/v0.14.0`, application version 0.13.5. Production still runs v0.13.5 `3c66075`; the Phase 1 baseline of that production interface is in the Git history of this directory. Use it to detect unintended visual change in later phases (L13 in [STABILIZATION.md](../../STABILIZATION.md)) and ordinary UI updates ([TESTING.md](../../TESTING.md)).

Contents:

- `summary.json`: metrics for every captured screen (481 screens): horizontal overflow, font sizes in use, text under 12 px, phone touch targets under 44 px measured on their actual hit area, overlapping hit areas, words broken inside control labels, enabled controls that look disabled and unnamed buttons, plus console errors and screens the synthetic run cannot reach.
- `screens/`: a curated subset of the full capture, listed below. The full set of screenshots, `inventory.json` and `classes.json` are regenerated on demand and stay in ignored `artifacts/`.

## Capture

```sh
npm ci
npm run build    # local-only configuration: no VITE_SUPABASE_* variables
npm start        # serves dist on http://127.0.0.1:4173; keep it running
node scripts/inspect-browser.mjs
```

The script runs the Playwright inventory in `e2e/inventory/` with fresh synthetic profiles, blocks every non-local request, mutes and mocks audio and writes `artifacts/ui-inventory/`. Screens, devices (phone 390×844 touch, short phone 360×640, desktop 1440×1000; dark and light; device scale 1) and the measured metrics are described in [docs/ui-audit.md](../ui-audit.md#capture-inventory). `KOTOBA_INVENTORY_ONLY=<regex>` recaptures only matching screens. Set `KOTOBA_TEST_CHROMIUM` to use another Chromium executable.

This baseline: Chrome for Testing 158.0.8127.88 headless, Playwright 1.65.1, Node 22.23.5, Linux, system fonts. The Phase 4 closing capture in the same environment matched it without a refresh (V43 in STABILIZATION.md). Pixel output depends on browser version and installed fonts, so compare screenshots from the same environment where possible and treat metric differences as the primary signal.

**v0.14.1 refresh (D09, U19; V62 in STABILIZATION.md):** `summary.json` and nine curated exercise and Finish session screens were recaptured at application version 0.14.1 in Chrome for Testing 158.0.8127.88 headless (the baseline environment). Only font-size sets changed (92 feedback screens and dialogs captured over them keep their question and omit repeated text); overflow, small text, touch targets, overlaps, broken words, dimmed controls and unnamed buttons are identical. The two guided screens differ by antialiasing only and were kept.

**v0.14.2 refresh (D10, U20, Session history; V67 in STABILIZATION.md):** recaptured at application version 0.14.2 with Chromium 1243 headless. `summary.json` is unchanged. Fifteen curated exercise, guided and Finish session screens were refreshed: the header now shows the Session history icon opposite Save & exit, and feedback sits a consistent gap below the answer (sentence completion correct is 10 px taller).

**v0.14.3 refresh (D13; V81 in STABILIZATION.md):** recaptured at application version 0.14.3 in Chrome for Testing 158.0.8127.88 headless (456 screens). The two `session-options` screens no longer exist because the menu was removed. Phone and short `dialog-setup-difficult` add a 13 px size; v0.14.2 shows the same in this environment, so it comes from the environment, not this patch. All other metrics are unchanged. `desktop-dark-exercise-matching-question.png`, `desktop-dark-guided-next.png` and `desktop-dark-guided-final-introduction.png` now show Finish session in the header, the pack line under the title and the block centered below the header. Phone screens are unchanged apart from antialiasing and were kept.

**v0.14.4 refresh (D14; V90 in STABILIZATION.md):** recaptured at application version 0.14.4 with Chromium 1243 headless (456 screens, the same 15 missing). Only font-size sets changed: the larger desktop sidebar (labels 16 px, brand 27 px) and exam results, whose mistakes moved into the Review mistakes dialog. All other metrics are unchanged. Refreshed: `desktop-dark-home`, `desktop-light-statistics`, `desktop-dark-dialog-confirm-delete-selected`, `desktop-dark-exercise-matching-question`, `desktop-dark-guided-next` and `desktop-dark-guided-final-introduction` (sidebar and exercise position), `phone-dark-exam-results` (grade, results by section, review actions), `phone-dark-dialog-overview-exam-history` (personal best) and `phone-dark-dialog-previous-exam-results`.

**v0.14.4 review refresh (A56; V91 in STABILIZATION.md):** `phone-dark-dialog-overview-exam-history` and `phone-dark-dialog-previous-exam-results` recaptured by the `progression.spec.ts` journey: each entry shows correct of total, and the earlier-format exam is marked Earlier best instead of Personal best because it is not comparable with the current exam format.

**v0.14.5 refresh (D18, T6; V99 in STABILIZATION.md):** recaptured at application version 0.14.5 with Chromium 1243 headless (481 screens: the 456 earlier screens plus 25 official final exam screens from the new inventory journey; the same 15 missing). The 456 earlier screens are metric-identical. `phone-dark-guided-final-introduction` and `desktop-dark-guided-final-introduction` now show the three ratings with “Practice begins after this word.” instead of the combined Start practice button. Added `phone-dark-official-exam-question` and `desktop-light-official-exam-results`. The phone marker touch targets (40×44 px) are recorded as U21. After the owner decision, the markers are 44×44 px: the six phone and short-phone exam question and section-start screens report 0 small targets (other metrics unchanged), and `phone-dark-official-exam-question` was recaptured.

**v0.14.6 refresh (D19, daily study indicator; V104 in STABILIZATION.md; awaiting owner review):** recaptured at application version 0.14.6 with Chromium 1243 headless (511 screens: the 481 earlier screens plus 30 from the new “daily study indicator” journey, five states and the Today's study time dialog per device and theme; the same 15 missing; no console errors). Of the 481 earlier screens, 79 ordinary pages and dialogs over them add only the indicator's 12 px label and 14 px time to their font-size sets; overflow, small text, touch targets, overlaps, broken words, dimmed controls and unnamed buttons are identical. Every exercise, introduction and exam screen is metric-identical, and the curated exercise, guided and exam screens are pixel-identical, so learning layouts did not move. Refreshed: `phone-dark-home`, `phone-light-home`, `phone-dark-practice`, `phone-dark-vocabulary`, `phone-dark-packs-folders`, `phone-dark-pack-overview`, `phone-dark-statistics`, `phone-dark-settings-learning`, `desktop-dark-home` and `desktop-light-statistics` (indicator row at the top right). Added: `phone-dark-daily-study-partial`, `phone-light-daily-study-exceeded`, `desktop-dark-daily-study-reached`, `short-dark-daily-study-disabled`, `phone-dark-dialog-daily-goal` and `desktop-light-dialog-daily-goal`. The supplemental journey captures below were not recaptured; on ordinary pages they now have the indicator behind the dialog overlay.

**v0.14.10 refresh (D25; V131 in STABILIZATION.md):** recaptured at application version 0.14.10 with Chromium 1243 headless (511 screens, 0 console errors). The inventory's daily study journey now captures Statistics' Today on phones and opens the goal dialog from its Edit goal action, because phones have no indicator. Compared with the previous baseline, overflow, small text, touch targets, broken words, dimmed controls and unnamed buttons are identical, and overlapping targets have the same counts (their examples name the 58 px compact matching cards of v0.14.8). Only font-size sets changed: phone and short-phone pages and dialogs lose the indicator's 14 px time; desktop exercise screens gain it (the indicator in learning since v0.14.7); phone exercise screens gain 12 px (sentence furigana, v0.14.9); Statistics adds the Today section's large time; the phone daily-study screens now show Statistics. The 37 curated screens with an inventory source were refreshed (the phone top bar is gone; desktop shows the 12 px gap and no Today label). The five supplemental journey captures were not recaptured; on phones they still show the former indicator behind the dialog overlay.

**v0.14.11 refresh (D26; V132 in STABILIZATION.md):** recaptured at application version 0.14.11 with Chromium 1243 headless (511 screens, 0 console errors, the same 15 missing). Overflow, small text, touch targets, overlaps, broken words, dimmed controls and unnamed buttons are unchanged on every screen. Only 18 phone and short-phone sentence feedback screens lose the 12 px font size: the tested word's reading in the feedback sentence is now plain (kept in place but not visible) because the word's reading is shown above it. Refreshed curated screens show the phone action footer (Check answer, Reveal answer, Continue, Mental recall and introduction ratings above Undo and Finish session) and the lifted feedback; the desktop and exam screens differ only by capture timing.

**v0.14.12 refresh (D27; V133 in STABILIZATION.md):** recaptured at application version 0.14.12 with Chromium 1243 headless (511 screens, 0 console errors, the same 15 missing). `summary.json` is identical to the v0.14.11 baseline on every screen and metric, so it is unchanged. Refreshed curated screens: the guided introduction and keyboard screens whose prompt word is now centered by itself with its speaker beside it (`desktop-dark-guided-final-introduction`, `desktop-dark-guided-next`, `phone-dark-guided-final-introduction`, `phone-dark-guided-next`, `phone-light-guided-activity`, `phone-dark-exercise-ja-en-type-keyboard` and the two Finish session dialogs over a prompt) and `phone-dark-settings-learning` (the new Sentence furigana setting). Added: `desktop-dark-results` and `phone-dark-results` (Session results without Words practiced). Sentence screens in the inventory show only target readings, which were already hidden, so they look the same under On demand.

**v0.15.0 candidate refresh (D28; V134 in STABILIZATION.md):** recaptured on the v0.15.0 branch with Chrome for Testing headless (506 screens, 0 console errors, the same 15 missing). The five `dialog-setup-exam` screens no longer exist because the Practice exam activity was removed (PA-17); `dialog-import-format` is now captured from Vocabulary → Import and `dialog-word-preparation` from the renamed Word readiness action. Overflow, small text, touch targets, overlaps, broken words, dimmed controls and unnamed buttons are unchanged on every remaining screen; the phone Vocabulary list keeps 44 px word links when the reading is omitted (PA-29). Only font-size sets changed on 40 screens, all intended: the reveal-first introduction prompt (PA-08), Statistics without the repeated time cards (PA-16), Home and Statistics' Today at 0m (PA-23), the Audio settings headings (PA-12), the exam entrance limit in words (PA-18) and the import format dialog's new host. The curated screens were refreshed from the same capture.

## Compare

```sh
diff docs/visual-baseline/summary.json artifacts/ui-inventory/summary.json
```

Then view the curated screens beside the new capture of the same name, and any screen whose metrics changed. Explain every difference. Refresh the baseline only for intended, approved changes: copy `summary.json` and the files listed below from `artifacts/ui-inventory/` into this directory, update the capture details above, and record the refresh at L13.

Accepted entries in this baseline: the kana toggle overlaps the answer field and the matching speaker overlaps its card (approved compositions; the stacked control receives the tap), and the phone Packs "Unfiled packs" title link measures 25 px tall although its hit area is the whole folder card. The broad inventory missed Final exam history, Previous exam results and Group vocabulary. The [independent review captures](#independent-review-dialog-captures) use journeys that reach these states. Long unbroken Statistics meanings (A23) are covered by `release.spec.ts`.

## Curated screens

| File | Screen | Check |
| --- | --- | --- |
| `phone-dark-home.png` | Home with the starter collection | Activity cards, bottom navigation |
| `phone-dark-practice.png` | Practice activities | Card layout and actions |
| `phone-dark-vocabulary.png` | Vocabulary list | Row actions and 44 px touch areas (U05) |
| `phone-dark-packs-folders.png` | Unfiled packs | Pack cards, primary and secondary actions |
| `phone-dark-pack-overview.png` | Pack Overview | Stage, progress and breadcrumb (U05) |
| `phone-dark-statistics.png` | Statistics | Summary metrics, Mental recall labels (U02) |
| `phone-dark-settings-learning.png` | Settings → Learning | Category buttons with whole-word labels (U07), forms |
| `phone-dark-guided-next.png` | Guided introduction | Speaker beside the heading (U03), bottom controls |
| `phone-dark-guided-final-introduction.png` | Final introduction ratings | Familiarity labels (U01), the same three ratings as every introduction with “Practice begins after this word.” (D18), equal heights (U08) |
| `phone-dark-official-exam-question.png` | Official final exam question | Section progress, Previous/Skip/Next below the answer, markers below the controls, 44×44 px on phones (A55, U21) |
| `desktop-light-official-exam-results.png` | Official exam results, submitted incomplete | Status wording (D18), grade, results by section |
| `phone-dark-dialog-vocabulary-details.png` | Vocabulary details | Speaker beside the heading (U03), familiarity control (U01) |
| `phone-dark-dialog-confirm-finish-session.png` | Finish session confirmation | Themed confirmation, stacked buttons with the action at the bottom (A10, D06) |
| `phone-light-dialog-confirm-finish-session.png` | Same, light theme | Theme tokens in dialogs |
| `desktop-dark-dialog-confirm-delete-selected.png` | Delete selected words | Desktop confirmation: Cancel then destructive action |
| `phone-dark-exercise-ja-en-type-keyboard.png` | Typed exercise, keyboard resized | Input, submission and bottom controls within reach |
| `phone-dark-exercise-ja-en-type-incorrect.png` | Typed exercise feedback | Feedback labels and actions (U11, U12) |
| `phone-light-exercise-ja-en-choice-revealed.png` | Choice exercise revealed, light theme | State tints from tokens (U14) |
| `phone-dark-exercise-matching-selected.png` | Matching pairs | Stable cards, speaker placement |
| `phone-dark-exercise-word-building-selected.png` | Word building | Stable tiles, Check and Clear answer |
| `phone-dark-exercise-mental-ratings.png` | Mental recall ratings | Ratings visible without scrolling |
| `phone-dark-exercise-sentence-completion-correct.png` | Sentence completion feedback | Sentence audio beside the Japanese |
| `phone-dark-exam-results.png` | Exam results | Results metrics and Return label (U15) |
| `phone-light-home.png` | Home, light theme | Theme tokens |
| `phone-light-guided-activity.png` | Guided introduction (resumed), light theme | Theme tokens in practice |
| `desktop-dark-home.png` | Home | Sidebar, 12 px one-line subtitle (U06), composition |
| `desktop-dark-guided-next.png` | Guided introduction | Desktop practice layout, shortcut badges |
| `desktop-dark-guided-final-introduction.png` | Final introduction ratings | Desktop rating row (U08) |
| `desktop-dark-exercise-matching-question.png` | Matching pairs | Desktop board and shortcut badges |
| `desktop-light-statistics.png` | Statistics, light theme | Desktop data layout |
| `phone-dark-daily-study-partial.png` | Daily study indicator, partial progress | Accent ring, 14 / 20 min, Today label (D19) |
| `phone-light-daily-study-exceeded.png` | Indicator past the goal, light theme | Full green ring with checkmark, actual time |
| `desktop-dark-daily-study-reached.png` | Indicator at the goal, desktop | Top-right position beside the centered page |
| `short-dark-daily-study-disabled.png` | Goal off, short phone | Time without a target; slim top row |
| `phone-dark-dialog-daily-goal.png` | Today's study time dialog | Progress bar, Daily goal, Minutes per day, presets |
| `desktop-light-dialog-daily-goal.png` | Same, desktop light | Compact dialog width, pressed preset |


## Independent review dialog captures

The targeted journeys reuse a historical exam and retake, an assigned group, a generated full backup, and six synthetic study-time entries. They capture each dialog at 390 × 844 and 1440 × 1000 in both themes and check that the dialog fits the viewport without horizontal scrolling. The phone dimensions are responsive Chromium emulation. The files below are the curated dark phone views. The original 458-screen summary remains the broad inventory reference.

| Capture | Journey and state |
| --- | --- |
| [Final exam history](screens/phone-dark-dialog-overview-exam-history.png) | `progression.spec.ts`, Pack Overview with an older official exam. The same journey also captures the Pack card entry. |
| [Previous exam results](screens/phone-dark-dialog-previous-exam-results.png) | `progression.spec.ts`, a completed retake showing previous attempts and their format. |
| [Group vocabulary](screens/phone-dark-dialog-group-vocabulary.png) | `settings-layout.spec.ts`, the first assigned group's ten words. |
| [Restore backup](screens/phone-dark-dialog-restore-backup.png) | `management.spec.ts`, a valid downloaded backup at the destructive confirmation before any replacement. |
| [Study time by pack](screens/phone-dark-dialog-study-by-pack.png) | `study-time.spec.ts`, all six entries including general practice. |
| [Study time by exercise](screens/phone-dark-dialog-study-by-exercise.png) | `study-time.spec.ts`, all six exercises. |

Reproduce the supplemental views after a local-only build. Playwright writes all four layouts per dialog to `test-results/`.

```sh
npx playwright test e2e/progression.spec.ts e2e/settings-layout.spec.ts e2e/management.spec.ts e2e/study-time.spec.ts --grep 'official exam resumes|pack preparation and evidence|220-row contextual|study statistics opens'
```

**v0.16.0 refresh (D32; V138 in STABILIZATION.md):** recaptured at application version 0.16.0 with Chromium 1243 headless (572 screens, 5 missing previous-exam dialogs). The approved redesign changes Home, Practice, results, Statistics, pack cards, Overview, Settings, setup and the word editor; the Overview readiness and group dialogs were replaced by `pack-overview-difficult`, `pack-overview-exams`, `dialog-manage-pack` and `dialog-learning-preferences`, and the official-exam screens are captured for the first time. Refreshed or added: `desktop-dark-home`, `desktop-dark-results`, `desktop-light-statistics`, `desktop-dark-practice`, `desktop-dark-pack-overview`, `desktop-light-pack-overview-difficult`, `desktop-dark-settings-data`, `desktop-dark-dialog-setup-custom`, `desktop-dark-dialog-manage-pack`, `phone-dark-home`, `phone-light-home`, `phone-dark-practice`, `phone-dark-results`, `phone-dark-statistics`, `phone-dark-pack-overview`, `phone-dark-packs-folders`, `phone-dark-settings-learning` and `phone-dark-dialog-add-word`.

**v0.16.1 refresh (D33; V139 in STABILIZATION.md):** recaptured at application version 0.16.1 with Chromium 1243 headless (572 screens, the same 5 missing previous-exam dialogs, 0 console errors). Overflow, small text, touch targets, overlapping hit areas, broken words, dimmed controls and unnamed buttons are identical to v0.16.0 on every screen. `dialog-learning-preferences` is now `dialog-pack-settings`; six font-size sets changed (Settings section titles at 16 px on phone Audio and Data & backups, and Study preferences without the pack list). An intermediate capture found a 44 px corner control overlapping the phone Difficult words tile (D07); the final layout places it beside the tile. Refreshed or added: `desktop-dark-home`, `desktop-dark-practice`, `desktop-dark-dialog-setup-custom`, `desktop-dark-settings-data`, `phone-dark-home`, `phone-light-home`, `phone-dark-practice`, `phone-dark-settings-learning` and `phone-dark-dialog-pack-settings`.

**v0.16.4 refresh (D34; V142 in STABILIZATION.md):** `summary.json` is unchanged (572 screens). Only the curated `phone-dark-dialog-pack-settings.png` was recaptured: Pack settings adds Questions per session (presets 10, 20, 50 and Question count) below Words per group.
