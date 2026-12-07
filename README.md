# Kotoba v0.13.5

- On phones, Undo, Reveal answer and Finish session sit at the bottom of the exercise. The exercise sits lower on the screen and uses tighter spacing when the keyboard reduces the viewport.
- Update in place. No database or synchronization migration is required.

## v0.13.4 — Exercise layout and Android kana input

- Active learning uses a compact header and question count. Close with Save & exit to resume later. Open Session options for pack details and the confirmed Finish session action.
- Group learning shows Introduction and Practice from the first word. Start practice on the final revealed word records New to me and opens practice immediately. The other familiarity choices also advance. Initial practice ends at Session results.
- Automatic Japanese input displays completed kana during Latin keyboard composition, including while the Android keyboard stays open. Native Japanese candidates and the direct Latin toggle remain available.
- Update in place. No database or synchronization migration is required.

## v0.13.3 — Mobile input, audio and results

- Japanese answer fields convert completed romaji as you type and when the keyboard commits composed text. Native Japanese IME input remains available.
- Speaker buttons highlight during playback. Answer feedback offers separate pronunciation controls beside the Japanese vocabulary and example sentence.
- Introduction results show individual preparation and gains from the initial guided practice, including earlier words that were practiced. Words that were only introduced are labeled.
- Secondary actions have clearer borders and distinct interaction states. Update in place without a database or synchronization migration.

## v0.13.2 — Home and pack actions

- Home shows today's Study time and Words practiced in a compact card. Accuracy remains available in Statistics.
- Pack cards offer Difficult words for eligible introduced vocabulary and Retake exam when a previous official exam exists and another is available. The primary action and Overview stay together at the bottom.
- Home, pack cards and Pack Overview distinguish new practice, introductions and exams from saved activities. Previous exam results and interrupted sessions carry forward.
- Update in place. No database or synchronization migration is required.

## v0.13.1 — Guided learning and Pack Overview

- Initial guided practice ends at Session results. The separate Recall check has been retired. Introduced groups show their actual preparation in Pack Overview, with the Next group unlock above them.

## v0.13.0 — Learning methodology

- Meaning in context is retired because it duplicated Meaning recall in practice. Kotoba has nine active practice exercises plus Vocabulary introduction. Saved results, authored examples and interrupted exams carry forward.
- Adaptive practice favors recognition for unfamiliar words. Independent recall and Sentence completion appear more often as each word becomes familiar. Scaffolded completion gives earlier practice with authored sentences.
- Mental recall asks for the meaning and reading. Check answer reveals the written word, reading and English meaning. Choose Knew it when you recalled both, or Partially knew when you recalled one or only part of the answer.
- Preparation recalculates from existing evidence. The 40% group gate, prior unlocks and learned packs carry forward. New official exams target 50% Meaning recall, 20% Word building, 15% Kanji reading and 15% Sentence completion.
- Update in place. Database, backup and synchronization formats carry forward.

## v0.12.4 — Progressive group repair

- Pack learning prepares each group to 40% before offering the next introduction. Previously encountered words and saved work carry forward when an older pack has overlapping introduction states.
- Guided introductions use Session results. The primary action follows the pack’s next activity, and Next group unlock reaches 100% when the next introduction becomes available.
- Update in place. Database, backup and synchronization formats carry forward.

## v0.12.3 — Preparation and exams

- Pack preparation aims for ten unfinished requirements and can cover several exercise types for the same word. Matching support keeps its existing five-pair layout.
- New official exams test every active word once. Questions are planned across five types based on the pack's vocabulary and authored examples.
- Deferred exams advance on submission or Skip. Use Continue for a typed or constructed answer and Finish exam for the last answer.
- Exam results show the score, grade, exercise performance and answers. Practice mistakes starts ordinary practice with the missed words and exercises. Previous results remain accessible.
- New Word building boards avoid lookalike horizontal-line distractors. Update in place with no new database or synchronization migration.

## v0.12.2 — Matching rounds, Undo and kana input

- Matching practice fills five-pair boards when the learning scope has enough distinct pairs. Introduced words can fill empty slots without earning preparation credit or changing accuracy.
- The configured Undo shortcut activates the enabled Undo button. Ctrl+Z can undo the last answer from a fresh answer field. Once you edit the field, Ctrl+Z keeps its usual text-editing behavior.
- Type a hyphen for the long vowel mark in Japanese inputs. Both `se-bu` → `せーぶ` and `SE-BU` → `セーブ` work while typing or pasting. Repeated vowels keep their usual kana spelling.
- Update in place. No database or synchronization migration is required.

## v0.12.1 — Exercise usability and answer acceptance

- Use your Continue shortcuts to check Mental recall and reveal vocabulary introductions. Desktop exercise buttons show all applicable active shortcuts. Reveal answer remains available when you choose to give up.
- Pack results show how many preparation percentage points you gained across the whole pack during the session.
- Accept manually gives the current answer normal practice credit. Accept & save alternative also adds the wording for future questions. Protected assessments and historical overrides keep their original scoring.
- Romaji input accepts **du/dzu → づ** and **di/dzi → ぢ**, alongside **zu → ず** and **ji → じ**. Both **tsudzuki** and **tsuduki** produce **つづき**.
- Update in place. Database, backup and synchronization formats carry forward from v0.12.0.

## v0.12.0 — Interface and progressive group learning

