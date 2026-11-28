# Verification · Kotoba v0.3.2 · 2026-11-28

Verified on Windows, Node.js 24.18.0, npm 12.0.2 and installed Google Chrome. Vitest uses fake IndexedDB; browser journeys and visual inspection use fresh isolated Chrome contexts. The restart journey uses its own ignored profile. The user's normal browser profile, vocabulary and database were never reset or modified. Synthetic fixtures are verification data, not learning outcomes.

## Final checks

| Check                                                                                 | Actual result                                                |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `npm.cmd test`                                                                        | 142 tests passed in 13 files; 4.27 seconds                   |
| `npm.cmd run build`                                                                   | Strict TypeScript and Vite passed; Vite build 9.16 seconds   |
| Standalone strict TypeScript check of all five changed E2E specifications and imports | Passed                                                       |
| Complete `npm.cmd run test:e2e` against finished production assets                    | 55 installed-Chrome journeys passed; 1.9 minutes             |
| `node scripts/inspect-browser.mjs`                                                    | 67 route/state/viewport checks; no horizontal page overflow  |
| Inspection page errors / console errors / external requests                           | 0 / 0 / 0; external requests blocked                         |
| Real local Japanese voices                                                            | Four available; real sample synthesis completed successfully |
| Runtime speech network requests in the real browser test                              | None                                                         |
| Version in package, lockfile, Settings and sidebar                                    | 0.3.2                                                        |
| `git diff --check`                                                                    | Passed before publication                                    |

No dependency was added, replaced or downgraded. The lockfile changes only the application version. Existing upstream Zod annotation warnings remain in the build. Main JavaScript is 1,284.64 kB (391.67 kB gzip); ExcelJS remains a separate 936.82 kB chunk and the ZIP/XML adapter 126.32 kB. No new dependency-audit result is claimed.

Intermediate checks exposed stale wording assertions, the need for a browser-compatible synthetic utterance mock, a learning-text CSS specificity conflict, and a mobile table action covered by bottom navigation/notification overlays. Those issues were corrected; checks were not weakened to bypass them. The final complete browser pass ran after the finished build, without concurrent Playwright runners or asset replacement.

## Interface and visual review

Reviewed Home, Vocabulary and details, vocabulary packs/progress, Sentences and authoring preview, Practice configuration, Statistics with actual test-attempt data, History, Settings including pronunciation, import preview, guided discovery before/after reveal, mental recall, matching, contextual prompts/feedback and session results. Screenshots/layout checks cover 2560×1440, 1920×1080 and 390×844; additional screenshots cover Japanese input, assessment setup and light theme. Screenshots and raw checks stay in ignored artifacts/.

Home leads with guided continuation/start and ordinary practice actions. Promotional artwork, slogans, permanent saved-device indicators, decorative page eyebrows and repeated introductions were removed. The home self-assessment panel is gone; checked/self-assessed results remain distinct in Statistics and session review. Source metadata remains in Vocabulary details. Untested skill cards are omitted; methodology and assistance breakdowns expand on demand. Destructive confirmations, import/duplicate warnings, kana/kanji requirements, optional starter identification and useful question-count/keyboard guidance remain.

Browser-computed guided answer sizes:

| Viewport  | Reading | Meaning | Japanese example | English translation |
| --------- | ------: | ------: | ---------------: | ------------------: |
| 2560×1440 |   30 px |   32 px |            26 px |               17 px |
| 1920×1080 |   30 px |   32 px |            26 px |               17 px |
| 390×844   |   24 px |   24 px |            20 px |               17 px |

Primary Japanese vocabulary uses a responsive 40–68 px scale; contextual sentence prompts use 26–38 px. The inspection script asserts minimum sizes for revealed readings, meanings and examples. Speaker buttons reserve their space, remain separate from matching/choice buttons and preserve focus states. Mobile scroll clearance and non-intercepting notification bodies keep table actions accessible; notification dismissal remains clickable.

## Pronunciation verification

The 17 focused service/policy/data tests cover local Japanese detection, asynchronous voiceschanged, missing/unsupported synthesis, saved-voice disappearance/fallback, authored primary readings (including distinct 生物 readings), intact sentences, voice/rate preferences, cancellation/replay, stale events, word/sentence sequencing, errors, hidden-answer protection, successful-start assistance, post-answer neutrality, self-report classification and backup round trips. An atomic-save regression preserves an in-memory successful start with the answer if its intermediate assistance write failed.

Nine Chrome journeys verify:

