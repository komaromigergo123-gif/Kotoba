# Issue #26 research checkpoint

2026-12-30. Branch `claude/stoic-galileo-tr8xla` from `39401af` (v0.17.7). **Not released:** the issue does not authorize promotion, live server changes or a release. The five fixes of section 1 are built and tested on the branch. Everything else here is research, a prototype or a proposal.

## Fixes ready for review

| Part | Cause found | Now |
|---|---|---|
| **A. Pack session length** | Three limits. `preparationConfig` listed only the first 20 words, `generateQuestions` took 10 of them, and a question that became obsolete during practice was dropped without a replacement. The first session fits because every word still has many exercises open | The session takes as many words as the count needs, missed and difficult words first, and replaces lost questions |
| **B. Expected language** | The only cue was the placeholder, which disappears while typing | "Answer in English", "Answer in kana" or "Answer in Japanese" stays above the field |
| **C. Positions** | Tapped exercises were pushed toward the footer, and desktop centered each exercise type differently | One start and one answer height for every exercise |
| **D. Bar and counter** | The bar showed answered questions, the counter the current one | Both show the current question |
| **E. Prompt hints** | Did not exist | One optional hint per meaning, edited in the meaning's chip |

**A, simulated** (six learners per row, 80% correct, readiness practice to the end of the pack; same code before and after):

| Pack / chosen count | v0.17.7: sessions cut short | Candidate | Same word again within three questions |
|---|---|---|---|
| 40 words / 10 | 0 of 216 | 0 of 216 | 71 → 71 |
| 40 words / 20 | 1 of 114 | 0 of 114 | 192 → 187 |
| 40 words / 50 | 34 of 62 | 0 of 54 | 419 → 185 |
| 120 words / 50 | 125 of 168 | 0 of 141 | 1,311 → 506 |

"Cut short" means fewer questions than both the chosen count and the open requirements. The end of a pack is still shorter, as it should be.

**C, measured** on a 390 × 844 phone, top of the prompt before answering: 172 to 526 px in v0.17.7, 172 px in the candidate. Answering moved the prompt by up to 336 px. Now only feedback that would not fit moves it: 38 px for sentence completion in the same cases. [Questions](issue-26/positions-question.png), [feedback](issue-26/positions-feedback.png), [hint editor](issue-26/prompt-hint-editor.png).

**Decisions this replaces:** the thumb placement of choices (73A, D52) and desktop centering per exercise (D14). Your report in this issue is the opposite of the v0.17.6 one, so please check choices on your phone: they now sit in the middle of the screen, not near the thumb.

**Format:** a pack with hints is written as version 4, which v0.17.7 refuses with a request to update. Nothing else changes format. Update every device before writing hints ([SETUP.md](../../SETUP.md)).

## Decisions for you

| # | Question | Recommendation |
|---|---|---|
| 1 | Release the five fixes? | Yes, after trying choices and typing on your phone |
| 2 | Show prompt hints in exams? They are hidden there now | Show them. The hint is part of the question, and the automatic "Not …" cue already appears in exams |
| 3 | Session length after the final exam | Add a choice of a count or **Unlimited** in Pack settings. Keep Unlimited for every existing pack, so nothing changes until you choose. Design below |
| 4 | Visual direction | A · Quiet as the base. Offer B's Mincho and warm background as settings. Try the [prototypes](../research/prototypes/appearance.html) |
| 5 | Which Appearance settings | Theme with System, four accents, four backgrounds, Japanese typeface, compact spacing, cat on or off. Leave out free colors, sounds and font sizes |
| 6 | Full backups above 128 MiB | Compress backups. Details below |
| 7 | Test understanding of unseen Japanese-only sentences, outside progress and exams? This reopens something you retired | Yes, as a small voluntary evaluation |
| 8 | Return Japanese typed into an English field without grading it, in practice only? | Decide after a few weeks with the new label |

