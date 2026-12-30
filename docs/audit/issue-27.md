# Issue #27: technical improvements and appearance

Released as v0.18.0 on 2026-12-30 after the owner's review, from branch `claude/stoic-galileo-twjgy4` over `main` `39401af` (v0.17.7). The sections up to [Automated tests](#automated-tests) describe the reviewed candidate; what followed is in [Final stabilization](#final-stabilization-v0180). The pictures of the designs are [below](#designs-compared-with-the-prototypes).

All measurements use synthetic libraries in Chromium on a Linux container. "Slow phone" means a 390 × 844 screen with 4× CPU throttling. No physical phone and no live account were used, so real times on a device are unknown. The owner's library was checked later, see [Final stabilization](#final-stabilization-v0180).

## Summary by phase

| Phase | State | What changed |
| --- | --- | --- |
| 1 Practice fixes | Done | The issue #26 fixes, reviewed again. Prompt hints now also show in exams. English, kana and Japanese answers differ by color, field edge and a script sample (Aa, かな, 漢字), before and while typing, in every design. |
| 2 Storage and backups | Done | Backups are compressed and handled as a stream, for up to 512 MiB of data. Restores check a file completely, save the present library and only then replace it. Words and sentences of finished sessions are stored once, which saves memory and reading but no disk space in Chromium. |
| 3 Answers and Undo | Done on the device | An answer writes about 3 KiB whatever the session's length. The account still stores a session as one whole row (see [later improvements](#later-improvements)). |
| 4 Large libraries and synchronization | Improved, two goals missed | Home, Packs, Vocabulary, starting practice, the first answer and Undo are faster. Opening after an update and sorting Vocabulary still block the page with very large libraries. Synchronization scenarios pass against isolated services. |
| 5 Learned packs | Done | Pack settings → **After the exam is passed**: 10, 20, 50, an own number or Unlimited (default), per pack and synchronized. |
| 6 Appearance | Done | Classic stays the default. Refined, Cadence, Paper and Playback are selectable and adjustable. |
| 7 Verification | Done with synthetic data | See [tests](#automated-tests) and [what was not verified](#limits-and-unverified-scenarios). |

## Storage and memory

Backups, one library each, v0.17.7 → candidate. The size is the expanded JSON.

| Library | File | Write | Check | Replace | Extra memory while restoring |
| --- | --- | --- | --- | --- | --- |
| 124 MiB | 124 → 8.3 MiB | 3.2 → 4.9 s, longest block 1,133 → 60 ms | | 32.1 → 28.6 s | 2,592 → 192 MiB |
| 152 MiB | refused → 10.2 MiB | 5.9 s | 6.4 s | 34.8 s | 218 MiB |
| 208 MiB | refused → 12.3 MiB | 7.8 s | 8.0 s | 45.4 s | 263 MiB |
| 270 MiB (192 MiB account maximum plus local data) | refused → 16 MiB | 12.6 s | 14.2 s | 67.8 s, longest block 1.6 s | 320 MiB |

Synthetic text repeats more than real vocabulary, so real files will compress less well.

What a library of 5,000 words and 50,000 answers stores:

| | v0.17.7 | Candidate |
| --- | --- | --- |
| Rows of finished sessions | 48.8 MiB | 13.5 MiB + 4.2 MiB of shared words and sentences |
| Answers | 19.1 MiB | 19.1 MiB |
| Saved history for quick starts | 16.3 MiB | 16.4 MiB |
| All rows | 88.0 MiB | 56.9 MiB |
| Files on disk, after three restarts | 35 MiB | 38 MiB |
| Memory with this library | 62 MiB | 49 MiB |

**The disk does not shrink.** Chromium already compresses its database, so repeated words cost little there, and both builds move between 35 and 48 MiB as it tidies up. What shrinks is what Kotoba reads, holds in memory and compares when it synchronizes. Browsers that do not compress would also save disk space; that was not measured.

- Kept on purpose: every answer, every question as it was asked, exam results and corrections. Nothing is deleted or shortened to save space.
- Recovery copies of synchronization are compressed too. Above 48 MiB a conflict still keeps only the records involved, as before.
- The audio cache and the analyzer keep their existing limits.
- A backup is recommended only when this browser can make one of that size.

## Performance

### By session length

2,000 words, slow phone, v0.17.7 → candidate. The goals were 250 ms for the 95th percentile of feedback and Continue, 350 ms for the first answer and no block above 200 ms.

| Questions | Feedback, median / 95% | Continue | First answer | Undo | Longest block | Written per answer |
| --- | --- | --- | --- | --- | --- | --- |
| 10 | 83 / 92 → 89 / 103 ms | 68 / 84 → 75 / 82 ms | 153 → 143 ms | 252 → 81 ms | 72 → 70 ms | 77.6 → 3.2 KiB |
| 50 | 84 / 94 → 108 / 123 ms | 76 / 101 → 89 / 121 ms | 139 → 173 ms | 245 → 78 ms | <50 → 67 ms | 322.2 → 3.2 KiB |
| 100 | 90 / 98 → 80 / 129 ms | 84 / 100 → 66 / 92 ms | 129 → 132 ms | 257 → 70 ms | <50 → 50 ms | 590.7 → 3.2 KiB |
| 200 | 115 / 144 → 83 / 105 ms | 120 / 132 → 65 / 102 ms | 160 → 148 ms | 253 → 63 ms | <50 → 56 ms | 1,129.8 → 3.2 KiB |
| 500 | 166 / 173 → 93 / 121 ms | 188 / 215 → 78 / 94 ms | 222 → 166 ms | 295 → 75 ms | 53 → 61 ms | 2,746.6 → 3.2 KiB |

All three goals are met here. Up to 100 questions both builds are about equally fast: at 50 the candidate was about 25 ms slower in this run, at 100 it was faster. The gain is in long sessions, in Undo and in what is written.

### By library size

Median of two rounds, v0.17.7 → candidate. In brackets the longest block of the page.

| Step | 5,000 words, 50,000 answers, slow phone | 10,000 words, 100,000 answers, slow phone | 25,000 words, 150,000 answers, slow phone | 10,000 words, desktop |
| --- | --- | --- | --- | --- |
| Open again | 1.7 → 1.7 s | 2.6 → 2.2 s | 5.8 → 4.2 s | 2.4 → 1.9 s |
| Packs | 628 (397) → 413 (139) ms | 748 (531) → 493 (207) ms | 1,129 (922) → 394 (174) ms | 197 → 120 ms |
| Vocabulary | 680 (254) → 638 (175) ms | 883 (426) → 685 (283) ms | 1,598 (1,121) → 1,384 (871) ms | 271 → 192 ms |
| Start practice | 808 (568) → 353 (77) ms | 1,291 (1,005) → 495 (161) ms | 2,007 (1,712) → 882 (499) ms | 332 → 126 ms |
| First answer | 190 (78) → 168 (70) ms | 417 (208) → 257 (127) ms | 1,056 (585) → 267 (125) ms | 49 → 49 ms |
| Undo | not measured | about 1,100 → 115 ms | not measured | not measured |
| Pack overview | 2.1 → 1.6 s | 3.1 → 2.7 s | 6.3 → 4.7 s | 3.4 → 1.9 s |
| Statistics | 2.2 → 1.8 s | 3.1 → 2.9 s | 6.6 → 4.8 s | 3.4 → 1.9 s |
| Memory | 62 → 49 MiB | 114 → 87 MiB | 220 → 166 MiB | 113 → 87 MiB |

With 1,000 words both builds are about equal. The slow-phone columns for 10,000 and 25,000 words come from the last build of phase 4; the designs added since cost Classic nothing measurable.

Goals missed:

- Starting practice blocks the page for about 500 ms with 25,000 words on the slow phone (1,712 ms before).
- Vocabulary blocks for 283 ms with 10,000 words and 871 ms with 25,000 while it sorts and opens (426 and 1,121 before).
- The first start after the update rebuilds saved history: 5 to 8 s on the slow phone with 10,000 to 25,000 words, once.
- Replacing a very large library during a restore takes 30 to 70 s. The previous library stays until the last step.

### By design

One build, 2,000 words. Median / 95th percentile in ms.

| Design | Phone: feedback | Phone: Continue | Phone: first answer | Desktop, 500 questions: feedback | Desktop: Continue | Memory |
| --- | --- | --- | --- | --- | --- | --- |
| Classic | 82 / 103 | 65 / 84 | 163 | 104 / 118 | 95 / 122 | 24 MiB |
| Refined | 89 / 106 | 74 / 90 | 180 | 109 / 139 | 108 / 157 | 25 MiB |
| Cadence | 91 / 106 | 74 / 93 | 160 | 106 / 139 | 96 / 122 | 24 MiB |
| Paper | 111 / 171 | 98 / 132 | 215 | 95 / 124 | 93 / 142 | 25 MiB |
| Playback | 99 / 127 | 85 / 115 | 186 | 118 / 184 | 115 / 164 | 25 MiB |

The first words of a session in a design also load the parts of its Japanese typeface, which costs more in Paper. Classic requests none of the design files. The installed application downloads 95 KiB more than v0.17.7; typefaces load only when a design or setting uses them and then stay available offline.

## Synchronization

No live service was contacted. "Isolated" means the real SQL in PGlite or a mocked service in a real browser.

| Scenario | Result | Evidence |
| --- | --- | --- |
| Practice on the phone, then return to an open desktop tab | Passes, isolated | `v0171-sync.spec.ts`: an old question never takes an answer after the phone went on |
| Two devices, edits at the same time | Passes, isolated | `rowSync.test.ts`, `merge.test.ts`: compatible work combines in any order; a real conflict keeps both versions and asks |
| Return from the background, long inactivity | Passes, isolated | `freshness.test.ts`: the first answer waits for at most one second, once |
| Connection lost, slow network, failed requests, reconnection | Passes, isolated | `freshness.test.ts`, `service.test.ts`, `v0171-sync.spec.ts`: study goes on; retries after 1, 2 and 4 s |
| Interrupted upload or download, lost confirmation | Passes, isolated | `rowSync.test.ts`: missing parts continue under the same operation; nothing counts twice |
| Finishing a session while synchronizing | Passes, isolated | `rowSync.test.ts`: an edit made while an exchange is applied is never overwritten |
| Large first download | Passes, isolated | `rowSync.test.ts` in pages, resumable; transfer time on a real connection not measured |
| Long unlimited session | Improved | An active session above 100 questions is sent less often, at most once a minute. Its row is still sent whole |
| The rare conflicts the owner reported earlier (A41, A85) | Not reproduced | Needs the report from the affected device, see Settings → About Kotoba → Report a problem |

**Many users, estimated.** With isolated PostgreSQL an idle check took about 0.2 ms, saving an answer 1.3 to 2.3 ms and reading changes 0.4 ms, the same for 1 and 60 accounts (480,000 rows). An answer needs about 600 bytes with its index. A free project's 500 MB would hold around 800,000 answers in total before other data. Storage and monthly transfer therefore end the free plan long before computing does. PGlite says nothing about connections, network or hosted limits; a real load test needs a separate project and authorization.

## Compatibility and migration

- IndexedDB version 15 → 16. New stores belong to the device; learning records are not rewritten. Tested with 10,000 words and 100,000 answers, including an aborted upgrade, and as an installed application from v0.17.7 with an unfinished session, waiting changes and cached audio.
- An older tab becomes read-only and asks for a reload.
- Backup format 16, pack formats and the synchronization protocol are unchanged. Files of every earlier version restore. v0.17.7 cannot open the new `.json.gz` files until they are unpacked.
- Two optional fields are new: prompt hints of a meaning and a learned pack's question count. An older version drops them when it writes that word or pack. Update all devices first.
- Appearance is kept on each device. Existing settings are untouched and everyone starts with Classic.
- Procedure and way back: [SETUP.md](../../SETUP.md#updating-to-v0180).

## Designs compared with the prototypes

Left the approved prototype, right the application with a synthetic library.

![Refined](issue-27/compare-refined.jpg)
![Cadence](issue-27/compare-cadence.jpg)
![Paper](issue-27/compare-paper.jpg)
![Playback](issue-27/compare-playback.jpg)

Desktop: [Refined](issue-27/desktop-refined.jpg), [Cadence](issue-27/desktop-cadence.jpg), [Paper](issue-27/desktop-paper.jpg), [Playback](issue-27/desktop-playback.jpg). Phone: [Refined](issue-27/phone-refined.jpg), [Cadence](issue-27/phone-cadence.jpg), [Paper](issue-27/phone-paper.jpg), [Playback](issue-27/phone-playback.jpg).

Deliberate differences:

- **More controls.** The application keeps everything the prototypes did not show: study time and volume at the top right, Finish session in the header, Practice difficult words and Overview on packs, all Vocabulary filters.
- **Names.** Pages keep their names. *Study desk*, *On the shelf* and 今日 are left out as decoration, and *Dialogue* is *Recent sentences*, because the sentences are separate lines and not a conversation.
- **Answer position.** All exercises of a design start at one height, slightly higher than in the prototypes, so long feedback fits without moving. Cadence starts lower because its two sides are shorter.
- **Header of an exercise.** The close button, title and progress keep the application's order in all designs.
- **Covers** show the first word of a pack, because packs have no picture.
- **Prompt hints switch** left out: hints are approved everywhere and written by the learner.
- **Statistics** keep their present charts in the design's colors.

## Automated tests

| Check | Result |
| --- | --- |
| Unit and database tests (Vitest) | 1,390 passed, 27 opt-in tests skipped (large benchmarks and a hosted service) |
| Complete browser run (Playwright, Chromium) | 791 passed, none failed, 30 opt-in tests skipped, on `39dc90e` (application code of the candidate) |
| Type check, formatting, `git diff --check` | Passed |
| Upgrade from v0.17.7, 10,000 words and 100,000 answers | Passed, 5 of 5 steps |
| Installed application upgraded from v0.17.7 | Passed, 5 of 5 steps |
| Screen inventory of Classic against v0.17.7 | 580 screens, no console error, no new overflow, small text or small touch target. 238 pictures are identical. The other 342 are almost all exercises, exams and introductions (phase 1), with Pack settings, the word editor (prompt hints) and Settings → Appearance. About 20 single pictures, such as results, the daily goal and exam history, also differ and were compared by their measurements only |
| Contrast of all palettes, modes and 300 custom color combinations | Passed at 4.5 : 1 for text |

The skipped browser tests are picture galleries and optional cases that need a switch. They were not counted as passed. One browser run of phase 4 had two failures, both outdated expectations of the tests (a changed sentence in Pack settings, and reading a compressed backup as text); both were corrected and passed.

## Limits and unverified scenarios

- No physical phone, no real Japanese keyboard, no listening to answer sounds, no Safari or Firefox run.
- No live account.
- An earlier browser run failed once in `journeys.spec.ts` ("mixed session completes": the Continue button was replaced while it was clicked). It did not fail in 42 repetitions or in either later complete run. The cause is unconfirmed.
- Very low storage was simulated with refused writes, not with a full disk.
- Statistics and Pack overview still read the complete history: 4.8 and 4.7 s with 25,000 words on the slow phone (6.6 and 6.3 s before).

## Final stabilization (v0.18.0)

**Found by an independent review and confirmed**

- A compressed backup of an earlier format was expanded completely before its size was checked. With a limit of 1 MiB the old code expanded 40 MiB. Every path that reads a compressed file now counts while it expands and stops at the limit.
- A file that had to be read a second time kept the rows of the first reading: 9 staged words instead of 6, so a valid backup with another property order did not restore. The second reading now starts from an empty stage.
- The 30-second check uploaded a session of 500 questions 20 times in ten minutes instead of 10. All automatic triggers now follow one pace.

**Found while fixing them**

- A backup of a library that never stops changing was finally read whole. It is now read piece by piece in one transaction: 161 MiB of extra memory for a 124 MiB library, longest block 56 ms, 13.5 s. Writes in other tabs wait during that last reading.
- Only the 30-second check had sent answers that follow each other within 2.5 s. Such a series is now sent after 12 s, or within the minute for long sessions.
- Leaving the page during a running synchronization now also sends what was answered meanwhile. A paused long session no longer slows a short one down.
- Rows staged by a restore whose tab was closed are removed at a later start, no longer only at the next restore.

**Synchronization triggers, on a simulated clock (`schedule.test.ts`).** Long session: at most once a minute. Finishing: within 12 s. Leaving, returning, reconnecting and Sync now: at once. Answers without a pause: never put off. An idle page: every 30 s as before. Switching devices keeps the existing checks (`v0171-sync.spec.ts`, `rowSync.test.ts`, `merge.test.ts`); two visible windows on one device each keep their own pace.

**Storage reviewed as a whole.** `together.test.ts` takes a library as v0.17.7 stored it through packing, practice, backup, restore and Undo. Journals, shared entries, staged rows and rollback copies leave nothing obsolete behind; one small copy per pack journey stays by design. A v0.17.7 page beside an ongoing v0.18.0 session changes nothing locally, and it validates each row before an upload, which the new stored forms do not pass.

**The owner's library**, one backup supplied for this check, in a throwaway browser profile without network access. No content was printed or kept.

Compared before and after the update, after the repacking of finished sessions, after a restore from the new backup and after a restore from the v0.17.7 backup: words, packs, folders, sentences, sessions, answers, corrections, study time, settings, pack progress and Undo records, and what Statistics and each pack's Progress, Difficult and Exams pages show. **All 124 comparisons were the same.** A second run used a copy in which v0.17.7 had left a session unfinished: all 126 were the same, and the session resumed at the same question and count.

| With this library | v0.17.7 | v0.18.0 |
| --- | --- | --- |
| Backup file | 10.4 MiB | 1.8 MiB |
| Answer to feedback, slow phone, median / slowest | 153 / 214 ms | 147 / 196 ms |
| Continue, slow phone | 143 ms | 150 ms |
| Undo, slow phone | 251 ms | 136 ms |
| Open Home, slow phone | 599 ms | 576 ms |
| Packs, slow phone | 511 ms | 297 ms |
| Vocabulary, slow phone | 421 ms | 429 ms |
| Restore, desktop | | 4 s |

The first visit to Vocabulary and Statistics directly after the restore was slower on the slow phone (447 → 570 and 209 → 530 ms, one measurement each); later visits were not. The check ran without an account, so synchronization of this library was not part of it.

**Final checks of v0.18.0** (application code `553f209`; later commits change documents and a checking script only)

| Check | Result |
| --- | --- |
| Unit and database tests | 1,410 passed, 27 opt-in tests skipped |
| Complete browser run | 797 passed, none failed, 30 opt-in tests skipped |
| Upgrade from v0.17.7, 100,000 answers, with an ongoing session and an old page beside it | Passed |
| Installed application, v0.17.7 → v0.18.0, online and offline | Passed, 5 of 5 steps |
| All five designs: open keyboard, long feedback, answer languages, navigation, change during a session, 360 to 2560 px | Passed as part of the browser run |

Not verified: a physical phone and its keyboard, Safari, Firefox, live synchronization.

## Later improvements

Left out of v0.18.0 by the owner's decision:

- Synchronizing long sessions as changes. It needs new server functions and a migration.
- Perfect speed above 25,000 words.

## Checklist after the release

1. Keep the v0.17.7 backup of every device.
2. Update every device: Settings → About Kotoba → Apply available update. Check the version.
3. Compare the number of words and answers, then answer ten questions, undo one and finish.
4. Synchronize and check the second device.
5. On the phone, type Japanese with the usual keyboard, open and closed, and try each design for one session.
6. Only then write prompt hints.