- Home shows the latest pack and today's recorded learning. Practice organizes Quick practice, difficult words, custom sessions, exams and vocabulary review around their own setup screens.
- Pack Overview reports introduction and preparation by group and shows per-word progress. Guided learning prepares each group to 40% before offering the next introduction. Existing progress, exam access and interrupted sessions carry forward.
- Vocabulary has searchable tag chips, bulk tagging, a tag manager and a compact mobile layout. JLPT and parts of speech have retired from new vocabulary and exports. Legacy files still import.
- Full backups write format 12 and read formats 1–12. Hosted synchronization requires the [v0.12.0 migration](SETUP.md#upgrading-to-v0120).

## v0.11.0 — Study time and Packs

- **Study time** records foreground learning, including introduction, revealed answers and feedback. Session results, pack cards and Statistics show recorded time. Statistics groups it by local day, week, month, pack and exercise. Learning scores and preparation remain independent.
- Folder and pack cards use a wider two-column workspace on desktop and a single column on phones. Pack cards show the current learning stage, one primary action and a quiet Overview link. The three-dot control opens secondary learning and management actions.
- Historical attempts and scores carry forward. Study time starts with this release. Full backups write format 11 and read formats 1–11. Hosted synchronization requires the [v0.11.0 migration](SETUP.md#upgrading-to-v0110).

## v0.10.2 — Mobile practice layout and feedback

- Phone exercises use balanced spacing with steady prompts and easier-to-reach controls. Ordinary Mental recall answers fit all three rating buttons on screen.
- Progress shows the question count and percentage. Meaning in context highlights the expression, with the speaker beside the sentence.
- Mobile buttons use slightly larger, centered labels. Word building shows an ambiguity notice only when the tiles can form another accepted word, and explains when that answer earns no progress for the intended word.
- Update in place. v0.10.2 uses the existing v0.10.0 database and synchronization formats. Hosted installations upgrading from an earlier release still need the [v0.10.0 migration](SETUP.md#upgrading-to-v0100).

## v0.10.1 — Folder navigation and weighted preparation

- Packs opens to searchable folder cards with unique active word counts. Open a folder to find its packs, create or import into it, or move packs with the new folder control. Kotoba remembers the open folder on this device.
- Desktop buttons show active keyboard bindings, including custom bindings. Icon-only controls explain their actions on hover and keyboard focus.
- Interrupted ordinary practice converts unanswered written-form typing questions to Word building. Submitted answers, historical production evidence and already-started protected assessments keep their original format.
- Sentence completion accepts authored written and contextual kana answers. For inflections, include the required kana form in the example’s accepted answers.
- Exam preparation gives more credit to recall and construction while requiring one eligible success per applicable exercise. Results show the current weighted percentage and the change earned in that session. Existing preparation evidence and exam access carry forward.

## v0.10.0 — Word building and session results

- **Word building** prompts with an English meaning and lets you assemble the Japanese word from shuffled character tiles. Select the first ten tiles with **1–9, 0**, remove the last character with **Backspace**, check with **Enter**, or reveal with **Alt+R** during practice. The Keyboard settings let you change these bindings.
- Word building replaces required written-form typing in new practice and applicable exams. Earlier typing attempts keep their original evidence and earn the same preparation credit. Interrupted typing sessions and prior exam results remain available. New official exam scores are compared within the new exam format.
- Pack practice results show Accuracy, Words practiced, and Exam preparation. The experimental Word progress section shows each practiced word’s current preparation and the percentage points earned in that session.
- Update existing installations in place. Hosted synchronization requires the [v0.10.0 Supabase migration](SETUP.md#upgrading-to-v0100).

## v0.9.2 — Focused-answer shortcuts

- Use **Alt+R** to reveal, **Alt+Z** to undo and **Alt+Shift+F** to show an eligible reading while an answer field is focused. **R** reveals outside text fields, and **Enter** submits or continues.
- Change or reset bindings in **Settings → Keyboard**. Saved custom bindings take priority over conflicting defaults. This update requires no database or synchronization migration.

## v0.9.1 — Mobile layout, updates and pack management

- Settings → Application shows the installed version, installation instructions and update controls. Kotoba checks on opening online, when returning to the foreground and after reconnecting. Apply an available update explicitly when ready to reload.
- Mobile question positioning stays consistent through answer feedback. Session controls remain near the bottom when space permits, with scrolling for longer questions and smaller keyboard viewports.
- Packs has room for search and folder controls at phone widths. Generate packs in the [external ChatGPT project](examples/KOTOBA-PACK-PROJECT.md) and import the resulting file from Packs.

## v0.9.0 — Pack ecosystem and vocabulary improvements

- Import native Kotoba packs from a file or pasted JSON. Review conflicts across the whole library, link existing words, or add a new meaning while preserving their history.
- Export any pack as portable JSON or download a vocabulary exclusion list for external pack generation. CSV and XLSX library transfer remains available.
- Edit distinct meanings and accepted translations in Vocabulary. Context-free recall accepts applicable answers, and contextual practice rotates through authored meanings.
- Create personal pack folders and find packs by name across the library. Pack progress and Home resume follow the same pack when it moves between folders.

See the [pack format guide](examples/KOTOBA-PACK-FORMAT.md), [ChatGPT project instructions](examples/KOTOBA-PACK-PROJECT.md), and [setup and migration instructions](SETUP.md#upgrading-synchronization-to-v090).

## v0.8.1

- Pack practice sessions use up to 10 eligible vocabulary words, including any matching partners. A word can appear in several exercise types, follow-ups or retries. New sessions choose from current eligible words, and resumed sessions continue with their saved selection. Final exams cover the full pack.
- On phones, active exercises use available screen height to bring answer actions within thumb reach. Titles and progress stay near the top, and long content can scroll when space is limited.

# Kotoba v0.8.0

- **Packs** now prepare vocabulary by exercise. Continue practice targets unfinished exercises and difficult words. Once the final exam unlocks, Practice this pack gives unlimited, randomized coverage of the pack with all applicable exercises available. The final exam remains available after mistakes. Practice difficult words continues to use current difficulty.
- **Home** resumes the most recently practiced available pack. It restores an interrupted activity, continues introduction or preparation, opens the pack options when the exam is unlocked, or starts randomized practice for a learned pack.
- **Practice** stays separate from Packs, even when filtered to a pack. Results show independent accuracy, words practiced and pack preparation where applicable. New session generates fresh questions. Mobile learning puts session controls below the exercise and keeps long content scrollable.
- **Difficulty** updates from recent evidence. When marking a word manually, choose Yes to allow recovery after a later correct-answer streak, or No to keep the mark until you remove it.

For existing users, update in place. Local vocabulary, examples, introductions, attempts, official exam history, paused sessions and cached audio carry forward. [Learning rules and synchronization migration](ARCHITECTURE.md#v080-skill-based-preparation-and-difficulty).

## Earlier releases

# Kotoba v0.7.3

Settings now has Appearance, Learning, Audio, Keyboard, Data & backups and Account categories, with larger desktop controls and a compact mobile category grid. Related cards stay together, descriptions are shorter, and expandable disclosures are removed throughout the app. Essential evidence, history and entry editing use named dialogs. Existing preferences, learning and data formats are preserved.

Desktop pages now center within the workspace beside navigation, with separate widths for Home (880px), Practice setup (680px), active learning (1040px), Vocabulary (1600px), Packs/Statistics (1320px) and Settings (1520px). Desktop learning uses larger Japanese prompts, readable meanings and examples, comfortable answers and stable matching cards. Statistics places knowledge and encounter charts side by side; Settings groups configuration by category.

Desktop composition starts at 1000px. Existing mobile navigation, safe areas, input/keyboard flow and matching dimensions remain in place. This release adds no dependencies or migrations and preserves learning, scoring, synchronization, pronunciation and stored data.

# Kotoba v0.7.1

Mobile exercises use content-sized flow with consistent instruction/input spacing. Tap a touch input to open the keyboard. Submission dismisses it, feedback keeps it dismissed, and a new question resets mobile scroll position. Desktop typing retains focus without automatic scrolling.

Ordinary and guided practice use Reveal answer for unanswered questions. Reveals remain unsuccessful evidence with no preparation credit and retain corrective/missed-word eligibility. Matching reveals pause for feedback and continuation. Protected assessments retain Skip without answer disclosure. Existing skip/reveal history, synchronization protocol, database and audio cache formats are preserved. This hotfix requires no additional SQL migration.

# Kotoba v0.7.0

Packs progress through Introduction, Preparation and Final exam. Existing guided groups and learning evidence remain available. Preparation derives from historical attempts: matching and multiple choice 5 points, reading recall 15, meaning recall 20, Japanese production 25, meaning in context 20, sentence completion 25. Mental Knew it earns the corresponding direction weight; Partially knew earns half. Combined recognition is capped at 25 points. Only the first initial observation per skill/word/session counts, including failed observations; assistance, corrective/followup retries, equivalents, manual overrides, explicit reveals and skips earn zero. Mental recall’s inherent reveal is expected, but historical unknown assistance earns no invented unassisted credit. Separate sessions count immediately, without waiting or decay. Previously completed four-milestone readiness stays at 100% using only legacy attempts; new attempts carry an optional weighted policy provenance marker and cannot earn the legacy shortcut. Official exam history and scoring remain intact. No database or backup format migration is required.

Continue practice uses adaptive weighted selection: meaning recall 20%, production 20%, mental recall 20%, reading 15%, matching 10%, multiple choice 5%, context meaning 5% and sentence completion 5%. These are question-selection weights, independent of progression points. Ineligible renderers are excluded and remaining weights renormalize; failure evidence increases relevant weights, recognition is reduced as preparation grows, and a third consecutive renderer is avoided when alternatives exist. Mental directions vary across eligible meaning, production and reading. Manual difficulty and remaining preparation prioritize up to 20 incomplete words; vocabulary coverage precedes cycling. Missing examples never block ordinary recall. These are engineering hypotheses, not a validated memory model.

Continue practice targets up to 20 incomplete words with varied eligible exercises. Every introduced, fully prepared active word unlocks a final objective exam. Each word receives one independent retrieval question with equal scoring weight. Deferred feedback, saved snapshots and interrupted sessions use the existing assessment engine. Unanswered targets score zero. Only fully answered completed official exams contribute to latest/best scores and learned status, requiring at least 90%. Grades use the unrounded score, S ≥95, A ≥90, B ≥80, C ≥70, D ≥60, otherwise F. Word edits or membership changes distinguish historical results through saved contents fingerprints.

Practice offers Mixed practice, Difficult words, Exam and Specific exercise with collection/pack scope. Ordinary exams are unrestricted and contribute valid evidence without official pack completion. Session length and objective are persistent Settings preferences. Save & exit preserves progress. Finish session concludes submitted work with confirmation. Global Quick add and its shortcut are removed. Pack and Vocabulary creation remain available.

Deployment requires applying `supabase/migrations/202611300001_progression_v070.sql` in the existing project SQL Editor after the two prior migrations, or using the existing linked `supabase db push` workflow. Back up unsynchronized devices, apply SQL, build and update all clients in place, then retry sync. Database version 8 preserves records while rejecting older local clients. Backup format 7 reads formats 1–7. The new save_learning_snapshot_v7 RPC retains owner/revision locking and blocks older writers once format 7 is stored. No live project changes are performed by development tests.

# Kotoba · 言葉 · v0.6.3

A local-first Japanese vocabulary application for desktop and installable Android/iOS web use. Practice offline, optionally synchronize a private Supabase account, and use on-demand Azure neural pronunciation with cached/local fallback. No telemetry, streaks, XP or spaced repetition scheduling. See [SETUP.md](SETUP.md) for cloud configuration, desktop migration and mobile installation.

v0.6.3 sorts packs by recent learning activity, adds a read-only Learning overview, and resumes unfinished groups after early finish. Existing affected groups recover automatically when you resume; no reset, Supabase migration or reinstall is needed. Use v0.6.3 on synchronized devices to retain the new continuation/activity metadata.

The v0.6.3 matching hotfix keeps equal-width columns and fixed card dimensions during pair actions, with a reserved speaker area and no vocabulary editors in matching. Editing remains available in other eligible exercises. Japanese stays horizontal; unusually long words and meanings scroll within their cards.

v0.6.2 simplifies mobile matching with written Japanese only, larger English answer text and compact cards. Matching keyboard labels and exercise hints are removed. Mobile practice hides keyboard badges; touch actions, undo, reading controls, pronunciation and editing remain available. Historical assistance stays part of evidence. No database, backup, cache or cloud configuration upgrade is required from v0.6.1.

v0.6.0 added integrated example sentences, manual difficulty, an evidence dashboard, simplified Home and navigation, immersive mobile practice and a larger metadata-indexed audio cache. Existing synchronization, Azure pronunciation, startup recovery and the 言 icon are retained. Deploy the new SQL migration before synchronizing v0.6.0; see SETUP.md.

Android launcher metadata updates separately from application files. Keep the existing installation and site storage while Chrome refreshes the icon. See [Chrome's manifest update guidance](https://web.dev/articles/manifest-updates).

## Recover an existing black screen on Android Chrome

Do not uninstall Kotoba, reset the application, clear site data, clear Chrome storage, or sign out to repair application files. Those actions are unnecessary and may lose unsynchronized work.

1. Connect the phone to the internet. Close Kotoba from Android's recent apps and close every Chrome tab showing Kotoba.
2. In Chrome's address bar, open `chrome://serviceworker-internals/`. Find the entry whose **Scope** is exactly `https://komaromigergo123-gif.github.io/Kotoba/`. Tap **Stop** if it is running, then **Unregister** for that entry only. This unregisters executable application code; it does not delete IndexedDB, sign-in storage or pending synchronization state.
3. Open [Kotoba recovery](https://komaromigergo123-gif.github.io/Kotoba/recover.html) in the same Chrome profile. Tap **Update application files** and wait for Home to open. Check **Settings > Kotoba v0.6.3**, then reopen the existing installed app.
4. If recovery still appears, expand **Technical details** and report its startup stage and error. Keep the existing storage. The original device failure needs this evidence if it survives the application-file repair.

An old worker can intercept even the recovery-page navigation, so the worker-only unregister step is needed for an affected v0.5.2 installation. In v0.5.3, recovery is excluded from the SPA navigation fallback. The repair button reinstalls the scoped worker using a fresh script URL so Workbox replenishes missing assets even if no newer release exists. It does not delete caches belonging to other applications or touch learning/authentication storage.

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

## Guided pack learning

Open **Packs → Start learning** to learn a collection in small, stable groups. The default group contains 10 words; **Learning settings** offers 5/10/15, Comprehension/Production/Balanced, mental/typed/mixed practice and optional earlier vocabulary. These settings are separate from Quick Practice. Group size changes affect future groups.

First, see a Japanese word with its meaning and reading hidden. Recall if possible, then **Enter / Space** reveals readings, meanings and an authored example when available. **1 New to me / 2 Partially knew / 3 Already knew** saves familiarity and advances immediately. This is post-answer self-report, not a checked retrieval attempt. Useful existing familiarity, previous introductions or recall evidence can skip redundant discovery.

Practice begins automatically using the shared session engine. Each current word receives recall; unfamiliar words receive another opportunity, with recognition scaffolding where helpful. A typical unfamiliar 10-word group has about 16 questions, or 20 with earlier review, before bounded corrective retries. Earlier vocabulary contributes about 20% when available, favoring difficulty and limited practice while rotating coverage. All targets, distractors and equivalent answers stay within introduced active members of this pack. Counts and weights are adjustable engineering defaults, not a validated learning model.

Completing the initial practice opens **Session results**. Choose **Continue practice** or **Return to pack**. The next group becomes available when the current group's weighted preparation reaches 40%, subject to existing earned unlocks and exercise availability. Preparation prioritizes the newest group and can review earlier introduced words. It includes ordinary recall exercises.

The Pack Overview shows each introduced group's actual preparation. The separate **Next group unlock** bar reaches 100% when the next group is available. Pack continuation resumes a genuinely interrupted session. **Custom practice** remains available with the pack selected. Vocabulary shared between packs keeps one history. Imported row order is retained for future groups. Archived, removed and deleted entries leave the active pool while historical snapshots remain intact. Restored entries can participate again.

Packs previously paused in Recall check continue from their existing introductions and preparation. Historical questions, attempts and recorded study time remain available.

Every rating, reveal, answer and feedback state persists locally. Refresh, navigation and browser restart resume the journey. Guided sessions and one ordinary active practice session coexist independently; leaving a guided screen saves progress. Full backups include the journey. Coverage means working through the collection, not long-term mastery or a retention probability.

## Japanese pronunciation

Compact speaker buttons play words, authored sentences and answer reviews. **Alt+P** replays the current question's word, or the selected Japanese matching card. Native IME composition is respected. Words use the entry's primary authored reading; alternative readings can be played separately in Vocabulary details. Sentences are spoken intact. Japanese choice options use saved authored readings in newly generated questions; older question snapshots fall back to their displayed Japanese text.

**Settings → Pronunciation** offers an enable switch, available local Japanese voices, speed (0.6–1.3×), a sample, and separate optional word/sentence autoplay after reveal. Defaults: enabled, neural audio with local fallback (Nanami), 1.0×, autoplay off. If both autoplay options are on, the sentence follows a completed word; replay or navigation cancels that sequence. Matching cards and library tables never autoplay. Turning audio off hides speaker controls. Missing voices do not prevent practice; see the setup guidance in Settings.

Playback prefers cached neural audio, then the authenticated Supabase/Azure proxy when configured and online, then an available local Japanese browser voice. The on-demand cache is bounded to 10,000 recordings / 500 MiB (whichever is reached first), device-only and excluded from backups. One playback runs at a time; replay, submission, question/session changes and navigation cancel stale playback and requests. Azure credentials stay server-side; synthetic audio does not guarantee pitch accent.

Pre-answer playback in ordinary meaning/recognition/context practice records audio assistance only when synthesis starts. Correct assisted answers stay correct and are reported separately from independent checks. Post-answer playback and discovery do not add retrieval assistance. Reading recall, hidden Japanese production and concealed sentence completion cannot play their answers beforehand. Protected checks disable pre-answer playback; deferred assessments/exams keep all audio disabled until results. Buttons, shortcuts and autoplay share these restrictions.

On Windows 11, open **Settings → Time & language → Language & region → Add a language → Japanese**. Select **Text-to-speech** and install; for an existing Japanese language, open its language options and download the speech feature. Restart Chrome, then use **Test voice**. This initial Windows download requires the internet; subsequent Kotoba playback uses local voices. Browser voice availability can differ from Narrator. These steps were checked against [Microsoft's installation instructions](https://support.microsoft.com/en-us/education/learning-accelerators/download-languages-and-voices-for-immersive-reader-read-mode-and-read-aloud). Synthetic pronunciation and pitch accent can be wrong; this is a listening aid, not authoritative native-speaker audio.

Existing spreadsheets need no reimport. Database version 7 closes incompatible older tabs without rewriting records. Full backups write format 6 and read formats 1–5 without inventing historical assistance. New backups require v0.6.0 for restoration.

## Capture, corrections and controls

**Quick add** opens a compact form for Japanese, reading, one English meaning per line and an optional destination pack. Pack-card plus buttons preselect that pack; otherwise the last selected pack is remembered. Create a pack directly, or expand Advanced for existing optional metadata. **Save and add another** clears the word fields and keeps the destination. Duplicate detection uses written form plus reading and asks whether to link/restore an existing sense, edit it or create a separate entry. Shared IDs retain history. Added words enter future guided groups without changing an active group's order.

Revealed feedback shows the outcome, a prominent English meaning, Japanese form/readings, then the authored example and translation. Context exercises prioritize the authored contextual meaning. Exact redundant definition notes are omitted from display; useful explanations and all stored notes remain intact. Sentence speakers remain beside examples. Word speakers stay beside eligible Japanese prompts. Revealed Japanese production, reading and completion answers have their word speaker in the existing Japanese feedback row; no Japanese speaker appears beside an English heading.

Use **Edit word** or **Edit example** after reveal/submission to open the existing editor without leaving practice. Submitted and revealed prompts keep their immutable content; unanswered future questions use the edits. Manual acceptance for the current attempt and explicitly saving a future alternative remain separate actions. Protected assessments hide these editing actions.

**Undo** reverses the latest eligible interaction, including mental ratings, skips/reveals, a matching pair and natural session completion. Guided discovery can return across its transition into practice. It restores the previous question/group and familiarity, removes the active attempt and generated follow-ups, and retains the invalidated attempt in a separate correction audit. Only one step is available, persisted across reload/full backup. Protected assessments/exams disable undo. Revealing or requesting assistance on the next question disables the previous checkpoint so assistance evidence cannot be erased. Content edits, membership changes, a new session or other conflicting operations can also disable it; explicitly finishing/abandoning a session prevents stale restoration.

**Settings → Keyboard** supports multiple bindings, direct key capture, removal and resets. Actions that can run together cannot be assigned the same chord. If you previously saved **Alt+R** for Show reading, it keeps that assignment. Reset Show reading, then reset Reveal answer to adopt both new defaults, or use **Reset all to defaults**. Use **Ctrl+Z** for native editing undo in a text field and session undo outside text fields. Browser and system shortcuts may take priority.

## Folder backups

**Settings → Data & backups → Automatic backups** optionally writes full backups to a folder you explicitly choose in a supporting browser. Enable automatic backups, choose/grant folder access, select hourly/daily/weekly during-use intervals and retain 1–100 files (defaults: daily, 14). **Back up now** writes a new verified copy regardless of the interval. Automatic checks run after ten seconds and then every minute while open, write only changed data, and allow additions of at least 100 words to trigger an earlier backup. Practice does not wait for filesystem writes.

The new file is validated, written, closed and read back before success is recorded or retention begins. Cleanup only removes recorded Kotoba files whose contents still match their stored SHA-256 digest; changed and unrelated files stay untouched. Failures preserve earlier good copies. Web Locks serialize backups, folder changes and restore/reset across tabs. Last success and status appear in Settings; automatic attention notices are limited to one per active monitoring period.

Folder handles and permissions belong to this browser/device and never enter portable backups. Restoring a backup disconnects the folder and requires choosing it again. Permission renewal must be initiated with **Grant folder access**. Backups cannot run while Kotoba is closed or access is revoked. Unsupported browsers retain **Download full backup** and ordinary confirmed restore. Keep a separate copy outside browser storage.

## Practice

**Quick practice** uses your saved defaults. Starting an individual exercise, weak-word session, missed-word session or exam preserves those defaults. Choose exercises directly by turning off adaptive selection. Practice offers Matching pairs, Japanese → English, English → Japanese, Meaning recall, Word building, Kanji reading, Mental recall, Sentence completion and Scaffolded completion, plus Vocabulary introduction.

Adaptive practice introduces unfamiliar vocabulary with its reading, meanings and available example. It favors recognition early, then gives more opportunities for independent recall as familiarity grows. With eligible authored examples, Scaffolded completion is more likely early and Sentence completion becomes more likely as familiarity increases. Introduction ratings, answers, assistance and current difficulty affect each word’s selection. Preparation focuses on unfinished requirements and varies the exercise type across the session. Ordinary adaptive practice also considers the selected learning objective and weak skills. Manual selection stays available.

Initial coverage uses a shuffled queue. Mixed order weights repeated difficulty/marked unfamiliar vocabulary 4, new vocabulary 2, introduced but not independently retrieved vocabulary 2.5, familiar/Strong vocabulary 1 and other practiced vocabulary 1.5, without duplicating words. An optional new-vocabulary preference changes the new-word weight to 1 or 5. New/unfamiliar, weak, familiar, mixed and all-vocabulary sessions remain voluntary. Every eligible word is covered before cycling. Unlimited batches preserve coverage and weighting and finish cleanly if the selected pool becomes empty.

Filtered unlimited batches stop at the current pool size before rechecking eligibility. Tiny adaptive pools introduce each word only once per batch and avoid identical adjacent exercises whenever another eligible interaction exists.

Incorrect/revealed answers may receive a delayed corrective retry. Defaults: three intervening questions and at most one corrective follow-up per word. Introduction follow-ups can also establish familiarity after that gap. All additions share a cap of one quarter of the initial target count (rounded up), alongside the per-word limit. Follow-ups need enough remaining questions; short sessions do not gain immediate repeats. Planned progress includes inserted follow-ups. These are configurable engineering hypotheses, not a validated memory model. No history timestamp schedules practice or reduces learning status.

Mental recall defaults to recalling both meaning and reading from the written word. **Enter** or **Space** reveals the answer. Press **1** for Did not know, **2** for Partially knew if you recalled one or part of the answer, and **3** for Knew it if you recalled both. Rating saves and advances immediately. Targeted mental exercises can still ask for Japanese production or the reading alone. Adaptive practice respects Typed, Mental/spoken or Mixed retrieval. Ratings are self-assessed and can earn only Mental recall preparation credit. For introductions, **Enter**, **Space** or **1** studies the word and **2** records familiarity. **1–4** selects a choice. **Enter** submits typed answers, and **Enter** or **Space** advances feedback. Space stays available in text fields. Native Japanese IME and focused buttons keep their usual behavior.

Matching needs only card selection: choose a Japanese card and its meaning, or use **1–6 / A–F**. Correct pairs stay completed with a check; incorrect cards briefly say “Try again” and stay available. No confirmation is required between pairs or at the end of a round. Attempts and progress save atomically; reload resumes completed pairs. Exams record each target once, with neutral Saved styling for deferred feedback.

Reading display has three preferences: **Hidden until requested**, **Show during new-word introductions only** (default), and **Always show where appropriate**. Ordinary practice starts without readings even for migrated users who enabled the old furigana setting. **Show reading / Alt+Shift+F** reveals only the current word/question and records reading assistance. Matching and reverse-choice cards never show readings automatically. Reading recall, Japanese answer prompts and protected assessments never expose the answer. Post-answer feedback includes readings.

Japanese answer fields offer a local **あ / A** toggle, enabled by default separately for production, reading and completion. [WanaKana](https://wanakana.com/docs/global.html) converts lowercase romaji to hiragana and uppercase to katakana while preserving incomplete syllables; submission finalizes a trailing n. English fields never convert. Toggle preferences survive reload. This is kana conversion only; use your system IME for required kanji. Accepted answers and kana policies remain unchanged.

Finish any session whenever you like. Reload resumes saved progress and feedback. Exit and navigation preserve the active session, exact question and feedback. Finish session is a separate confirmed action. Immediate results retain detailed answer review and practice covering every missed word.

Practice setup leads with vocabulary packs, objective, count and Start. Advanced practice settings and manual exercises expand on demand. The eligibility summary explains the selected pool and unavailable exercises. Temporary sessions preserve saved defaults.

## Exams and assessment

Choose **Custom exam** in Practice to reuse the same engine with your vocabulary packs, exercise selection, count, objective and furigana preference. Feedback can be immediate or deferred. Deferred feedback hides correctness and solutions until the results.

The **Recall assessment preset** selects objective-appropriate recall exercises, samples distinct eligible vocabulary up to the requested count, disables furigana and pre-submission reveals, and never retries failed questions. Recognition is reported separately if you manually include it. Repeat an assessment voluntarily on another occasion to gather independent evidence across sessions. Exams have no corrective retries. Advanced settings include meaning, reading, Japanese production, mixed receptive and balanced assessment presets, plus explicitly labeled self-assessed directional tests. Knowledge assessments default to deferred feedback and show actual eligible counts. Completed assessment results show per-skill and per-pack evidence and offer an optional comparison with an earlier assessment: only identical word/skill/interaction/prompt/accepted-answer/kana-policy observations are matched. Changed examples, recognition versus recall, manual overrides and self-assessments are excluded from objective comparisons. Samples and newly correct/incorrect counts are descriptive observations, not controlled retention measures.

## Authored sentences

Use **Vocabulary > word details/editing > Add example sentence**. Japanese and English text are sufficient for learning feedback and pronunciation. Multiple examples can be added, edited, played or removed. Shared sentence edits affect all associations; removing one link preserves the others. **Advanced contextual exercises** contains explicit authored targets, surface forms, segmentation, accepted answers, meanings, distractors and Japanese-only approval. Simple examples never become advanced targets automatically. Historical snapshots remain immutable.

Optional contextual examples add three explicitly marked words and four authored sentences. They never create practice results or overwrite your entries. The original optional 60-word starter collection remains available on first launch.

Sentence completion normally includes its authored English translation to identify the intended expression; this is context, not assistance. An optional Japanese-only variant uses only sentences whose author checked “Sufficiently disambiguated for Japanese-only completion” (XLSX japanese_only = true). Contextual meaning recall withholds translations before submission. Japanese grammar, conjugations and blanks are never inferred. Author every valid conjugated form and kana alternative. Contextual meaning recall accepts only authored meanings. English recall uses normalized exact alternatives, not fuzzy or substring matching. For ambiguous English-to-Japanese prompts, explicitly stored words sharing that definition are accepted as equivalents; such a response does not credit independent correctness to the prompted or alternative vocabulary entry. Rejected typing answers show both the submitted answer and accepted forms. Accept just this attempt, or explicitly save an alternative to the word or authored context without leaving practice. Reading/Japanese alternatives require deliberate approval; no fuzzy matching is added. The original automatic result and immutable expected answers remain intact. Accepting a rejected answer cancels its pending corrective retry. Context alternatives cannot be applied to an example edited after the prompt was generated.

## Learning statistics

Six dimensions stay separate: recognition, meaning recall, Japanese production, reading recall, contextual understanding and contextual recall. Historical typing directions map to their justified dimensions without rewriting snapshots. Untested dimensions display unknown/sample size zero.

Independent accuracy = unassisted initial checked successes / eligible initial checked answers, including genuine incorrect answers. Independent recall and recognition are reported separately. Historical hints, reading assistance, explicit reveals, skips, overrides, self-assessment, introductions, introduction follow-ups, equivalents and corrective retries do not dilute that denominator. No eligible answers means **Not assessed**. Corrective success = unassisted checked corrective successes / unassisted checked corrective answers. Assisted checked performance has its own denominator.

Mental recall reports full recall = Knew it / completed self-assessments, partial = Partially knew / completed self-assessments, and unknown = Did not know / completed self-assessments. For 15 known, 3 partial and 2 unknown, results show **75% / 15% / 10%**. Historical mental reveals are interpreted using their existing assessment metadata without rewriting history or creating objective correctness. Results and word details retain these definitions. Statistics separates self-assessment from checked and assisted performance.

Partial/unknown self-assessments, skipped/revealed answers, errors and assistance remain difficulty evidence for weak-word selection and conservative status. Known self-assessments reduce unnecessary scaffolding but cannot establish objective Strong status. Reading-assisted success remains useful self-assessed evidence and can receive an unassisted follow-up targeting written recognition. Separate directional summaries show unassisted, reading-assisted, other-assisted and historical unknown-assistance counts; missing old metadata is never filled in. Status uses each dimension's last 20 attempts without time decay. The legacy overall Strong summary now requires at least six distinct successful word/skill/session observations, four independent recall successes, recall evidence in at least three sessions, two tested successful dimensions and 85% overall and recall accuracy. Recognition or repeated answers in one session cannot produce Strong. See ARCHITECTURE.md for all rules.

Vocabulary and Statistics additionally show objective-specific and per-skill knowledge: Not assessed, Needs practice, Developing, Familiar and Strong evidence. Familiar requires 3 eligible checks at 75% accuracy with limited difficulty; a Strong skill requires 4 distinct successful skill/session observations across 3 sessions, 85% accuracy and at most 15% difficulty evidence. Objective Strong requires 6 observations and 4 initial recall successes across 3 sessions, including successful meaning recall in 3 sessions for Comprehension, Japanese production in 3 sessions for Production, and both for Balanced. Thus strong comprehension does not require Japanese production; untested production remains visible. Positive self-ratings cannot dilute difficulty to manufacture objective Strong.

Statistics shows sample sizes, assistance/retry/self-assessment counts, repeated incorrect alternative selections, and weak-dimension practice. These are conservative descriptions of observed performance, not memory probabilities.

Results show practiced vocabulary, checked accuracy and recall outcomes. Elapsed session time and answer duration are hidden; timestamps and timing fields remain internal for compatibility.

## Vocabulary, imports and backups

Library filters include objective-specific knowledge, weak/unpracticed/familiarity evidence and authored-context availability. Search matches Japanese, English and explicit readings, including WanaKana romaji-to-kana reading lookup. Select the visible page, all matching entries or the entire library (including archived entries) explicitly; the selection count shows entries outside the current filter. Practice selected vocabulary directly.

Optional **Familiarize selected / filtered vocabulary** remains in Vocabulary. Pack cards now lead with guided learning. Familiarity markings are editable/clearable self-reports after seeing answers, not retrieval evidence or objective mastery. They reduce redundant introductions; checked history remains unchanged. Markings survive word edits, import overwrites and full backups. Vocabulary-only spreadsheets omit familiarity and attempts; manually_difficult is portable.

Search/filter/sort vocabulary, edit words and assign multiple packs. Archive hides entries from new practice; Restore makes them active again. Both are available individually and in bulk. **Permanently delete** removes selected library entries, including archived/practiced words, after confirmation. It removes sentences targeting those words (or left without vocabulary) and detaches other sentence references. Recorded attempts and immutable historical snapshots remain in immediate results, evidence statistics and full backups; historical vocabulary text is retained. Affected active sessions end as abandoned with saved progress intact. Active library counts, pack membership counts and practice eligibility exclude deleted entries. Deleting a pack never deletes its words. Vocabulary and answer review use pagination; analytics groups attempts once instead of rescanning history per word.

Required vocabulary columns: japanese, reading, meanings. Optional: id, accepted_japanese, tags, packs, notes, source, readings, manually_difficult (true/false). New entries retain imported difficulty; overwrites preserve the existing manual flag. Multiple values use JSON string arrays, for example ["to eat","eat"]. Keep stable exported IDs to preserve history. Import provides **Overwrite all duplicates**, **Skip all duplicates**, and **Create separate entries for all duplicates**, with individual overrides, duplicate/unresolved filters, live planned counts and 50-row preview pages. A single existing candidate is linked automatically without overwriting content; multiple candidates require individual selection or creation of a separate entry. Duplicate suggestions never merge distinct senses automatically.

Overwrite preserves the existing ID, creation date, learning history and pack memberships, adds incoming packs, updates vocabulary content, and restores archived entries by default. **Keep overwritten entries archived if already archived** explicitly preserves their archive status. Candidate selections show Active/Archived and the planned restoration. Skipping never changes existing vocabulary or pack memberships.

XLSX contains Vocabulary, Sentences and Instructions sheets. Download the template from Import or Settings. Working examples are examples/vocabulary.xlsx and examples/vocabulary.csv. Sentences-only XLSX imports are supported with an empty Vocabulary sheet and existing vocabulary IDs.

Sentence columns: id, japanese, translation, vocabulary_ids, segments, tiles (legacy optional), target_vocabulary_id, target_surface, context_meanings, distractors, explanation, japanese_only (optional true/false author approval). See **examples/CONTEXT-PACK-GUIDE.md** for a complete pack-generation contract. Duplicate resolution remaps both vocabulary_ids and target_vocabulary_id transactionally for overwrites, separate entries and skips linked to existing vocabulary. Skipped archived targets remain ineligible for active contextual practice until restored; preview explains this. The whole import rolls back if a reference is unresolved.

Limits: 10 MB / 10,000 rows per worksheet. Imports validate before committing, reject XLSX formulas and render all imported content as text. Standard ExcelJS and openpyxl workbook layouts are covered, including inline strings, absolute worksheet relationships and namespace-prefixed SpreadsheetML. A local XML compatibility adapter handles ExcelJS's literal tag-name limitation without editing cell text. Unreadable/encrypted workbooks receive an actionable error. CSV formula protection is reversible and preserves Unicode/multiple values.

Use **Settings → Download full backup** or optional folder backups regularly. Format 6 includes manual difficulty, guided progress, interrupted sessions, familiarity, attempts, authored examples, settings, shortcuts, audio preferences, correction audit and the latest eligible undo checkpoint. Formats 1 (v0.1), 2, 3, 4 and 5 remain readable. Validation checks both current data and the potential undo state before confirmed transactional replacement. Database upgrades preserve normal data and historical snapshots. Device-specific filesystem handles and permissions are excluded.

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

Local browser storage with optional private revision synchronization; independent offline conflicts require explicit complete-library recovery. XLSX parsing and full-backup serialization/validation run on the main thread; unusually large files can pause the interface. Restore files are capped at 50 MB. Unlimited session snapshots grow with practice length. Native IME coverage uses browser composition events rather than every Windows IME. Sentence quality and sufficient contextual disambiguation require author review; Kotoba does not infer arbitrary Japanese grammar. Old v0.1 data cannot reconstruct unrecorded assistance or retry details; new attempts retain explicit provenance. Anki importing, listening-only recall and additional example sentence management are removed from the roadmap; existing sentences and pronunciation remain supported. The next period prioritizes real-world use and stabilization.

## Generate a vocabulary pack externally

Set up a dedicated ChatGPT project with the [project instructions](examples/KOTOBA-PACK-PROJECT.md), [JSON schema](examples/kotoba-pack.schema.json) and [example pack](examples/multiple-meanings.kotoba.json). To avoid vocabulary you already have, use **Packs → Export vocabulary exclusion list** and attach the file to your request. Review the generated Japanese and English, then use **Packs → Import pack** to open the file or paste its JSON. Resolve flagged vocabulary conflicts before confirming.

## Difficulty and Statistics

The flag icon marks a word difficult in Vocabulary, discovery, feedback and reviews. It is persistent, reversible, synchronized and backed up. Weak-word selection and adaptive/guided weighting combine it with recorded difficulty once; correct answers never clear it. Historical accuracy and knowledge classifications remain unchanged. Vocabulary can filter weak words or manual markings.

Statistics shows active/introduced vocabulary, strong measured recall, effective/manual difficulty, mutually exclusive current evidence categories and six skill panels with independent denominators and separate other evidence. Performance/date charts can filter by pack and period. All-pack performance retains archived/deleted history; pack views use current memberships including archived entries. The timeline is actual distinct vocabulary encountered through recorded attempts in the period, not reconstructed historical mastery. Current classifications use all available evidence. Weak-skill and difficult-word buttons use the existing practice engine and respect interrupted sessions.

On phones, active sessions and guided discovery hide global navigation, retain a compact exit/progress header and allow natural scrolling. **Save & exit** preserves the current phase. **Finish session** asks for confirmation and is available at the bottom on phones and under **Session options** on desktop. Home shows both ordinary and guided resumable activity. No separate mobile mode is required.
