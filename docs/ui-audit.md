# Phase 3 UI audit and shared rules

Working record of the Phase 3 consistency project (deferred reviews L04–L07, findings A08–A10, A23, U01–U08 and U09+ in [STABILIZATION.md](../STABILIZATION.md)). It keeps the evidence a fresh session needs without repeating the audit. Status of every item lives in STABILIZATION.md; this file holds the detail.

## Capture inventory

`node scripts/inspect-browser.mjs` (against `npm start`) runs the Playwright inventory in `e2e/inventory/` and writes `artifacts/ui-inventory/` (ignored): one PNG per screen, `inventory.json`, `summary.json` and `classes.json` (every class rendered in any screen, for unused-CSS checks). `KOTOBA_INVENTORY_ONLY=<regex>` recaptures matching `device/theme/screen` names and merges them into the existing inventory; `KOTOBA_INVENTORY_OUT` selects another directory (e.g. `artifacts/ui-inventory-before`).

Matrix: phone 390×844 (touch), short phone 360×640 (touch, dark only), desktop 1440×1000; dark and light. Each phone capture of a typed exercise adds a keyboard-resized screen (viewport shrunk to 55% height with the answer focused). About 445 screens:

| Group | Screens |
| --- | --- |
| Routes | Home empty and with the starter collection, Practice, Vocabulary, Vocabulary with no search match, Packs, Unfiled packs, Statistics empty and with data, every Settings category, Pack Overview |
| Dialogs | Add word, Vocabulary details, Export, Filters (phone), Manage tags, Edit tags (bulk), Import vocabulary, New pack, Import pack, pack card actions, New folder, practice setup (Custom, Exam, Difficult words, Vocabulary review, Quick practice preferences), Quick familiarization, Word preparation, Import format, Reset all application data, Edit vocabulary (in practice), Session options menu (desktop), All answers; confirmations once themed (Stage 3) |
| Exercises | Every active exercise (Matching pairs, Japanese → English, English → Japanese, Meaning recall, Word building, Kanji reading, Mental recall, Sentence completion, Scaffolded completion), Vocabulary introduction, historical Meaning in context and written typing: question, keyboard-resized, selected, incorrect, correct, revealed and rating states where they apply; long-content variants of four exercises |
| Results | Session results, exam question and exam results (deferred, explicit skips), guided introduction, final introduction rating row, pack after Finish session |

Not reached by the synthetic run and covered by existing specs instead: Final exam history, Previous exam results and Group vocabulary need official pack-exam or completed-group history (`v012.spec.ts`, `settings-layout.spec.ts`); study-statistics "View all" needs more than five study days; Restore backup needs a backup file (`journeys.spec.ts`).

