# v0.14.10 review gallery

Synthetic starter data with one completed session, captured by the opt-in `e2e/gallery-v0.14.10.spec.ts` (`KOTOBA_GALLERY=1`) against the production build, Chromium 1243 headless, device scale 2. Widths: 1440×1000 (mouse), 820×1180 and 390×844 (touch); light and dark.

| Screen | What to check |
| --- | --- |
| `statistics-<width>-<theme>.png` | Today first and largest (study time, daily goal and progress bar, Sessions completed and Words practiced side by side, Edit goal), then History with the pack and date range filters |
| `home-<width>-<theme>.png` | Home's Today card with the same values; on 1440 and 820 the indicator without the Today label and Voice audio 12 px below it; on 390 no top bar and no space for it |
| `settings-audio-<width>-<theme>.png` | Voice audio volume in Settings → Audio, the same level as the top-bar slider |
| `practice-<width>-<theme>.png` | An exercise: on 390 the session header at the top with no top bar; on desktop and tablet the indicator and slider above the header |

Emulated viewports only; real phones, real touch and audible volume were not checked.
