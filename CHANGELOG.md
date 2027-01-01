# Release history

Published application changes, newest first. Commit details contain the original rationale, compatibility notes and verification reports. Active requirements live in [PRODUCT_SPEC.md](PRODUCT_SPEC.md). The v0.14.0 stabilization project and its release record are in [STABILIZATION.md](STABILIZATION.md).

## v0.18.1 — Practice refinements and answer lookup (2027-01-01)

- Exercise instructions now sit below progress in every design. The answer language stays beside the input. Session results pair the next action with Return.
- Preparation shows how many individual words still need work, excluding words removed from practice.
- Select an incorrect typed answer to see matching vocabulary. Japanese lookups can also use JMdict. In exams, lookups are available during review.
- Pronunciation releases finished and interrupted recordings. Answer sounds close their audio contexts. The browser and device still control background music.

## v0.18.0 — Smaller backups, quicker answers and four new designs (2026-12-30)

- Choose a design in Settings → Appearance: Classic stays as it is, and Refined, Cadence, Paper and Playback are new. Adjust theme, colors, fonts, text size and density, and turn on answer sounds or a black cat. Nothing changes until you choose.
- Decide how many questions a pack asks after its exam is passed: 10, 20, 50, your own number or Unlimited. The next session goes on with the words not asked yet.
- Backups are compressed to about a fifteenth of their size and work for every library an account can hold. Older backup files still restore.
- Answers, Continue and Undo take the same time in a session of 500 questions as in one of 10.
- Home, Packs, Vocabulary and starting practice are quicker with thousands of words. Kotoba needs about a fifth less memory with a large history.
- Prompt hints also show in exams. The three answer languages look different beside every typed answer.
- A long practice session is synchronized at most once a minute while it goes on, and at once when you finish, leave or return.
- Update all devices together. Storage upgrades to version 16. See [SETUP.md](SETUP.md#updating-to-v0180) and the [report](docs/audit/issue-27.md).

### Practice fixes from issue #26

- Exam preparation asks as many questions as you chose while the pack has them, session after session.
- Typed exercises always say whether to answer in English, kana or Japanese.
- Every exercise starts and is answered at the same place on the screen, on phones and desktops.
- The progress bar and the counter show the same question.
- Add a prompt hint to one English meaning in Edit word. It shows when that meaning is the question. Update all devices before using it.
- See the [checkpoint](docs/audit/issue-26-checkpoint.md).

## v0.17.7 — Export and correct packs in one ZIP, faster with a large library (2026-12-29)

- Export all packs, a folder or a selection as one ZIP with readable folders. Import a ZIP directly, with one review for all its packs and one Undo.
- Correct exported vocabulary outside Kotoba and import it again: your words are updated in place and keep their progress, difficulty and history. The review shows each change before and after, and asks when something is ambiguous. Importing the same ZIP again changes nothing.
- Shared packs keep the Japanese answers of each meaning, whole-word English answers and sources.
- Start and stop speed measurements in Settings → About Kotoba → Performance diagnostics. Problem reports remain separate.
- Kotoba opens and starts practice two to four times as fast with a long history. Rating a new word is as quick with 10,000 words as with 100.
- Reuse saved history between starts, track edits transactionally and recover from unresponsive synchronization workers. Local storage upgrades to version 15. Synchronization can exchange only changed records once the server supports it; the owner's project does since 2026-12-29.

## v0.17.6 — Practice that keeps up while syncing

- Studying with a connected account no longer stalls. Synchronization runs beside the page, reads only what changed and sends answers in batches, instead of rereading the whole library after every answer.
- Every word shows its example again. When a sentence shows another meaning than the one asked, a short note names that meaning.
- On phones the question sits directly above its answer choices, and a tapped choice is highlighted at once.
- Returning to Kotoba holds the first answer for at most one second while other devices are checked.
- Report a problem can measure speed on your device for a day, on request. The report contains times and exercise types, never study content.
- The import preview shows which words lack an example. Pack authors get clearer guidance and a local check with `npm run check-pack`.
- See the [audit](docs/audit/v0.17.6.md) and [performance report](docs/audit/v0.17.6-performance.md).

## v0.17.5 — Faster practice, clearer prompts and group inspection (2026-12-29)

- Custom practice opens at ten questions every time. Quick keeps its saved length. Try real exercises from setup and Study preferences without recording answers.
- See conflicting vocabulary before answering an ambiguous English cue. Manually credit a legitimate equivalent when appropriate. Keep feedback examples tied to the meaning asked and use the quieter Retry counter.
- Apply Word building credit and recheck to newly familiar words by default. Previous groups are opt-in for new introductions. Preserve saved choices and existing grants.
- Inspect groups in place, search all active words independently and return to the same folder and search. Add explicit Back controls for nested pages and editors.
- Reduce repeated history calculations, startup reads, intermediate practice writes and repeated import work. See the [audit](docs/audit/v0.17.5.md).

## v0.17.4 — Sync retries, focused practice, group previews and batch imports (2026-12-28)

- Retry transient token refresh failures and avoid redundant snapshot work. Keep keystrokes local to the answer field.
- Shorten Difficult words sessions to distinct eligible questions, rotate examples, retire obsolete obligations and distinguish actual retries. Review exercise history and difficulty changes after practice.
- Guide reliable conjugations, inspect upcoming groups, customize future Already familiar credit and clarify exam status.
- Review multiple files or a folder together, with separate results per file.

## v0.17.3 — Retry as a status, clearer results cards and a way out of old difficult skills (published 2026-12-26, `94aabec`, Pages run 51868218448)

**Difficult words**

- **Old difficulties can be cleared.** **Recalling the Japanese** and **Understanding sentences** came from exercises that no longer exist, so words stayed difficult forever. Difficult words now asks for them: build the Japanese word from the meaning you missed, or type the highlighted word's meaning in its sentence. Three correct answers in a row clear them, as for every skill. Earlier answers are not counted again.
- When nothing can clear such a reason, for example because no sentence shows the meaning, the list says exactly why and offers **Dismiss** for that reason only. It is not counted as learned, and your answers, other skills and marks stay.

**Practice and results**

- A repeated question says **Retry question** in plain amber text beside the exercise name. It no longer looks like a button.
- Results cards have larger, clearer titles. When the number of difficult words did not change, the card shows only the number.
- A cleared difficult mark is no longer counted as a recovered skill.

**Compatibility:** no migration, and format 16 is unchanged. Update every device: an older one still shows cleared or dismissed old reasons as difficult.

## v0.17.2 — Difficult-word practice that recovers, clearer results and quieter synchronization (published 2026-12-25, `2fdb0a6`, Pages run 51860967140)

**Difficult words**

- **Every question counts.** In Difficult words, each new question now tests a skill that is still difficult for that word, so a correct answer always moves it toward recovery. Before, some questions could not: a matching board also scored words that were not difficult to recognize, Flashcards (your own rating) stood in for typed answers, and a word without a suitable exercise got an unrelated one.
- A recovered skill leaves the practice at once. Its place goes to another difficult skill, and the practice ends when nothing is left to recover.
- **Results without numbers to decode.** Green segments show progress, **Skill recovered** names a recovered skill, red outlines show a streak that started again. Each word says whether it is no longer difficult or which skills remain: a recovered skill does not always clear the word.
- Lists say when no exercise can clear a skill now. Marks you keep until you remove them are practiced when nothing else can recover, named **practice only**.

**Practice**

- The number of difficult words is a clear badge wherever you can practice them.
- Repeated questions carry a **Retry** badge, and the counter says how many retries it includes.
- Long pack names are no longer cut off in the header, and finished group counts are gone.
- Phones have a **Voice volume** button in the exercise header.

**Your saved work**

- **No more questions about other devices while you practice.** Kotoba looks for their progress in the background and goes on by itself when your account is slow or unreachable. If two devices really differ, both versions are kept and you decide in Account.

## v0.17.1 — Practice and Home polish, automatic sentence choices, keyboard layout and sync fixes (published 2026-12-23, `8d78543`, Pages run 51209595807)

**Practice**

- **Multiple choice for every sentence.** A sentence with a blank no longer needs wrong choices: Kotoba offers clearly different words of your vocabulary. **Customize choices** still lets you write your own, and existing ones are kept. Nothing you already prepared or unlocked changes.
- **Home names what you were doing.** Difficult words, Quick practice and Custom practice are the title, with the vocabulary beneath.
- Quick practice starts with **10 questions** instead of 12. If yours still shows 12, it was saved with your other choices: Preferences → 10 → Save as Quick default.
- Results show **Difficult words** as their own card with the change since the session began. Counts on buttons are as readable as their labels.
- **Undo**, **Edit word** and **Edit sentence** keep their places before and after answering.
- **Voice volume** moved to the top right, with a longer slider and its percentage.

**Keyboard**

- Shortcuts use the key your keyboard types, not its position: 0 on a Hungarian keyboard is 0. Keys saved by position keep working and are marked in Settings.

**Editors**

- **Restart preview** is a named button.
- The purple cue around Hide note and other controls is no longer cut off.

**Your saved work**

- **Continuing on another device.** Coming back to an open practice first fetches what you did elsewhere, so an old question never takes an answer. If your account cannot be reached you choose whether to try again or continue.
- Importing corrected words from a spreadsheet updates the unanswered questions of a running session.
- Audio preparation counts what your other devices used and reacts at once when data saving or the connection changes.

## v0.17.0 — Audit fixes across practice, editors, sync, imports, audio, performance and phone navigation (published 2026-12-22, `afbd3e3`, Pages run 51056757094)

**Your saved work**

- **Two devices combine by themselves.** Answers, edits and packs changed on different devices are merged when they are compatible. Only a real collision asks, showing both values with nothing preselected; both versions stay saved. Theme and shortcuts now belong to each device; volume already did.
- **Imports keep what you had.** Updating words from a spreadsheet keeps omitted columns and blank cells. A field is cleared only if you tick it, removals are listed first, and the last import can be undone.
- **Restore is reversible.** It shows the library now and after, says whether your account changes, and keeps a checked copy you can go back to.
- **Signing out** is refused until everything is uploaded, then removes the account's library, recordings and their index from the device. **Remove from this device** and **Reset everywhere** are separate.
- **After an update**, a tab still running an older version becomes read-only (from v0.17.0 on). Unsaved editor changes survive a reload in the same tab.

**Practice**

- Missed words come first in the next session. An unlimited session of a finished pack rotates through the whole pack, weakest first.
- One Custom practice setup with **Save as Quick default**. Learning focus applies to group learning, and results say when mixed exam preparation begins.
- **Preparation progress** (formerly Exam readiness) is what you have earned; **Recent accuracy** stands beside it. The next group shows its real percentage against a 40% marker.
- A harder correct answer also recovers the same easier recognition skill.
- Exams pause and cover the question when you leave, until **Resume**. A failed retake no longer hides an earlier pass, and passed exams offer a weak-word list.
- Edits and exclusions reach the running session at once, including the current unanswered question.
- A second Enter right after Continue no longer reveals the next answer.

**Editors**

- **Accept once** corrects one attempt; **Always accept** stores the answer and names the word or blank it applies to.
- The editor suggests すくった for 救った and offers **Review kana answers** for existing sentences. Nothing changes without your confirmation.
- Words written alike with different readings show the reading where the question would be ambiguous.
- Back closes one level and asks before losing edits. Adding a word you already have shows a comparison.
- Previews use the same exercise view as practice, with **Restart preview**.

**Packs and everyday use**

- One **Import** detects packs, Kotoba spreadsheets and plain lists. Exact matches link by default.
- Shared packs leave out hidden notes and archived or excluded words unless you include them.
- Packs opens on every pack with folder filters and one search. Phones have one navigation row with **More**, and no keyboard settings.
- Text on purple buttons in the dark theme is easier to read.

**Audio, speed and help**

- Word and sentence recordings are prepared quietly for the current and next questions, even with automatic playback off. The reading dictionary downloads in the background when readings are on.
- Faster answers and editing in large libraries.
- **Report a problem** in About Kotoba downloads a report without your words, answers, notes or account.

**Compatibility:** no migration, and format 16 is unchanged. Update every device, then sync. A pack file with word notes, Hide note choices or separate same-form entries needs v0.17.0 to import.

**Built but not switched on:** incremental history sync, and password recovery, invitations and account deletion. Both need server changes that this release does not make (SETUP.md).

## v0.16.9 — One sentence screen, notes you choose to show, and previews that match practice (published 2026-12-21, `77b30e7`, Pages run 50809775729)

- **Edit sentence is one screen:** the sentence with Change blank, the translation, Fill in the blank with its accepted answers and multiple choice, then a divider and **Note (optional)** with **Hide note** on the right and a short hint. The After answering row, its separate view and the per-sentence “Meaning shown after answering” are gone; a link to a removed meaning gets a small inline repair only when it is broken.
- **Feedback always shows the word's own meanings** (for example 試練: trial / ordeal / test), once and in order, in introductions, flashcards, every exercise's feedback, Session history and the editor previews. Older per-sentence meanings (such as “hardship”) and answers accepted only when typing no longer replace the definition; grading, scores and progress are unchanged.
- **Hide note** is your choice for each note: checked, practice leaves the note out and the editor shows a quiet “Note hidden in practice”; unchecked, the note shows exactly as written, punctuation included. New notes start hidden; notes you already saw keep showing, and notes the earlier automatic filter hid stay hidden until you uncheck them. The word note under Notes, tags & source has its own Hide note and preview.
- **After answering is a preview mode:** focusing a note or changing Hide note shows the real feedback with the note highlighted as you type (beside the editor on desktop, pinned above the note on phones), and leaving the note restores your preview.
- **The preview shows edits before you commit them:** a meaning, accepted answer, variant, alternate reading, accepted typed answer or wrong choice you are typing or editing appears in the preview before Enter, Add, Done or Save. Cancel still discards everything.
- **Missing settings are guided, not “unavailable”:** Sentence typing and Sentence choice keep their names and say what to add, with a button to the exact control: Add sentence, Fill in the blank, the blank picker or + Add multiple choice. From Edit word it opens the sentence that needs it (you choose when several do) and returns to the word.
- No migration and no portable-format or server change; synchronization, backups and spreadsheets carry the Hide note choice. Update every device: v0.16.8 and earlier ignore the choice and drop it if they save that word or sentence.

## v0.16.8 — See where an edit shows up, a reliable blank picker and Exclude in the word footer (published 2026-12-21, `6747d97`, Pages run 50791928171)

- **Live highlight in the preview:** while you edit a field, what it produces in the open preview gets a soft purple highlight: the word, its reading, one English meaning, one accepted answer, the sentence, the translation (“Wait here for a while.”), the blank, one choice, and in After answering the meaning and note. When the chosen exercise can't show that field, one that can is shown while you edit it, then your choice returns. Typing, the cursor and Japanese input are never interrupted; on phones the field you edited is highlighted when you open Preview.
- **Change blank** opens with “Select the characters you want to hide.” Each tap now selects from your first tap to the tapped character (し → ば → ら → く gives し, しば, しばら, しばらく; し → く gives the same), backwards too, one character, shorter ranges and **Start over**. Drag with the mouse or a finger across characters, also across rows. The blank exercise in the preview follows the range as you choose (ここで＿＿＿待っていてくれ。); **Use selection** applies it and Cancel keeps the previous blank.
- **Sentence choice** with no wrong choice yet is selectable under its normal name: choosing it brings **+ Add multiple choice** into view with two gentle pulses, and the exercise appears as soon as you add one wrong choice.
- **Meaning & feedback is now After answering** and shows a live preview of the real feedback after an answer (sentence, translation, word, reading, meaning and note), beside the fields on desktop and as a compact preview above them on phones. Done and Cancel return to the preview as it was.
- **Exclude from practice** moved from Packs & practice to the Edit word footer, red at the far left; an excluded word shows a green **Include in practice** in the same place. A word in several packs asks which pack; other packs, progress and history are untouched.
- Cues are brief and quiet (two purple pulses for a required step, a steady highlight while editing, no looping) and become static outlines with reduced motion.
- No migration, schema, portable-format, server, synchronization, grading or progression change; devices update in place.

## v0.16.7 — Simpler word and sentence editors with one preview (published 2026-12-20)

- **Edit word** opens straight on the word: **Japanese** and **Reading** side by side, **English meanings** and **Other accepted answers** as two lists of chips (tap to edit, × to remove, + to add; Enter adds, pasting several lines adds each). Accepted answers are entered once for the word and are only accepted when typing the meaning; they never become the English question or a choice. Answers saved for a particular meaning before keep that link.
- **Example sentences** are rows with the practiced word highlighted; tap one (or **+ Add sentence**) to edit it in place of the word. **Packs & practice**, **Other spellings & readings** and **Notes, tags & source** each open their own short view with Done and Cancel. Nothing is saved until **Save changes** (or **Add word**); closing with changes asks first.
- **Edit sentence** shows the whole sentence with the blank highlighted: select text and **Hide selection**, or **Change blank** to tap its first and last character (one character, repeated words and conjugated forms such as 救った work). **Fill in the blank** shows the accepted answers as chips; **+ Add multiple choice** adds up to three wrong choices next to the checked correct one. **Meaning & feedback** holds the linked meaning, the meaning shown after answering and a note.
- **One preview**, opened with **Preview** beside the title, with a single exercise menu; it follows what you edit, sits beside the editor on desktop and takes over the screen on phones with **Back to editing**. A wrong typed meaning there offers **Also accept “…”**, which only adds it to the word you are editing.
- **In practice** a rejected typed meaning offers **Also accept “…”**, saved once for the word without choosing a meaning; Accept manually, Undo and exam protections are unchanged.
- No migration, schema, portable-format, server or synchronization-protocol change: word-level answers are an ordinary entry of the word's meaning details. Update every device: v0.16.6 and earlier do not accept them when grading and drop them if they edit that word.

## v0.16.6 — Simpler settings and backups, live editors, a clearer pack Overview (published 2026-12-20, `aaae1c3`, Pages run 50672834421)

- **Settings on phones and tablets** opens on a list of categories; each opens as its own page with a **Settings** back control (browser back works too). The desktop sidebar is unchanged.
- **Account** shows your email, one status and what to do: **Up to date** with the last sync (“Today at 14:32”), **Sync now** and **Sign out**. When the space for backups kept by sync is full it reads **Synchronization paused** with **Free up space**; a conflict explains both choices. Recovery tools and diagnostics are gone from Account, and connection choices appear only for a device that isn't connected yet. Sign out explains that your synchronized data stays in your account and this device's copy is removed.
- **Data & backups** is one Backups panel: Download backup, Restore backup and **Automatic backups**, set up in one step (choose a folder; a first backup is saved and checked before backups turn on). When on: the last backup, the folder, Change folder and Turn off; daily while Kotoba is open, keeping the last 14. A schedule you chose in an earlier version keeps running until you pick the standard one. **Manage saved backups** lists every backup kept on this device in one place, with download and safe removal. Persistent storage is requested automatically; **Reset Kotoba** is a small row whose confirmation explains what it deletes. Starter content moved to Packs → Import pack.
- **Word and sentence editors** use plain field names with short explanations and show a **live preview** of the real questions as you type (introduction, matching, both choice directions, typing, reading, word building, flashcards and sentence exercises), without saving or recording anything. Sentences are typed whole; you pick the text to hide (and which occurrence when it repeats). Accepted alternatives sit under the meanings.
- **Pack card:** an ongoing session shows its real progress (“6 of 10 answered”) and the pack's status instead of an empty block.
- **Overview:** an **Excluded** tab with Restore, **Search words** beside the group filter, Word readiness rows that open Edit word, and no stray vertical scrollbar in the tabs.
- **Feedback:** Edit word, Edit sentence and Undo in one centered row with Continue centered beneath (phones keep the footer). **Flashcards** offer only Did not know and Knew it; earlier Partially knew ratings keep their history. Undo of the previous card now works after revealing the next one.
- **Notifications** are green, amber or red with an icon; success messages close after about 3 seconds, warnings and errors stay until dismissed.
- No migration, schema, portable-format, server or synchronization-protocol change; devices update in place.

## v0.16.5 — Exclude known words, a faster start for familiar words and clearer synchronization (published 2026-12-20, `681eb26`, Pages run 50645218754)

- **Exclude from practice:** in the Edit word window of a pack's introduction or practice (or in Vocabulary with the pack selected), **Exclude from practice** removes a word you already know from that pack's introductions, practice, difficult-word practice, matching partners and exams after one confirmation. An introduction continues with the next word. Its other packs, progress, sentences and history are untouched, and nothing counts as answered or learned. Find it again with **Show excluded** in Vocabulary and **Restore to practice**.
- **Already familiar counts:** in an introduction choose **Unfamiliar** or **Already familiar** (Partially familiar is gone there; Flashcards and Familiarize keep it). Already familiar marks the four easiest recognition exercises (both choices, Matching pairs and the sentence choice) as prepared, 21% of the word when all nine exercises apply, so practice moves on to typing, reading, building and Flashcards. It is not a recorded answer; Undo takes it back, and earlier ratings are unchanged.
- **Introduction layout:** the two choices are centered, and Edit word, Edit sentence (now with its pencil) and Undo sit in one centered row on wider screens; on phones Undo stays in the footer.
- **Session results** no longer show Undo or the Difficult words list button; Review mistakes appears only after a mistake and Practice difficult words only when there are difficult words.
- **Difficult-word practice ends naturally:** a word that recovers during the session is not asked again; its places go to words that are still difficult, and when none remain the session ends early instead of filling ten questions.
- **Account:** one status at the top (**Up to date** with **Sync now**, or **Synchronization paused: recovery storage is full** with **Free up space**). Recovery copies, diagnostics and sign-out moved into **Advanced options**; conflict decisions stay in view. **Free up space** explains recovery copies, lets you download them and remove exactly the ones you choose, never the latest copies or one a decision needs, then synchronizes again.
- **Fewer recovery copies (A87):** the same library is now kept once even when only its order, export time or device settings differ, connecting a device that already has the account's library no longer records a conflict, and an unconfirmed initial upload saves no copy. Copies that hold a different version are still kept until you remove them.
- No migration, schema, portable-format or server change: exclusions and familiarity credit travel as ordinary synchronized library entries. Devices on v0.16.4 or earlier keep them intact but do not use them (an excluded word is already outside its pack there; credited progress shows without the credit), so update every device.

## v0.16.4 — Audio ready before you need it and a pack session length (published 2026-12-19, `bb9de9d`, Pages run 50528711453)

- **Automatic audio starts sooner:** with automatic word or sentence audio and the neural voice, practice prepares the recordings for the current question and the next four in the background, so the pronunciation after an answer plays from the device instead of waiting for the service. Preparation never plays anything, is never counted as help, follows your audio settings, stays within the service limits, stops when you leave or go offline, and never runs in exams or protected checks.
- **Missing pronunciation after an English → Japanese choice (A68):** listening to the correct option before answering now prepares the same recording the automatic playback uses, instead of a second, slower one that a quick Continue could cut off. Real-device causes outside the app (browser autoplay blocks, a missing local voice) remain possible; see Settings → Audio for the last playback status.
- **Questions per session in Pack settings (D34):** choose 10, 20, 50 or any count up to 10,000 for a pack's readiness practice (after every group is introduced); default 10, synchronized and backed up. Group introductions and group practice, unlocks and scoring are unchanged, and a learned pack's practice still continues until you finish. Devices on an older version reset the count to 10 when they save that pack's settings, so update every device.
- **Session results:** with one practiced word, Word progress no longer shows empty column captions (A86).
- No migration or portable-format change; devices update in place.

## v0.16.3 — Session-aware Continue learning and quieter synchronization (published 2026-12-19, `2f1f99b`, Pages run 50500396017)

- **Home has two panels:** a large **Continue learning** and **Today** beside it, centered together; phones show Continue learning first. Quick practice and Difficult words are in Practice, and Add word is in Vocabulary and each pack's menu.
- **Continue learning follows what you are doing**, even in another pack: an unfinished Difficult words, pack, group, custom or exam session, or an introduction in progress, with its scope, type and progress and one **Resume** that opens exactly that session.
- **When nothing is unfinished** it shows your last activity (type, when, words, accuracy or exam score) with one action for the same scope: the pack's next step (normal practice or the next group after an introduction; practice after a Final exam, never another exam), **Practice difficult words (n)** over the same words, or **Practice again** for a custom practice. It says when nothing is eligible and never switches to an unrelated pack.
- **No flashing sync warning during study:** a synchronization that meets an answer being saved or a short network or server interruption retries automatically without showing "Progress could not synchronize". The warning appears when retrying has not helped and stays until synchronization succeeds; conflicts and other failures that need you still show at once. A token refresh that could not reach the server is retried instead of asking you to sign in again.
- **Session results:** continuing a pack shows a right arrow; circular arrows mean repeating Difficult words or Custom practice.
- **Introduction practice, then pack practice:** the reported sequence was rebuilt with seeded data and in the browser across reloads. No case was found where pack practice repeated an exercise that the word had just answered correctly without help while other exercises remained, so the report was not reproduced. Repeats remain intended after a wrong, revealed or assisted answer, for retries and in review once every exercise is done. Tests now protect this behavior.
- No migration, schema, portable-format, synchronization-protocol, scoring, threshold, unlock or progression change; devices update in place.

## v0.16.2 — Last session on Home, one conflict prompt and no repeated review exercise (published 2026-12-18, `fe08b89`, Pages run 50318413270)

- **Home shows your latest session**, also after it ended: the practice type (Practice, Pack practice, Group N practice, Difficult words, Final exam), its pack, packs or All vocabulary, when it ended, the words practiced and the accuracy (score and status for a Final exam), with View results. An unfinished session takes its place with a prominent **Resume practice** that opens exactly that session.
- **One prompt when another session is ongoing:** starting Difficult words, Quick practice or another activity during an unfinished session asks once. Cancel keeps it, Resume opens it, and Finish session starts the new activity straight away without a second confirmation.
- **No unintended repeat of a completed exercise:** an earlier word reviewed in the next group's practice (with previously introduced words included) now gets an exercise it has not completed yet, instead of, for example, Type the meaning again right after it succeeded in the previous session. Retries and deliberate review of fully learned words remain.
- **Session results** list every practiced word once and mark those whose progress did not change as **Unchanged**.
- **Difficulty flags** color only the flag icon, without a colored box.
- **Plain skill names** for difficulty reasons and streaks: Recognizing words, Recalling the meaning, Recalling the reading, Recalling the Japanese, Building words, Understanding sentences and Completing sentences.
- No migration, schema, portable-format, synchronization, scoring, threshold, unlock or progression-credit change; devices update in place.

## v0.16.1 — Usable practice defaults, one-click difficult words and settings refinement (published 2026-12-16, `5c898ff`)

- **Exercises are automatic by default:** Quick practice, Custom practice and Difficult words choose adaptively among all suitable exercises, so nothing has to be selected before starting. **Customize exercises** (collapsed) restricts them when you want to; an empty selection is explained with a Use all exercises action. Earlier preferences with no exercise selected, and the untouched former default, now read as automatic; other restrictions are kept.
- **Difficult words starts in one click** from Home and Practice: every flagged word across all packs, ten questions, without inheriting the Quick practice pack scope. A separate **Difficult words options** button opens the compact setup for selected packs or exercises. Pack-card difficult practice still uses its own pack.
- **Clearer names:** Type the meaning, Type the reading, Flashcards and Sentence completion (multiple choice) replace Meaning recall, Kanji reading, Mental recall and Scaffolded completion. Objective is now **Learning focus** (Balanced, Comprehension, Recall).
- **Pack settings** (formerly Learning preferences): group size buttons, Learning focus and previously introduced words with short explanations, and **Practice style** (Mixed, Flashcards only, Without flashcards) under Advanced preferences. Study preferences no longer lists packs. **Sentence readings (furigana)** offers Show on hover or tap.
- **Audio** shows only the essentials; voice source, fallback voice, recordings on this device and neural generation usage moved to Advanced audio settings. **Keyboard** groups have clear headings and aligned keycaps. **Data & backups** and **Account** use large full-width sections for Automatic backups, Storage, Starter vocabulary and Recovery copies.
- No migration, schema, portable-format, synchronization, scoring, threshold or progression change; devices update in place.

## v0.16.0 — Responsive product redesign (published 2026-12-15, `c36310d`)

- **Home:** a desktop dashboard with Continue learning and a prominent Today (study time, daily goal, words and sessions) side by side, then compact Quick practice, Difficult words (with its count) and Add word. Phones stack them above the navigation. Custom practice is offered in Practice.
- **Practice:** the Quick practice hero sits beside compact activity rows. Each row opens its setup, and Difficult words shows its live count.
- **Session results:** metrics first, then Review mistakes, Practice difficult words (n) and Undo. The main action and Return follow, in a sticky footer above the navigation on phones. New **Difficulty changes** show only what the session changed: streak progress, resets, recovered skills, and whether a word is no longer difficult. The full difficult-word list opens on demand.
- **Statistics:** one History summary panel. Accuracy by exercise stays hidden until an exercise has checked answers, and the rest are summarized as a count. Difficult words shows a count for the current filters with View list, grouped by pack or combined.
- **Packs and Overview:** compact pack cards without the decorative icon. A **Manage pack** menu holds Add word, Learning preferences, Move, Export, Edit and Delete. Overview is now an information page with a compact summary and Progress, Difficult and Exams tabs. Group rows filter one Word readiness list. Past exam results return to Overview. Learning launches stay on the pack card.
- **Settings:** categories renamed to Study preferences and About Kotoba, and old links still work. Data & backups leads with Download and Restore backup, with advanced options in one disclosure and Reset kept separate. Account leads with identity and plain-language sync status, with recovery copies and diagnostics behind a disclosure that opens whenever they need attention. About Kotoba shows the version, update checks and release notes. Install guidance appears only where it applies. Pack learning preferences moved to each pack's Manage pack.
- **Practice setup:** a guided order of vocabulary, objective with explanations, word selection with a hint, session length presets, and Exercise preferences. A summary shows how many words are available and gives empty states you can act on. Works without packs.
- **Add and Edit word:** the simple fields first, then an optional Example sentence and **More options** (alternatives, variants, readings, tags, notes, source), with accurate explanations. Existing data is preserved.
- **Difficulty flags:** automatic difficulty is amber and the manual mark violet; both together show violet with an amber dot. Each has an accessible description.
- No migration, schema, portable-format, synchronization-protocol, scoring, threshold or dictionary change; devices update in place.

## v0.15.3 — Difficult words recovery, pack card and Overview redesign

- Practicing difficult words now helps them recover: each correct first answer advances that skill's streak, three in a row clear it, and a wrong, skipped or revealed answer starts it again. Retries never count. Exam readiness, group unlocks and accuracy are unchanged by difficult-word practice.
- A read-only **Difficult words** list in Overview and on difficult-word results shows each word's weak skills with a three-step recovery indicator (for example 2/3), recoverable manual marks with their streak and persistent marks as staying until removed.
- Pack cards: name with word count and study time, one stage status (a passed pack shows Exam passed with the latest score and grade), Practice and Retake exam as two large actions, then Practice difficult words (with its count) and Overview. Exam history moved to Overview.
- Overview is a stage-aware dashboard: while learning it leads with Exam readiness, introduced words, Next group and the groups; after passing it leads with the exam, Exam history and difficult words, with the groups collapsed.
- Review corrections: difficult practice retries failed Mental recall ratings again, a matching board is no longer repeated back to back for each failed pair, and the ongoing-session dialog no longer calls an ordinary session group practice.
- No migration or format change; devices update in place.

## v0.15.2 — Practice progress and Final exam redesign

- Practice keeps the scored question position steady through feedback and matching support, shows later retries in the total, and restores progress and pending questions on resume.
- Difficult-word practice starts with ten scored questions. Incorrect and revealed answers can add spaced retries. Results show the current eligible count and offer a fresh difficult-word session from the same scope. The repeat action stays visible and disabled at zero.
- Final exams open directly into questions after a compact entrance. The exam has a section-aware expandable navigator, centered Word building answers and a phone action layout that adapts when the answer keyboard opens.
- Pack cards keep Exam history visible after the first submission. Past exams open the same full results page with read-only answer and mistake review.
- Exercise text fields request autocomplete, autocorrect and spellcheck off. Device keyboards can apply their own accessory behavior.

## v0.15.1 — Practice launch corrections and independent audit

- Quick practice keeps **Start practice** on the Practice hub, with a separate Resume action. New practice and Final exam actions use the same conflict dialog across Home, Practice, Packs, results, Statistics and Vocabulary.
- Cancel keeps the ongoing session in place. Resume opens it explicitly. A confirmed switch keeps submitted answers and progress. Saved exam answers are scored once when the learner confirms submitting an ongoing exam.
- Home shows the group’s introduced-word count beside its introduction percentage. Vocabulary details suppress alternate readings identical to the written form. Tags uses the same label style as the other fields. Empty pack cards keep the disabled difficult-word action visible.
- The release keeps portable format 16, the existing database schema, scoring, unlock thresholds and synchronization behavior. See the [independent verification matrix](docs/audit/2026-12-14-v0.15.1.md).

## v0.15.0 — Product audit: clearer practice, progress, settings and statistics (published 2026-12-14, `aa92f64`)

No migration, schema, portable-format or synchronization-protocol change. Existing vocabulary, progress, settings, study time, saved sessions and backups are kept.

- **Practice:** the Practice tab always opens Practice, with Resume for a paused session. Practice setup offers to resume, keep paused or finish the ongoing session. v0.15.1 corrects the launch paths missed in this release. Quick practice → Preferences now holds the question count (typed freely, 1–10,000) and the practice objective. Vocabulary is chosen as All vocabulary or Selected packs.
- **Practice exam removed:** the unofficial Exam activity is gone; earlier ones still open and their results stay readable. The pack Final exam is unchanged.
- **Introductions:** new words in ordinary practice are introduced like pack introductions: reveal first, then Unfamiliar, Partially familiar or Already familiar.
- **Review mistakes** after ordinary, pack and introduction practice, read-only.
- **Progress names:** Exam readiness, Next group, Word readiness, Introducing / Practicing group N, Ready for exam, Learned, Up next. A group introduction's percentage counts the group's own words. Word progress has Progress / This session columns and shows "—" when a word did not change. Final exam results no longer repeat the question count as Words tested.
- **Settings:** Learning → Readings groups word readings and sentence furigana. Audio starts with the on/off switch, then voices, volume and speed, test and autoplay. Keyboard shortcuts are grouped. The import template and format help moved to Vocabulary → Import, and the word list for pack authors to Vocabulary → Export. The Reset dialog states what it deletes, including the synchronized library.
- **Home and Packs:** new learners get Start learning directly; Custom practice replaces Browse packs; Difficult words is disabled with an empty library. New pack and Import pack are available on the Packs page itself; the breadcrumb starts at Packs.
- **Statistics:** no repeated study-time cards; Accuracy by exercise lists only exercises with checked answers; no time reads 0m everywhere.
- **Polish:** one shared slider with clean ends for Voice audio, volume and playback speed; the phone exam entrance keeps Begin exam at the bottom and shows limits like "3 min"; Vocabulary shows bulk selection after the first selection, "Show archived", and no repeated reading for words like ゲーム.

## v0.14.12 — On-demand furigana, centered prompts, audio checks and session results (published 2026-12-13, `05fdcd0`)

No migration, schema, portable-format or synchronization-protocol change. Existing vocabulary, progress, settings, study time, saved sessions and backups are kept; the new furigana preference is stored on each device only.

- **Sentence furigana setting:** Settings → Learning → Sentence furigana offers **On demand** (the new default: sentence readings stay hidden), **Unlearned words** (the v0.14.11 behavior: only fully learned words and the word read beside the sentence are hidden) and **Always visible** (every reading). A hidden reading appears for one word at a time: while the mouse is over the word, after a tap (tap another word to switch, anywhere else to dismiss) or while the word has keyboard focus. Nothing moves or rewraps when a reading appears. The choice is kept on the device, like the Voice audio level.
- **Centered prompts:** a Japanese prompt word is centered in the exercise area by itself, with its speaker beside it; long words wrap inside the screen, and showing the reading no longer shifts the word sideways.
- **Session results:** Words practiced is no longer repeated on Session results (Home and Statistics keep it). Accuracy, Exam preparation with this session's change, and Study time are three equal cards in one row; on phones Accuracy and Study time sit side by side with Exam preparation below.
- **Word progress:** percentages such as 100% and changes such as +100% no longer break across lines.
- **Automatic pronunciation:** a correct English → Japanese choice was checked to play the word once with automatic audio on desktop and touch phones in Chromium (also after listening to an option, and silent when automatic audio is off). The reported missing playback was not reproduced there; see the release notes in STABILIZATION.md (A68).

## v0.14.11 — Adaptive furigana, persistent exercise footer and spacing polish (published 2026-12-13, `74a31d0`)

No migration, schema, portable-format or synchronization-protocol change. Existing vocabulary, progress, settings, study time, saved sessions and backups are kept; nothing new is stored with the library.

- **Furigana you no longer need:** a sentence no longer repeats the reading of the word whose reading is already shown beside it (feedback after a correct, incorrect or revealed answer in every exercise, introductions and exam answer reviews), and words you have fully learned (100% individual progression in any pack) are shown without furigana in every pack, whether or not that pack or its exam is complete. Conjugated forms count (登った for 登る, 所持している for 所持); a different word or another reading of the same kanji keeps its reading. Hover or tap a word to show its reading. Words you are still learning keep their furigana.
- **Readings without pop-in:** the reading analyzer starts when an exercise session with sentences opens, the sentences of the current and next questions and their feedback are read ahead, and results are kept on the device (about 2,000 sentences, replaced when the dictionary changes), so a sentence seen before shows its readings at once, also offline and in a new window. Accuracy and the dictionary are unchanged.
- **Phone action footer:** on phones Check answer, Continue, the Mental recall and introduction choices, and Reveal answer beneath them stay at the bottom of the screen with Undo and Finish session while the exercise scrolls above, so continuing never needs scrolling. Edit, audio, flag and manual acceptance stay in the feedback. Tablets and desktops keep their layout.
- **Feedback that fits:** when feedback would not fit below the question, the question moves up just enough (down to a small top margin) instead of leaving empty space above it; when everything fits nothing moves. Long content still scrolls naturally.
- **Spacing and buttons:** wrapped button labels, such as Accept & save alternative, are centered with balanced padding, and the spacing rule that unrelated controls never touch is now a standing guideline.

## v0.14.10 — Desktop header cleanup, phone layout and Today statistics (published 2026-12-13, `06e5141`)

No migration, schema, portable-format or synchronization-protocol change. Existing vocabulary, progress, settings, study time, the daily goal, the voice audio level and saved sessions are kept.

- **Desktop header:** the study time sits vertically centered beside its ring without the Today label, and Voice audio is 12 px further below it so the two no longer touch. The goal ring and dialog are unchanged.
- **Phones:** the study time and Voice audio are no longer shown at the top on phones (up to 600 px wide), on any page, during learning and exams included, and leave no empty space behind. Exercises regain the space at the top. Tablets and desktops keep both.
- **Settings → Audio:** a Voice audio volume slider on every screen size. It is the same device-local level as the top-bar slider: changing either changes the other and the playback volume at once.
- **Statistics:** a Today section comes first, above the new History heading with the pack and date range filters: today's study time in large type with the daily goal and its progress bar, Sessions completed and Words practiced side by side, and Edit goal, which opens the daily goal dialog (on phones the only place to change the goal outside the top bar). Today always covers the whole library and today only; the filters below change the history. Its values match Home's Today card and the study time in the top bar.

## v0.14.9 — Contextual furigana and sessions completed (published 2026-12-12, `248f75c`)

No migration, schema, portable-format or synchronization-protocol change. Existing vocabulary, sentences, progress, exam results, settings and saved sessions are kept.

- **Furigana in sentences:** example and exercise sentences show small readings over their kanji: Sentence completion, Scaffolded completion, introductions, feedback, session history, vocabulary details and exam answer reviews. Every kanji is read in context by a dictionary analyzer that runs on your device, including words that are not in your library, with counting readings such as 三匹 (さんびき), 一人 (ひとり) and 二十日 (はつか). Words the sentence is about keep the readings you authored. The blank and the tested word are never read before you answer, and official exams keep their restrictions. Standalone word prompts and matching cards are unchanged.
- **Download once, then offline:** the analyzer (about 14 MB) downloads in the background the first time a sentence is shown, never when Kotoba starts, and is then kept on the device for later sessions, updates and offline use. While it loads, or if it cannot load, sentences show the readings your library's words provide, and nothing moves when the rest arrive.
- **Sessions completed:** Home's Today summary counts the sessions you completed today, next to study time and words practiced: introductions, practice, difficult words and exams, including sessions finished early with answers. Statistics shows the same count for the selected date range and pack, with today's count beneath. An introduction that continues past midnight counts once, on the day it ends. A session finished early and later resumed counts once, when it finally ends.

## v0.14.8 — Voice audio volume (published 2026-12-12, `e9431a0`)

No migration, schema, portable-format or synchronization-protocol change. Existing vocabulary, progress, settings, saved sessions and study time are kept.

- **Voice audio:** a slim slider beneath the daily study indicator, on every page that shows the indicator, sets the volume of word and sentence pronunciation from 0% (muted) to 100% (the default and earlier volume). Changes apply at once, also to a recording that is playing, and never request or regenerate audio. The level stays on this device, survives reloads and updates, and is not synchronized or backed up. Official exam audio rules are unchanged.
- **Matching on short screens:** matching cards are slightly shorter on phones and on desktops up to 780 px tall, so the board, feedback, Undo and Finish session still fit beneath the new row.
- **Interrupted exams submitted from the pack card:** an answer typed just before the exam was left (still only in this device's unsaved-answer journal) is now scored when the exam is submitted from the pack card, under the same rules as reopening the exam: answers entered after the time limit, answers from a paused clock and answers that conflict with a newer saved answer are not scored. Each answer is scored once, and a failed submission keeps the unsaved answers for the next try.

## v0.14.7 — Live study time and timed official exams (published 2026-12-12, `f84f368`)

- Today stays visible during study and counts eligible seconds between checkpoints. Goal settings and recording rules are unchanged.
- New official final exams and retakes share one time limit across sections. Save & exit pauses it. Timeout submits the saved answers and eligible last-second edits. Results and history show time taken. Earlier exams stay untimed and keep their grades and achievements.
- An answer from another open tab that is kept when the exam pauses or ends no longer shows a false “Not saved” notice. When two tabs hold different unsaved answers for the same question at timeout, one is scored and the results name the other.
- Backup and sync format 16 protects the timer. Requires the server migration before release and an in-place update on every device. See SETUP.md.

## v0.14.6 — Daily study indicator (published 2026-12-11, `bab98ec`)

No migration, schema, portable-format or synchronization-protocol change. Existing vocabulary, progress, study history, settings and saved sessions are kept. Update every device in place on the same day: until then, a v0.14.5 device that changes a setting can reset the daily goal to 20 minutes ([SETUP.md](SETUP.md#updating-to-v0146-daily-study-goal)).

- **Today's study time everywhere:** a small ring with today's recorded study time (for example 14 / 20 min) sits at the top right of every ordinary page. It shows the same value as Statistics → Today, in whole minutes, updates while you study in another tab or after synchronization, and starts again at local midnight. It is hidden during introductions, practice and exams.
- **Optional daily goal:** tap the indicator to see today's time and progress, turn the daily goal on or off, and choose any number of minutes or a common value. The goal starts at 20 minutes, is saved and synchronized with your other settings, and never changes recorded time. Reaching it turns the ring green with a checkmark; nothing happens if you don't.
- **Midnight:** Home's Today card and Statistics' Today, daily chart and date range now move to the new day at midnight even if the page stays open, in step with the indicator.

## v0.14.5 — Practice accuracy and audit corrections (published 2026-12-10, `49315bb`)

No migration, schema, portable-format or synchronization-protocol change. Existing vocabulary, progress, exam results, session history, settings and study time are kept. Saved sessions resume as before.

- **Introductions:** every introduction shows the same three ratings; the last word adds “Practice begins after this word.” and practice starts after it is rated.
- **Check answer shortcut:** the Submit answer shortcut is now Check answer and defaults to Enter and Space. Space checks Word building and stays text in typed answers, and Check answer outranks Reveal answer on a shared key. Shortcuts you changed are kept.
- **Pack card:** Practice difficult words, with its word count, and Retake exam stay visible during other activities. Switching from a paused activity asks first; for an exam, the dialog says that only saved answers are scored.
- **Selected exercises are respected:** with Choose exercises adaptively on, Custom and Quick practice use only the exercises you selected. New words still get their introduction. Typed checks are no longer replaced by self-assessed Mental recall.
- **Mental recall:** only meaning-and-reading recall is planned. Guided practice no longer schedules directional recall that could not earn preparation.
- **Accepted alternatives:** Accept & save alternative adds an accepted answer to the meaning you choose instead of a new meaning. The alternative is never used as a prompt, and you are warned if the change outdates a current final exam result.
- **Synchronization:** the first upload after opening the app sends only the changes, not the whole library.
- **Adaptive replacements** use the same answer choices as the rest of the session.
- **Exam status:** an exam submitted with unanswered questions reads Submitted incomplete, and an open one reads Exam in progress. Grading is unchanged.
- **Smaller corrections:**
  - The workbook instructions describe sentence completion correctly.
  - The practice Edit word button has a matching accessible name.
  - Deployment now runs the type, formatting and unit checks first.
  - SETUP.md explains how to close sign-ups on a single-learner project.
- **Continue after feedback:** pressing Continue the moment feedback appears is no longer occasionally ignored. The answer field no longer briefly takes focus back while the feedback loads.
- **Exam question markers on phones** are full 44 × 44 px touch targets. The row still scrolls and keeps the current question in view.

## v0.14.4 — Exam redesign and desktop refinement (published 2026-12-09, `10b2324`)

Requires the Supabase migration `20261209120000_exam_responses_v0144.sql` **before** any v0.14.4 device synchronizes, and every installed device must be updated in place. After the first v0.14.4 sync the account uses format 15 (D15); v0.14.3 and earlier devices can then no longer upload or download it, and keep their local data until updated. Backups are written as format 15; formats 1–15 remain restorable. Follow the [format-15 rollout](SETUP.md#format-15-rollout-and-recovery-v0144).

- **Sentence audio shortcut:** a separate Play sentence audio binding (default Alt+Shift+P) in Settings → Keyboard plays the Japanese sentence of the current exercise, introduction or feedback wherever its speaker is shown, and the speaker shows the binding. It can be changed or removed and never plays in exams.
- **Desktop exercise position:** the exercise sits moderately above the middle so that, once the Correct or Incorrect card appears beneath it, the question and feedback are balanced instead of bottom-heavy. The question still never moves after submission.
- **Navigation sidebar:** on wide desktops the sidebar is about 17% wider with larger labels, icons, rows and Kotoba mark; pages stay centered in the remaining space. Smaller screens are unchanged.
- **Final exam:** a new exam opens an entrance that shows its actual plan. Questions are split evenly across Meaning recall, Word building, Kanji reading and Sentence completion (as evenly as each word's eligibility allows) and asked as four consecutive sections, each introduced once. The Final exam screen shows section progress and a marker per question; answers are neutral drafts that can be revisited and changed until Submit exam, which replaces Finish session and asks for confirmation. Drafts never count as practice.
- **Exam results and history:** results show the grade, score, correct of total, results by section and Review mistakes, Review all answers, Practice mistakes and Return to pack. The pack card shows the earned grade. Final exam history marks the personal best and opens a read-only review of each exam's answers. Earlier exams keep their results, grades and rules, and an interrupted earlier exam resumes in its original format.
- **Exam answers are kept and protected:** every edit, including unfinished kana and a partial Word building selection, is kept on the device at once and restored after a reload, a closed browser or leaving the exam. An answer changed meanwhile in another tab or on another device is never overwritten: the outdated edit is refused with a notice naming the answer that was not saved, and a submission confirmed before the exam changed elsewhere asks for a new review instead of scoring a different exam.
- **Question markers:** numbered markers now sit below the answer and Previous/Skip/Next, one row per section on desktop and one scrolling row on phones; answered markers are filled, skipped and unanswered ones are not, and none shows correctness.
- **History details:** each history entry shows correct of total; opening it shows its results by section and the recorded reading in the answer review. The personal best only compares exams on the current vocabulary and exam format; a higher earlier result is kept as Earlier best.
- **Exam entrance:** if the exam cannot be prepared or begun, the entrance stays open and Try again prepares a new plan.
- **Mixed versions:** if an outdated v0.14.3 tab answers or finishes an interrupted final exam, v0.14.4 keeps those answers and can still submit the exam (D16).

## v0.14.3 — Desktop exercise layout refinement (published 2026-12-09, `f1ceb36`)

No migration, schema, synchronization or saved-session change.

- **Exercise header:** the three-dot session menu is gone. Finish session is a direct secondary button beside Session history, with the same confirmation. The pack and group context sits on one quiet line under the title. Phones keep Finish session in the bottom controls.
- **Desktop exercise layout:** the exercise is centered in the content area beside navigation and vertically below the header, for every exercise, introduction and exam. Submitting, revealing feedback or showing a reading never moves the question; short viewports keep room for feedback, and taller content scrolls as before.

## v0.14.2 — Practice improvements and session history (published 2026-12-08, `1d18544`)

Requires the Supabase migration `20261208200000_isolated_practice_v0142.sql` **before** any v0.14.2 device synchronizes, and every installed device must be updated in place. After the first v0.14.2 sync the account uses format 14 (D11). From then on, v0.14.0 and v0.14.1 devices can no longer upload or download it; their local data is kept until they are updated. Backups are written as format 14; formats 1–14 remain restorable. Follow the [format-14 rollout](SETUP.md#format-14-rollout-and-recovery-v0142).

- **Difficult-word practice (D10):** available at every stage of a pack, from the pack card, ordinary pack Session results and pack-scoped Statistics, using only words already introduced in that pack. The Difficult words activity in Practice applies the same limit to selected packs; without a selected pack it stays library-wide. It favors each word's weak-skill exercises and keeps feedback, audio, editing, retries and Undo, but it never changes preparation, unlocks, knowledge classifications, overall accuracy or automatic difficulty marking and recovery. Its results show accuracy, words practiced and study time with one short note. Where no word is eligible, results say so instead of showing a disabled button. Earlier sessions keep counting as before.
- **Session history:** a history icon opposite Save & exit opens a read-only list of completed exercises, newest first, with each question, answer, expected answer and feedback, matching boards as one entry and introduced words with their familiarity ratings. Not available in exams or protected assessments; it changes no answer, position or Undo.
- **Answer and feedback:** the answer field, choices, tiles or board and the feedback card share one centered column with consistent spacing on desktop and phone.
- **Synchronization:** format 14 keeps isolated difficult-word practice away from versions that would count it as progress. A device refused by a newer server format or shown a newer library now says “Update Kotoba…” instead of a generic error.
- **Initial practice:** within one guided initial practice or preparation session a word meets each exercise at most once (Mental recall once in either direction); extra practice for unfamiliar words uses only unused exercises. Corrective retries are unchanged.

## v0.14.1 — Exercise UX consistency (published 2026-12-08, `1d8c131`)

No migration, schema or synchronization change; saved sessions, backups and progress remain compatible.

- **Matching pairs:** pairs are still checked as they are made. A completed board stays visible with one compact “All pairs matched” result and Continue (Enter or Space on desktop) instead of advancing automatically. Incorrect pairs, progress, scoring, Undo and saved-session restoration are unchanged; deferred exams still advance without feedback.
- **Reveal answer:** a secondary action directly below Check answer, the choices or the matching board in every ordinary exercise. Undo and Finish session stay in the bottom controls; protected assessments still offer no reveal.
- **Feedback:** every exercise keeps its question after submission, with the submitted answer or selection locked in place and the Correct, Incorrect or Revealed feedback beneath it. Feedback no longer repeats what the question already shows.
- **Word progress:** session changes read +15% and -5% again instead of +15 pp; calculations and rounding are unchanged.

## v0.14.0 — Stabilize learning, data integrity and synchronization (published 2026-12-08, `fae6392`)

Requires the Supabase migration `20261208120000_study_time_generations_v0140.sql` **before** any v0.14.0 device synchronizes, and every installed device must be updated in place: after the first v0.14.0 sync the account uses format 13 and v0.13.x builds can no longer write or download it. The local database upgrades to Dexie 14, which earlier builds cannot open. Earlier backups (formats 1–13) remain restorable. Follow the rollout order in [SETUP.md](SETUP.md#migration-order-for-existing-installations).

- **Learning:** official exams count explicit skips as incorrect and can pass at exactly 90%; every score surface rounds down so a below-threshold result never shows a passing percentage. Sentence completion content participates in exam validity without revoking earned access. Pronunciation playback and reading reveals on meaning-only exercises keep independent credit. Ordinary practice no longer counts matching filler toward the requested question count. Recent knowledge windows classify evidence before selecting attempts.
- **Interface:** one themed confirmation dialog replaces all native confirmations; consistent tokens, 12 px minimum text, 44 px touch areas, whole-word Settings categories, unified familiarity and Mental recall labels, wrapped Statistics rows and reachable Vocabulary row actions. Keyboard submission works immediately after a pointer Undo, and native Undo works after kana conversion.
- **Data:** compact full backups with a 128 MiB limit (indented files still restore); stricter backup validation; spreadsheet imports recheck the previewed library before writing; pack imports keep authored sentences for existing words and do not duplicate repeated imports; size and expansion limits for pack, CSV and XLSX imports; Unicode export file names.
- **Synchronization:** study-time resets and restores replace the ledger instead of being merged back by another device (format 13). Uploads carry an operation receipt bound to the exact payload, so a lost acknowledgement is recovered without guessing; the server validates the complete library before committing. Transient failures retry with bounded backoff, requests are pinned to the signed-in credential, idle sync cycles no longer reread the whole library, and recovery copies are deduplicated and bounded (8 copies / 256 MiB) with reviewed removal.
- **Performance and maintenance:** incremental attempt history after each answer or Undo, deferred route loading, removal of unreachable code, and browser capability fallbacks with explanations when Web Locks or deadline APIs are missing.

Details, evidence and finding IDs: [STABILIZATION.md](STABILIZATION.md).

## Published releases

| Commit | Published change |
| --- | --- |
| `f1ceb36` | v0.14.3 — Desktop exercise layout refinement |
| `1d18544` | v0.14.2 — Practice improvements and session history (format 14) |
| `1d8c131` | v0.14.1 — Exercise UX consistency |
| `fae6392` | v0.14.0 — Stabilize learning, data integrity and synchronization |
| `3c66075` | v0.13.5 — Restore thumb-reachable mobile exercise controls |
| `14567db` | v0.13.4 — Simplify exercise interface and improve Android kana input |
| `a49edc0` | v0.13.3 — Fix mobile kana input, audio states and exercise feedback |
| `f8cf24f` | v0.13.2 — Improve Home summary and pack card actions |
| `a5daf71` | v0.13.1 — Remove redundant guided recall check |
| `88fdbcc` | v0.13.0 — Improve learning methodology and exercise progression |
| `031a379` | v0.12.4 — Fix group progression and improve introduction results |
| `c90234d` | v0.12.3 — Preserve partners for single-target mistake practice |
| `276773a` | v0.12.3 — Improve preparation sessions and exam experience |
| `75e7a11` | v0.12.2 — Restore five-pair matching and fix Undo and kana input |
| `a5f0f99` | v0.12.1 — Improve exercise shortcuts, session progress and manual answer acceptance |
| `8bc4550` | v0.12.0 — Overhaul application UI and introduce progressive group learning |
| `0931d14` | v0.11.0 — Add foreground study time tracking and redesign Packs |
| `4947847` | v0.10.2 — Improve mobile exercise layouts and interface clarity |
| `826ba0b` | v0.10.1 — Folder navigation, interface usability and weighted progression |
| `94dd6d6` | v0.10.0 — Publish each Kotoba application release |
| `da092eb` | v0.10.0 — Replace written-form typing with word building and improve session results |
| `8845418` | v0.9.2 — Improve keyboard shortcuts in focused answer inputs |
| `f78f433` | v0.9.1 — Improve mobile layouts, updates, and pack management |
| `22edcc5` | v0.9.0 — Add portable packs and meaning-aware vocabulary |
| `124f38c` | v0.8.1 — Cap pack practice words and lower mobile exercise controls |
| `6185967` | v0.8.0 — Introduce skill-based progression and improve learning experience |
| `ecde453` | v0.7.3 — Add weighted progression and varied preparation exercises |
| `952c9c6` | v0.7.2 — Organize Settings and remove expandable disclosures |
| `916cedf` | v0.7.2 — Overhaul desktop layout and learning interface |
| `c0d24f6` | v0.7.1 — Improve mobile keyboard layout and simplify answer controls |
| `85cb7a0` | v0.7.0 — Add structured pack progression and final exams |
| `d55a764` | v0.6.3 — Fix matching pairs layout stability |
| `50e0800` | v0.6.3 — Preserve shared introduction recovery snapshots |
| `8838da4` | v0.6.3 — Improve pack navigation and recover unfinished learning groups |
| `1b2b107` | v0.6.2 — Clean up practice UI and remove hints |
| `6be2227` | v0.6.1 — Remove duplicate group-results navigation |
| `b5d424b` | v0.6.1 — Fix interrupted pack learning and simplify learning controls |
| `5422756` | v0.6.0 — Add AI vocabulary generation and overhaul learning experience |
| `483dbc5` | v0.5.3 — Fix PWA update startup failure |
| `d74e785` | v0.5.2 — Fix mobile layout, startup performance and application icon |
| `eca6708` | v0.5.1 — Fix initial cloud synchronization |
| `0c49c7e` | v0.5.0 — Add mobile sync and neural Japanese pronunciation |
| `94eeaad` | v0.4.0 — Improve feedback, customize controls and protect learning data |
| `4da7057` | v0.3.2 — Simplify interface and add Japanese pronunciation |
| `35af3cb` | v0.3.1 — Introduce guided vocabulary pack learning |
| `cb8673b` | v0.3.0 — Improve adaptive learning and vocabulary practice |
| `0a8575d` | fix: make vocabulary deletion and bulk imports reliable |
| `26073dc` | v0.2.1 |
| `8af0c76` | v.0.2.0 |
| `d615a78` | Initial release — Kotoba v0.1.0 |

The full pre-stabilization project context, design notes, setup guides and historical verification logs are preserved at `3c66075` in Git. For example, run `git show 3c66075:VERIFICATION.md` for the release-by-release test evidence. Integrated AI pack generation was introduced in v0.6.0 and removed in v0.9.1. Its deferred design discussion remains in `3c66075:PROJECT_CONTEXT.md`.