Measured per screen: horizontal overflow, font sizes in use, text under 12 px, touch targets under 44 px on phones (an input's associated label counts as its hit area), overlapping hit areas of distinct non-nested controls (excluding content beneath fixed navigation), words broken inside control labels (strings over 24 characters are authored text that must wrap), enabled controls that look disabled (opacity below 0.7), unnamed buttons and console errors.

## Stage 0 results (unchanged v0.13.5 interface)

445 screens, 0 console errors, no horizontal overflow on any captured screen (A23 needs a manually difficult word with a long meaning; see its test).

- **Text under 12 px:** desktop sidebar brand subtitle 9 px (every desktop screen), `kbd.shortcut-key` 10–11 px in exercises and dialogs, feedback secondary actions 11 px (`.feedback .btn-ghost`: Accept manually, Accept & save alternative), Vocabulary table headers 11.5 px, matching "Answer shown" labels.
- **Phone touch targets under 44 px:** Vocabulary row actions 41×42 (400 instances), row checkboxes 19×19, every dialog's action buttons 42 px tall (`.dialog-content .btn`), dialog Close 40×40, Manage tags icon actions 30×30, the kana toggle 50×40, single-kanji word links 27–44×59 wide, breadcrumb links 22–25 px tall, "Install a local Japanese voice" 26 px, checkboxes whose label is not associated (dialog checkboxes 16×16).
- **Broken words:** "Appearance" in the Settings category buttons at 390 px (U07).
- **Overlaps:** the kana toggle sits inside the answer field and the matching speaker sits inside its card corner; both are approved compositions with separate hit areas stacked above the field/card, kept (no mis-activation path: the stacked control receives the tap).
- **Native confirmations** cannot be captured (A10).

## Stage 1: CSS foundations

- **Unused CSS (A08):** removed by a PostCSS pass over the 63 verified classes; result pixel-identical on all 445 screens.
- **Tokens (A09, U14):** `:root` holds `--text-xs/sm/md/base/lg` (12/13/14/15/16 px), `--radius-sm/md/lg/xl/2xl/pill` (6/8/10/12/16/999 px), `--touch-min` and named colors and shadows; light values inherit unless overridden. Font sizes equal to a token use it; sizes within 0.6 px snap to the nearest token; sizes under 12 px became `--text-xs` (U06). Radii snap 4–6→6, 7–9→8, 10–11→10, 12–14→12, 15–20→16. Display and heading sizes (`clamp()` and sizes above 16 px) stay purpose-specific.
- **Duplicates:** a top-level selector redefined later is folded into its first rule only when no rule in between can affect the same property on the same element; 19 folded, 19 left because a later rule depends on their order. One fold that passed the static check changed the results grid (the element carries two classes) and was reverted. Merging repeated same-condition `@media` blocks was tried and reverted: it changed a guided screen while moving only a minority of rules.
- **Breakpoints (safeguard 1):** none merged. The set is documented by purpose: 560 px small-phone type, 600 px mobile navigation, 640 px compact content and phone active learning, 820/840/850 px tablet content and compact sidebar, 1000 px desktop composition, 1120/1150 px narrow sidebar and group grid, 1200/1600 px wide content; `width > 640px` was rewritten as `min-width: 641px`.
- **Verification:** 445-screen inventory before/after with pixel diffs; intermediate widths 480, 560, 600, 620, 700, 845, 900, 1000, 1100, 1180 and 1300 px compared between the original build, a tokens-only build and the folded build (fold: 0 changed screens). Intended differences: 12 px minimum text (brand subtitle wraps in the narrow sidebar below 1150 px; stage 2 restored one line at wider sizes), unified tints and radii. Found U16 at 700 px.

## Stage 2: shared controls

- **Touch rule (U05, U09, U10; safeguard 3):** one block at the end of `src/styles.css` for `(max-width: 600px), (pointer: coarse)` gives `.btn`, `.icon-button`, `.pronunciation-button`, row actions and word links `--touch-min` (44 px), checkbox labels and inputs 44 px height, and breadcrumb and inline links a 44 px hit area by padding with equal negative margin (layout unchanged). Context overrides that undercut it (dialog buttons 42 px, pack menu 40 px, Vocabulary row actions 41/42 px) were removed at their source. `IconButton` applies `.icon-button` itself. Vocabulary row checkboxes sit in a 44 px label. Verified by the inventory hit-area and overlap metrics (elementFromPoint at the edges of every target) and `e2e/ui-consistency.spec.ts`; the only remaining phone entry is the folder-card title link, whose real hit area is the whole card. Accepted overlaps by design: the kana toggle inside the answer field and the matching card speaker.
- **Settings categories (U07):** flex-wrap buttons sized to their labels with `white-space: nowrap`; desktop (≥1000 px) keeps the sticky single-column grid.
- **Final-introduction row (U08):** ratings stretch to equal height; the "Start practice" label is `nowrap` and shortcut badges wrap below it.
- **Speakers beside headings (U03):** `.ja-with-audio` wraps an `h2` (inheriting the prompt's type) and its speaker, used in Vocabulary details, guided introduction and Quick familiarization; the active-exercise prompt is not a heading and was unchanged.
- **Touch-opened dialogs (U13):** reproduced only when a dialog opens with no prior input (deep link or reload); a tapped opener already gave no ring. `Dialog` tracks the last input modality and, on a coarse pointer without keyboard use, focuses the dialog container (outline none) instead of Close. Keyboard opening still focuses Close; Escape and Tab order are unchanged.
- **Brand subtitle:** 10 px gap and −0.1 px letter spacing keep the 12 px subtitle on one line in the wide sidebar.
- **Verification:** affected inventory screens recaptured (settings, dialogs, vocabulary, packs, guided, practice, exercises); `settings-layout`, `guided`, `keyboard`, `mobile-layout`, `management`, `pronunciation`, `desktop-layout`, `quality` specs (83 passed); new `ui-consistency.spec.ts` (5 tests) fails on the stage 1 source and passes after.

## L04 — CSS and shared components (source review)

`src/styles.css` at the start of Phase 3: 4,933 lines, 1,031 rules, a chronological stack of patches (base, then era blocks "comfortable at browser zoom", "v0.6.0", "v0.7.2 desktop", settings, "application surfaces", exam results, shared active-learning layout) in which later blocks override earlier ones. Tailwind v4 is imported but no component uses a utility class; all styling is global classes. Theme: dark tokens on `:root`, light on `:root[data-theme='light']` (14 color tokens and a shadow); no type, radius, spacing or z-index tokens.

| Metric | Start of Phase 3 |
| --- | --- |
| Distinct `font-size` values | 96 (px, rem, em and ~30 `clamp()` forms); under 12 px: 10 px ×22, 11 px ×14, 9 px ×10, 8 px ×8, 7 px ×1 |
| Distinct `border-radius` values | 21 (buttons 7 px, inputs 6 px, icon buttons 5 px, pronunciation 6 px, kana toggle 0.4rem) |
| Literal hex colors outside the theme blocks | 55 (53 distinct), none with a light counterpart |
| `@media` conditions | 19 distinct in 36 blocks: max 560/600/640, 820/840/850, 1120/1150; min 641/841/1000/1200/1600; `width > 640px`; hover, pointer, reduced motion |
| Selectors defined in 3+ rule blocks | 85 (`.main` 8×, `.btn` 5 standalone blocks plus 50 contextual selectors) |
| `!important` | 9: 5 on unused selectors, 4 for reduced motion |

Unused class selectors (no static reference in `src`, not built dynamically, absent from every rendered screen in `classes.json`): `advanced-options`, `art-caption`, `art-cards`, `art-small`, `bottom-grid`, `card-action`, `chart`, `chart-grid`, `choice-grid`, `config-exercise`, `config-exercises`, `config-options`, `distribution-row`, `empty-symbol`, `encounters-panel`, `exercise-card`, `exercise-grid`, `exercise-options`, `exercise-skill`, `exercise-symbol`, `explore-panel`, `eyebrow`, `fatal`, `feature-copy`, `feature-note`, `global-quick-add`, `group-overview`, `home-actions`, `home-feature`, `home-quick-actions`, `input-note`, `japanese-prompt`, `knowledge-panel`, `learning-word`, `learning-word-row`, `local-indicator`, `matching-title`, `methodology`, `metric-breakdown`, `nav-label`, `notice`, `pack-learning-progress`, `pack-words`, `practice-config`, `progress-track`, `results-seal`, `resume-row`, `section-heading`, `self-assessment-summary`, `sentence-card`, `session-icon`, `session-row`, `skill-grid`, `skill-score`, `spaced`, `starter-banner`, `table-caption`, `tiny-square`, `tone-1`, `tone-2`, `topbar`, `wide`, `word-art`. Kept although not literal: `status-*` (`Vocabulary.tsx`), `feedback-*` (`ActiveSession.tsx`), `result-manual`/`result-revealed` (`ExamResults.tsx`), `lucide-*` and `recharts-*` (library output). Historical renderers (Meaning in context, written typing) render only classes present in `classes.json`.

Shared components (`src/components/ui.tsx`): `Button` (cva variants primary/secondary/ghost/destructive, no sizes), `IconButton` (tooltip wrapper around an unstyled `<button>`; callers add classes, so Vocabulary row actions miss the `.icon-button` touch rule — U05 root cause), `Dialog` (Radix; header with Close; focus returns to the opener), `ActionDialog`, `Empty`, `Field`. No confirmation component: 16 native `confirm()` calls (A10). Other shared controls: `Tooltip`, `PronunciationButton`, `ShortcutKey`, `UndoButton`, `ExerciseHeader`/`ExerciseActions`/`ExerciseProgress`, `ProgressLine`, `SummaryMetric`, `ResultHeading`/`ResultMetric`, `DifficultyButton`, `JapaneseInput`. Hand-written `btn` classes bypass `Button` on several `Link`s (Home, Practice, PackCard) and four buttons. Surfaces restate background/border/radius in 20+ parallel classes; three badge styles (`.status`, `.tag-chip`, `kbd`); `<progress>` styled globally plus four contextual overrides.

## L05 — Dialogs

All dialogs share `Dialog` (Radix): title, Close, scrolling content, focus return to the opener; `ActionDialog` for secondary information. Findings: action rows are hand-written per dialog (`.dialog-actions`, right-aligned, wrapping on phones), buttons inside dialogs are 42 px (U09); opening a dialog by touch focuses Close and shows its tooltip (U13); the Settings Restore and Reset dialogs have no busy state and can run twice (A10); PackLaunch stacks a native confirmation on its themed dialog (A10); titles disagree with their buttons ("Create a pack" from New pack, "Add a word" from Add word, "Edit example" for sentences; U15); confirmation buttons read Cancel, Keep paused or Yes/No for equivalent choices (U15). Native confirmations: see A10 (message, condition and consequence of each in STABILIZATION.md A10 evidence).

## L06 — Exercises, feedback and results

All active exercises render in `SessionQuestion` (`ActiveSession.tsx`) by render kind, with shared header, progress and bottom controls (`ExerciseActions`: Undo, Reveal answer, Finish session on phones). Intentional differences kept: choice and matching submit on tap; Word building keeps Check answer and Clear answer beside its tiles; Mental recall rates directly; Skip appears only in assessments and deferred exams, in its own row above the bottom controls. Findings: feedback status labels mix punctuation and wording ("Answer revealed." and "Accepted by you." beside "Incorrect", "Accepted manually"; U11); feedback secondary actions are 11 px (U12); shortcut badges under 12 px (U06). Audio sits beside the Japanese it speaks in every exercise and feedback row; three introductions put the speaker inside the heading (U03). Results: session results, guided group results and exam results use `ResultHeading`/`ResultMetric` or `dl.exam-metrics`; Return labels differ in capitalization (U15).

## L07 — Application-wide consistency search

Terminology: familiarity has four label sets (U01: raw values in Vocabulary details, Unfamiliar / Partially familiar / Already familiar in Quick familiarization, New to me / Partially knew / Already knew in introductions, Familiar/Unfamiliar in setup); Mental recall ratings have four (U02: exercise, `assessmentLabels`, Statistics, `PracticeMetrics`, shortcut descriptions). Controls: U05–U10 touch sizes, U07 label breaking, U08 rating row, three pressed-state looks (kana toggle, pronunciation, Settings categories; distinct semantics, kept distinct by owner safeguard 7, sharing tokens only). Colors: dark-tuned literals in primary/danger buttons, dialog border and overlay, toast and state tints (U14).

## Shared rules (target of Phase 3)

Owner safeguards (2026-12-07) apply to every rule: breakpoints merge only where behavior is equivalent (intermediate widths verified); exercise usability outranks uniformity; enlarged hit areas never overlap neighbors; pressed states may differ where semantics differ; bottom-control checks measure one-handed reach relative to the visible viewport, safe area and keyboard. Each rule moves to ARCHITECTURE.md (engineering) or PRODUCT_SPEC.md (user-visible) once implemented.

1. **Tokens.** Colors (including state tints, overlay, toast and button borders) have dark and light values; type scale with 12 px as the smallest readable size; radius and shadow scales; `--touch-min: 44px`.
2. **Breakpoints.** Phone ≤640 px, tablet ≤850 px, desktop composition ≥1000 px, wide ≥1200/1600 px, plus pointer, hover and reduced-motion queries; other widths only as documented exceptions.
3. **Buttons.** `Button` variants for every button and button-styled link; `IconButton` styles itself as `.icon-button`; on touch layouts every control's usable area is at least 44 px without enlarging icons; enabled actions never look disabled.
4. **Dialogs.** One `Dialog` with a shared action row: right-aligned Cancel then action on desktop; full-width stacked on phones with the action nearest the bottom (owner decision 2026-12-07); 44 px controls; titles match their triggers.
5. **Confirmations.** One themed confirmation (`useConfirm`) for every confirmed action: same conditions as before, Cancel plus an action verb, destructive styling where data is lost, initial focus on Cancel for destructive actions, Escape and Close cancel, a busy state that blocks repeat activation and closing until the action settles, and no unresolved promise or held lock on cancel or unmount.
6. **Audio.** Speaker controls are siblings beside the Japanese they speak, never inside headings or beside English.
7. **Terminology.** One label source per concept: familiarity (Unfamiliar / Partially familiar / Already familiar, owner decision 2026-12-07), Mental recall ratings (Did not know / Partially knew / Knew it), feedback status labels without trailing periods, consistent "Return to …" capitalization, sentence (not example) for authored sentences.