## Research findings, ranked

Sources, evidence labels and limits are in [products and learning](../research/2026-12-30-products-and-learning.md). **No product was used hands-on and no paper was read in full**; most vendor pages were seen as search excerpts.

| Rank | Finding | Benefit and evidence | Effort and risk | Verify by |
|---|---|---|---|---|
| 1 | **A syncable library can be too large to back up** (confirmed defect) | Protects all data. Reproduced | Medium. New file type | Restore at 120, 135 and 185 MiB |
| 2 | **Nothing tests understanding a new sentence.** A 90% exam shows pack knowledge | High that the gap exists, medium that closing it helps | Medium. Needs held-back sentences | The evaluation in the research document |
| 3 | **Long sessions rewrite everything per answer** (AUD-03) | Speed. Measured | Medium. Touches Undo and sync | The benchmark below at 500 questions |
| 4 | **Check a game or show script against the library** | Closest to your goal. Medium | Large. Matching is approximate | Five hand-labelled texts |
| 5 | **Easy exercises after a harder success** may add little | Medium, with counter-evidence | Medium. Changes progress | Simulation first, then delayed recall |
| 6 | **Three successes in one evening count like three days** | Spacing matters more than the number. High for spacing | Small, measurement only | Relapse within 30 days |
| 7 | **At ten questions, 136 of 210 session starts repeat a word** from the last three questions of the session before | Follows from putting missed words first (6A). Unclear if harmful | Small | Same simulation with a gap of three |

**Keep:** practice on demand, separate skills per word, authored grading, full feedback after a miss, files you own. **Defer:** bulk editing, efficiency statistics. **Reject:** dictionary-based grading, streaks, forced queues, AI inside practice. In a common-word dictionary 72.6% of entries share an English gloss with another entry, so a dictionary would accept wrong answers.

The recovery rule (three consecutive successes per skill, across ordinary, pack and difficult practice, with hints, retries and Undo) is covered by existing tests, which pass. No defect was found and nothing was changed.

## Session length after the exam: design

- One optional pack preference, absent on every existing pack. Absent means Unlimited, as D34 decided.
- With a count, each session takes the next words of the rotation, weakest first. The position comes from the answers since the pack was learned, so a new session continues where the last one stopped and no word returns before all others were asked.
- An older device drops the preference when it edits that pack, which returns it to Unlimited. No data is lost.
- Alternatives: use the exam-preparation count for both (simpler, but changes current behavior), or make 20 the default (changes every learned pack).

## Backup capacity

| Limit | What it governs |
|---|---|
| 128 MiB | One full backup file: download, folder backup and restore |
| 192 MiB | What an account can synchronize, as separate records |
| 48 MiB | Whole-library copies: older snapshot sync, going back to it, and full copies kept in a conflict. Above it a conflict keeps only the records involved, labelled as partial |
| 256 MiB or 8 copies | Backups saved on the device before sync |
| 10 MiB / 32 MiB / 64 MiB | A single imported file / a ZIP / its expanded content |

One answer costs about 1.7 KB, mostly the word saved inside its session. With 5,000 words, a full backup stops at roughly 77,000 answers, while the account accepts roughly 116,000. Synthetic backups in the current format:

| Size | Answers | Full backup | Account | Compressed |
|---|---|---|---|---|
| 117 MiB | 96,800 | Works | Fits | 13 MiB |
| 135 MiB | 111,500 | **Refused** | Fits | 15 MiB |
| 184 MiB | 152,600 | **Refused** | Fits | 21 MiB |

The refusal is safe and writes nothing, but the account warning starts at 144 MiB and advises downloading a backup that no longer works.

**Proposal:** write `.json.gz` with the browser's built-in compression and set the expanded limit to at least the account's 192 MiB plus local-only data. Keep reading plain files, warn at 75% of the backup limit, and correct the account warning. Older versions cannot read the compressed file, so keep offering plain JSON below 128 MiB. A phone's memory use while restoring must be measured first.

