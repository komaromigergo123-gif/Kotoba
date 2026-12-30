# Design study verification

[Review guide](README.md) · [Research](RESEARCH.md)

Tested the isolated code in `66af6eb`, based on released v0.17.7 `39401af`. Linux, Chromium, two CPU cores, local Vite builds and synthetic browser profiles. The final documentation adds links and two cat-off captures only.

## Reproduce

Run the [launch steps](README.md#open-the-comparison), then in a second terminal at the repository root run the following. Use Playwright's Chromium (`npx playwright install chromium` if needed) or set `KOTOBA_TEST_CHROMIUM` to an installed executable. Here it was `/usr/bin/chromium`.

```sh
npx tsc -p design-study/tsconfig.json
npx prettier --check "design-study/*.{ts,tsx,css,html,json,mjs}" design-study/public/gallery/index.html
node design-study/journeys.mjs
node design-study/audit.mjs
node design-study/timing.mjs
```

All passed. Timing is descriptive, with no pass threshold. Add `--capture` to audit to regenerate the curated default gallery and write second-theme captures to ignored `artifacts/review/`. Rebuild to serve updated stills.

* **Journey checks.** All four concepts at 390 × 844 touch and 1280 × 720 keyboard completed the ten-activity session, including selection, input, rating, matching, building and results. Additional paths covered Undo, reveal, finish confirmation, in-memory resume, hints, editing, search, pack overview, statistics, simulated composing Enter, kana conversion and a 430px-high simulated keyboard viewport. Verified saved appearance and reset, design and device switching with a typed draft, cat visibility, low-contrast handling, invalid preference fallback, manual input, recovery and a deferred retry through results. Checked for external requests, page errors and unexpected IndexedDB databases.
* **Geometry.** 22 states × 4 concepts × 6 sizes, plus the opposite light/dark mode at the two gallery sizes. All 704 passed the instrumented checks. Sizes were 360 × 800, 390 × 844, 412 × 915, 1280 × 720, 1440 × 900 and 2560 × 1440. Checks include horizontal overflow on the measured elements, button dimensions and names, response area, footer bounds, action order, progress and prompt displacement. The checks allow long feedback to scroll.
* **Visual inspection.** Reviewed desktop and phone contact sheets for all 22 states in both appearances, with larger captures for selected states and iterations. Corrected the 360px Playback action, Cadence's desktop action order, an unintended desktop recentering in Refined, Japanese fallback ambiguity and input labeling. Reworked Cadence into a split desktop exercise with a single phone list. Added a segmented history control to Playback. The gallery decoded all 176 images in Chromium, filtered by screen and opened an individual prototype. Other dialogs, fonts, custom colors and keyboard configurations were sampled, not exhaustively inspected.
* **Release reference.** Ran `npm run build` on unmodified main code and served it at port 5497. Used `scripts/inspect-browser.mjs` with a route/exercise filter and the project Playwright fixtures. It captured 260 screens, with 25 passing cases, six built-in skips and five dialog timeouts. The filter skipped a confirmation step needed to close More actions. Reran the full dialog group via the inventory config with the dialog filter, five passed and one built-in skip. Separately stepped through Quick practice and opened history. The gallery includes 44 selected release stills. No production tests were weakened.
* **Limits.** No physical phone, actual software keyboard, audible voice or sound check, real learner study, account, hosted service, sync, backup, PWA upgrade or full product release suite. This work changes only an isolated prototype and documentation. No release or data operation was requested.

## Prompt stability

CSS pixels from the top of the 390 × 844 study viewport, rounded. The same coordinates held within each design for Japanese → English, Type the meaning, Type the reading, correct and incorrect. This checks alignment across different question states. Longer content can naturally push the answer down. The answer measurement is the top of the response area, which includes the language label for typed questions.

| Concept | Word center | Response top |
| --- | ---: | ---: |
| A · Refined | 315 | 404 |
| B · Cadence | 285 | 374 |
| C · Paper | 313 | 402 |
| D · Playback | 311 | 396 |

## Performance

The built comparison and study together use about 107 kB gzipped JavaScript and 10 kB gzipped CSS, before fonts. No new runtime package or animation framework. The browser requests fonts as used. Latin subsets are 15–54 kB and Japanese subsets are 45–95 kB each. Gallery and reference images are separate review assets. The answer input owns its keystroke state. A production transcript should cap visible history, particularly on less powerful phones.

Chromium at 390 × 844 with 4× page CPU throttling. Two runs of 30 measurements per design after two warm-ups. Each sample clicks a correct choice, continues into a typed question, then undoes. Time starts at scripted click and ends with the first observed DOM mutation producing the requested state. Results in milliseconds, median / 95th percentile.

| Design | Answer, run 1 | Continue, run 1 | Answer, run 2 | Continue, run 2 |
| --- | ---: | ---: | ---: | ---: |
| A | 8.4 / 13.9 | 19.0 / 29.3 | 17.5 / 39.5 | 41.8 / 66.3 |
| B | 15.3 / 42.3 | 31.4 / 105.8 | 13.1 / 32.0 | 30.1 / 52.7 |
| C | 10.7 / 24.7 | 19.5 / 29.1 | 13.1 / 36.8 | 31.5 / 48.4 |
| D | 12.9 / 23.5 | 29.2 / 48.6 | 15.4 / 31.7 | 34.1 / 73.8 |

The slowest measured 95th percentile was 105.8 ms on Continue in B and dropped to 52.7 ms on repeat. Both the ranking and the outliers varied. These measurements exclude time to paint, input hardware, actual grading transactions, persistence and sync. They cannot establish a speedup over the [released performance data](../docs/audit/v0.17.7-performance.md). Recheck slow Continue transitions on target hardware with production workloads before adopting a layout.