- Replay and Alt+P, native composition safety, successful pre-answer assistance and post-answer neutrality.
- Matching speakers do not select cards or submit attempts; Alt+P uses the selected word.
- Reading, production and completion stay silent before answering, then expose manual word/sentence controls and optional autoplay. A completed word starts its example once; playback never delays advancement.
- Deferred assessment buttons, keyboard and autoplay remain silent after submission; results allow playback.
- Japanese choice speakers use each option's authored reading uniformly without selecting an answer.
- Missing voices, unsupported synthesis and thrown playback errors leave practice usable and do not manufacture assistance.
- Disabled controls persist after reload; rate/voice preference validation and backup persistence are also covered at service/data level.
- Actual native voice availability and user-initiated synthesis completion, with no external page requests.

Chrome exposed Microsoft Ayumi, Haruka, Ichiro and Sayaka, all ja-JP and localService=true. The Settings sample completed through the native speech engine. This verifies availability and the completion event, not audible quality, accent, pitch or native-speaker accuracy; the execution environment cannot listen to or evaluate pronunciation. Remote and non-Japanese voices are excluded at playback time. Windows setup guidance was checked against the linked official Microsoft documentation in README, ARCHITECTURE and Settings.

## Evidence, data and learning compatibility

Optional Settings.pronunciation, Session.audioAssistedKeys, Attempt.audioAssisted and Question.choices[].reading fields require no destructive migration. Dexie remains version 4 and backups write format 4; formats 1–4 remain readable. Old audio metadata stays absent. Use v0.3.2 or newer to retain the new preferences/assistance fields when restoring new backups. Existing spreadsheets require no change or reimport.

Audio assistance enters the central evidence rules only after an utterance starts. Assisted success remains correct; independent eligibility excludes it, assisted performance retains it, and successful assisted meaning identifies written-recognition difficulty rather than an incorrect meaning answer. Assisted positive self-report cannot create Strong or skip discovery as independent recall. Introductions/post-answer playback add no assistance. Attempts/progress remain atomic; interrupted assistance and preferences survive full backup restoration.

The complete regression suite retains guided 1/5/13/220-word journeys and a complete mixed-evidence 50-word browser collection; source ordering, introduced-only pools, checks, earlier vocabulary, difficult-word practice, early finishing and reload/browser-restart recovery remain intact. Archive/restore, membership changes, permanent deletion with immutable history, backup replacement, custom practice defaults, IME/caret/paste/English spaces, all exercise families, input conversion, neutral deferred feedback, imports and duplicate sentence-ID remapping continue to pass. No learning weights or knowledge thresholds changed beyond necessary audio-assistance exclusions.

## Representative performance

Explicitly synthetic, memory-only 5,000 words / 50,000 attempts, never inserted into normal user storage. `$env:KOTOBA_BENCHMARK = 'v032'; npm.cmd test -- src/performance.test.ts` passed and wrote ignored artifacts/performance-v032.json:

| Operation                             | Observed time |
| ------------------------------------- | ------------: |
| Pool selection                        |       0.73 ms |
| Grouped analytics                     |     177.83 ms |
| 12 manual questions                   |     124.75 ms |
| 12 adaptive questions with history    |     261.42 ms |
| Guided group with 4,990 earlier words |      69.25 ms |

The final isolated Chrome large-collection journey rendered its initial 50 vocabulary rows in 1,553 ms and exact search in 33 ms. These are individual observations under variable machine load, not controlled averages, improvement claims or learning-effectiveness measurements. Bounded library/review rendering and grouped analytics remain in use.

## Limits and publication

- Browser/Windows voice availability varies. Kotoba installs no extra speech engine and never uses a remote fallback. Synthetic speech can mispronounce text and pitch accent.
- New Japanese choice snapshots preserve authored option readings. Older snapshots without those readings use displayed Japanese text; historical content is not rewritten.
- Physical touch hardware and every Windows IME were not manually tested; installed-Chrome viewport/composition journeys cover supported interactions.
- Existing limits remain: browser-profile storage needs separate backups; large XLSX/full-backup operations run on the main thread; unlimited sessions retain growing snapshots. No unrelated persistence rewrite or learning algorithm change was introduced.

Publication uses existing main/origin, subject `v0.3.2 — Simplify interface and add Japanese pronunciation`, a detailed body, diff/status review, diff --check, ordinary push and remote-hash verification. The completion report supplies the actual commit hash and push result. Builds, screenshots, profiles, benchmarks, temporary commit text, dependencies, credentials and personal data are excluded.