## Performance

Production builds, Chromium, 390 × 844, page slowed four times, synthetic data, not a phone. Milliseconds, p50 / p95. Answer figures: 27 samples at 100 and 2,000 words, 18 at 5,000 and 10,000. Opening figures: 3 and 2 samples, so treat their p95 as the maximum.

| Words / answers | Build | Reopen | Feedback | Continue | Results |
|---|---|---|---|---|---|
| 100 / 400 | v0.17.7 | 708 / 745 | 167 / 304 | 152 / 226 | 340 / 410 |
| | Candidate | 604 / 624 | 161 / 256 | 136 / 248 | 333 / 405 |
| 2k / 12k | v0.17.7 | 1057 / 1101 | 155 / 250 | 133 / 191 | 308 / 416 |
| | Candidate | 1145 / 1238 | 159 / 235 | 135 / 197 | 306 / 333 |
| 5k / 50k | v0.17.7 | 1641 / 1681 | 149 / 416 | 118 / 162 | 303 / 326 |
| | Candidate | 1649 / 1674 | 163 / 368 | 120 / 205 | 303 / 375 |
| 10k / 100k | v0.17.7 | 2278 / 2691 | 157 / 898 | 119 / 173 | 287 / 322 |
| | Candidate | 2155 / 2251 | 170 / 735 | 125 / 158 | 298 / 392 |

The candidate is neither clearly faster nor slower. Two causes of uneven response stand out, both present in v0.17.7:

1. **The first answer of a session.** At 10,000 words it takes 650 to 900 ms, later ones about 170 ms. Most of the extra time is saving. The likely cause is preparing Undo; confirm with a trace before changing it.
2. **Long sessions.** Every answer rewrites the session and two copies for Undo:

| Questions in the session | Written per answer | Feedback p50 | Continue p50 |
|---|---|---|---|
| 10 | 40 KB | 130 | 95 |
| 50 | 155 KB | 159 | 135 |
| 200 | 569 KB | 179 | 147 |
| 500 | 1.4 MB | 281 | 274 |

**Proposed budgets** on this profile: feedback and Continue p95 under 250 ms, first answer under 350 ms, no task over 200 ms, writes per answer independent of session length. **Next prototype:** store Undo as the difference from the current session.

**Hosting, estimated only:** at 1.7 KB per answer, a learner answering 100 questions a day adds about 5 MB a month. A hundred such learners add about 500 MB a month. Collection size affects the device, while the number of learners affects storage and traffic.

## Visual directions

One [page](../research/prototypes/appearance.html) shows the same questions, feedback, results and Home in four looks, on phone and desktop, with typing and every proposed setting. Download it and open it in a browser. *Current* is today's colors with the new positions.

- **A · Quiet:** same identity, no resting borders, softer buttons.
- **B · Ink:** warm black, Mincho prompts, an underlined field.
- **C · Personal:** plum, rounder, handwritten examples, and a still black cat on Home and results only.

Mincho and handwritten type should use fonts already on the device, because a full Japanese font is several megabytes. Colors cost nothing at run time.

## Plan after your decisions

1. Release the fixes. 2. Compressed backups and corrected warnings. 3. Undo stored as a difference. 4. Session length after the exam. 5. Chosen appearance settings. 6. The evaluation, then the script check.

## Not done

- No real phone, Samsung keyboard or real Japanese input method. Phones, keyboards and composition were simulated.
- No hosted service, second real device or load test. No tracing of reconnecting, device switching or returning from the background.
- No count of taps and scrolls across every screen, and no pack-quality prototype.
- Contrast of the prototype palettes was not measured.

**Your checklist:** on your phone, answer one of each exercise with the keyboard open and closed; run two 50-question exam preparations in a row; type Japanese right after switching from meaning to reading; write a hint and find it in Word building.
