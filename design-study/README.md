# Kotoba · Four ways to study

[Research and sources](RESEARCH.md) · [Desktop comparison](DESKTOP.md) · [Mobile comparison](MOBILE.md) · [Verification and timings](VERIFICATION.md) · [Issue #26](https://github.com/komaromigergo123-gif/Kotoba/issues/26)

**I recommend Refined for the everyday interface, with Cadence as an optional desktop exercise layout.** Keep the phone's centered prompt and fixed actions. Paper has the strongest personality. Offer it as a complete preset, including the choice to turn the cat off. Try Playback's transcript in review before letting it compete with an unanswered question.

| Refined | Cadence | Paper | Playback |
| --- | --- | --- | --- |
| [![Home with recent vocabulary](public/gallery/phone-A-home.jpg)](public/gallery/phone-A-home.jpg) | [![Home with a recent word](public/gallery/phone-B-home.jpg)](public/gallery/phone-B-home.jpg) | [![Home with a book index](public/gallery/phone-C-home.jpg)](public/gallery/phone-C-home.jpg) | [![Home with a dialogue transcript](public/gallery/phone-D-home.jpg)](public/gallery/phone-D-home.jpg) |

## Open the comparison

Use Node.js 22.12 or later and npm. A fresh clone keeps your existing working tree untouched.

```sh
git clone --single-branch --branch codex/kotoba-design-study-26 https://github.com/komaromigergo123-gif/Kotoba.git Kotoba-study
cd Kotoba-study
npm ci
node design-study/serve.mjs
```

Open [the comparison](http://127.0.0.1:5260/) or the [side-by-side gallery](http://127.0.0.1:5260/gallery/index.html). If this branch is already checked out and dependencies are installed, only the last command is needed. Stop with Ctrl+C. The loopback server uses port 5260 and refuses to take over an occupied port. The production preview uses a different origin.

* **Compare in place.** Pick A–D, use the screen or exercise selector, then switch designs while typing. The question, draft and position stay in place. The phone and monitor controls give scaled 390 × 844 and 1440 × 900 views. Select the same device again to fit the window. Hide the toolbar for longer sessions. The gallery's Try links open individual designs without the toolbar.
* **Compare the release.** Current toggles a read-only v0.17.7 capture for the selected screen. It uses Kotoba's starter or test profile, with long pages cropped at 2050 px. The four live versions use identical, separately authored examples. Switching screens or exercise types can replace a sample session. Switching designs leaves it intact.
* **Study from the beginning.** Open Practice and start with all ten activities. The sample shortcuts jump to question four with earlier history, so Undo and the log have something to show. Answer incorrectly, Continue, and watch the denominator grow. Undo the attempt. Finish session asks for confirmation. The back arrow keeps the session available on Home in the same page.
* **Check the input cue.** Try [meaning](http://127.0.0.1:5260/?screen=exercise&kind=meaning) and [reading](http://127.0.0.1:5260/?screen=exercise&kind=reading). Both show 改札. Try “ticket gate” and “kaisatsu”. Toggle あ / A for manual input. In the [long sentence](http://127.0.0.1:5260/?screen=exercise&kind=sentence), try まにあった. In [English → Japanese](http://127.0.0.1:5260/?screen=exercise&kind=en), “work” has a medicine hint and a separate exclusion for 働く. Reveal, edit the word, change the prompt sense, save, then Undo the reveal. Hints can be turned off in Appearance.
* **Use the keyboard.** Enter checks typed text and continues feedback. Numbers select choices or tiles. Backspace removes the last tile. For pairs, use 1–4 on the left and A/S/D/F on the right. Use 1 or 3 for ratings. Alt+R reveals, Alt+Z undoes and Alt+P plays available pronunciation. An installed local Japanese voice is required for speech. Optional answer sounds use a short local tone.
* **Make it yours.** Appearance has six palettes, system/light/dark/OLED, custom colors, three Japanese faces, four interface faces, sizing, density and feedback options. A live sample updates as you change them. Low-contrast accent text falls back to a legible foreground. System reduced motion wins. Reset affects the selected concept. The toolbar cat switch works on Home and results. Compare Paper [with](public/gallery/desktop-C-home.jpg) and [without](evidence/1440-without-cat.jpg) the cat, or the [phone original](public/gallery/phone-C-home.jpg) and [phone without it](evidence/390-without-cat.jpg).

## What changes compared with the release

The current flow already offers a short path back into practice, good keyboard coverage and a persistent phone footer. Those are worth protecting. The clearest issue in my captures was the distance the eye had to travel. On a 390 × 844 phone, 水 moved from about y=205 when typing to y=455 for choices and y=300 after a miss. In A the word center stays near y=315, with the response starting near y=404. The argument for this change is strongest when alternating exercise types. See the [measured comparison](VERIFICATION.md).

| Direction | What I would keep | Where it loses | Relative production effort |
| --- | --- | --- | --- |
| **A · Refined** | Familiar violet rail and two Home panels, a clear pack identity, recent words, stable two-column choices and explicit typing cues. Least relearning. | The rail keeps drawing attention on desktop. Recent words may prime an upcoming answer. | **Lower** for styling. Medium for shared exercise geometry, small screens and feedback across modes. |
| **B · Cadence** | The desktop prompt stays on the left and the answer stays on the right. A borderless word browser, simpler rows and keyboard shortcuts reduce visual competition. Phones get one list of choices. | The mono face makes long translations wider. Split attention is a real cost for sentences. Four rows ask more of the thumb. | **Medium.** Keep one DOM order, measure both columns and test IME focus and tab order. |
| **C · Paper** | An editorial reading column, kana index, Mincho display type, warm paper and a still black cat give Kotoba a personal identity. | Index headers consume space. Fine strokes are weaker at small sizes on some screens. The mascot will divide opinion. | **Medium.** Typography, line breaks and font licensing need device testing. Static SVG is cheap. |
| **D · Playback** | The most direct connection to immersion. Select a line on Home, see it in context and listen. A segmented position indicator links to prior answers. The desktop log collapses to a button on phones. | Prior dialogue can disclose clues, and the transcript costs attention and rendering work. The sample train scene fits this pack better than arbitrary libraries. | **Higher.** Needs bounded history, spoiler rules, accessible playback and a useful fallback without art. |

I would combine A's navigation and phone geometry, B's optional quiet desk, C's typography choices and D's sentence replay on results. Keep matching, long text and editor previews on the same exercise renderer. Limit the default appearance page to the essentials. I would defer theme sharing, a gallery of backgrounds and per-state color editors.

## Boundaries

This branch is a design instrument. It has twenty words in four overlapping packs, fixed historical summaries, illustrative skill recovery, a finite practice queue and one deferred retry per missed initial item. Current-session answers drive results and history. Pack preparation and weekly statistics are examples. Matching is counted as a board here. Grading, distractors, hints, manual correction and scheduling are simplified. Existing launch conflicts, exams, import, persistence, synchronization and account flows are outside the study. Don't use these results to infer learning gains or grading parity.

The comparison uses React, Vite, CSS, local assets, the released Japanese input and phone breakpoint. It has no application entry point, service worker, sync client, account or database connection. Session edits live in memory. A reload clears them. Only appearance choices use namespaced session storage in this tab. The cat and train are original SVG drawings. The reference captures and galleries are loaded separately from the study bundle.

## After a direction is chosen

1. **Agree on the combination.** Review Home, a ten-question run and one long correction on the owner's phone and keyboard. Decide whether to retain the sidebar, how much prior context to show, default theme, mascot placement and assessment hint policy.
2. **Measure the release again.** Pin the selected revision and reproduce input mistakes, position drift, retry counts and Continue latency with identical synthetic histories. Retain the unmodified product as a control.
3. **Implement one shared exercise layout on a new authorized branch.** Keep the released engine, evidence, undo, shortcut dispatch, IME handling, editor previews and mobile footer. Use current position for bounded progress, separate completion evidence, and preserve unlimited and exam semantics. Check the full scope of #26 separately.
4. **Apply the chosen tokens and surfaces.** Introduce device-local, versioned appearance preferences with old-theme fallback, live preview and reset. Port the selected Home and library details incrementally. Decide how per-meaning hints survive older packs, edits, transfers and sync before persisting any. The lab's arrays are disposable.
5. **Validate and review.** Repeat the browser inventory, regression and compatibility checks. Measure real render, storage and sync latency with large synthetic libraries, then confirm physical reach, input, voice and fatigue on device. Review a release candidate separately. This prototype branch should never be promoted wholesale.
