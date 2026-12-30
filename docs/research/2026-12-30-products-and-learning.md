# Other products and learning evidence: what is worth taking into Kotoba

Research for issue #26 (section 2, the literature part of section 3 and the product lessons of section 4). Written 2026-12-30 against v0.17.7 (`39401af`). Nothing here is approved or implemented.

## How far to trust this

**No product was used hands-on.** This session could open only GitHub and npm, so most product sites and all papers were read as search-result excerpts. **No paper was read in full.** Labels:

| Label | Meaning |
| --- | --- |
| **[Doc]** | Vendor's own documentation or source, opened and read |
| **[Snip]** | Vendor or official page seen only as a search excerpt |
| **[User]** | Community or third-party report, also an excerpt |
| **[Study]** | Published research, seen as an abstract or an excerpt, sometimes of a later review |
| **[Kotoba]** | Checked in this repository's code or specification |
| **[Measured]** | Measured for this report |
| **[Idea]** | My inference or proposal, not evidence |

Before a decision rests on a **[Snip]** or **[Study]** figure, someone should open the source.

## Ranked findings

| # | Finding | Type | Confidence | Effort |
| --- | --- | --- | --- | --- |
| 1 | No current exercise or exam asks the learner to understand a word inside an unfamiliar Japanese sentence | Experiment, owner decision | High that the gap exists, medium that closing it helps | Medium |
| 2 | Typing Japanese into the English field is graded wrong. Catch it before grading | Small change, owner decision | High on behavior, medium on benefit | Small |
| 3 | Three successes count the same whether minutes or days apart, but spacing matters more than the number | Measure first, keep the rule | High on spacing, low on "three" | Small |
| 4 | Up to five of nine required exercises repeat something a harder one already showed | Experiment | Medium, with real counter-evidence | Medium |
| 5 | A check of a game's or show's text against the library is the most useful new capability | Prototype after fixes | Medium | Large |
| 6 | Prompt hints per meaning (section 1E) and "correct, but not this one" feedback solve ambiguity better than looser grading | Ready (1E) | Medium to high | Small to medium |
| 7 | Keep authored grading rules. A dictionary may suggest answers in the editor but never decide a grade | Keep, optional prototype | High | None to medium |
| 8 | Monkeytype's lesson is quiet defaults and a still screen, not its number of settings | Design guidance | Medium | Small |

## The same tasks in different products

### Task A: same Japanese prompt, English or kana wanted

- **Kotoba now.** The field's placeholder is "Type the English meaning…" or "ここに入力…", which disappears on typing (`TypedAnswer` form in `src/practice/ExerciseView.tsx`). An answer in the wrong script is compared like any other and marked incorrect (`evaluate` in `src/practice/exercises.ts`). **[Kotoba]**
- **WaniKani.** Text above the field names both the item and what is wanted, such as vocabulary reading or vocabulary meaning **[User]** [W4]. Its purple and pink show the item type, not the answer type, and users report confusing them **[User]** [W4]. Kanji or a reading typed into a meaning field makes the field shake with a message and allows another try, with no effect on progress **[Snip]** [W1, W2].
- **Lesson.** The persistent label in 1B is right. Color alone is a weak cue.
- **Adaptation (finding 2) [Idea].** In Type the meaning, if the submitted text contains kana or kanji and matches no accepted answer, keep it in the field and say "Answer in English". Record nothing. The mirror case, Latin letters left in a kana field, needs care because of unfinished conversion. This accepts no new answer, so grading is not broadened.
- **Trade-off.** It gives a second look at the prompt after a slip. Leave it out of exams unless the owner decides otherwise. Do not extend it to typos: Kotoba's one-attempt rule is clearer.
- **Measure.** Count wrong-script answers in stored attempts before and after. If they are rare once 1B ships, skip this.

### Task B: a wrong or mistyped answer

| Product | What happens |
| --- | --- |
| Kotoba | Exact match after normalization. Accept once or Always accept, both visible and tied to a named word or blank. The original verdict is kept **[Kotoba]** (spec, "Practice, scoring and evidence") |
| Anki | Typed text is only compared. "This feature does not change how the cards are answered": the learner rates it **[Doc]** [A2] |
| WaniKani | Shake and retry for listed cases, including small-kana slips and a missing "to" **[Snip]** [W1] |
| Quizlet | Strictness is a setting, strictest by default for two-language sets. Language-model grading is in the paid plan. The learner can override **[Snip]** [Q1, Q2] |
| Bunpro | Written hints for common wrong answers. Staff say about 7,000 were added for N4 in a month **[Snip]** [B1] |

- **Feedback evidence.** In a Luganda–English study with 258 learners, showing the correct answer after an error raised later recall greatly (reported as 494% relative). Telling learners only right or wrong did not help **[Study]** [S1]. Kotoba already shows the full answer. **Keep it.**
- **Multiple choice.** Wrong options can be remembered as true, and immediate feedback reduces that **[Study]** [S2]. Kotoba gives immediate feedback in practice. Plausible options from the learner's own words (`distractors`, `src/practice/exercises.ts`) fit the finding that competitive options help. **Keep it.**

### Task C: synonyms

- **Learner problem.** "work" can mean 働く, 仕事 or 効く. A learner who knows the word can still fail the question.
- **Kotoba now.** Other matching words *in the answer scope* appear as "Not …" (`conflicts` in `src/practice/exercises.ts`). With no such word in the library, the cue stays ambiguous. **[Kotoba]**
- **WaniKani** lets a learner add personal synonyms from the review **[Snip]** [W3]. Kotoba's Always accept matches this.
- **Bunpro** uses staged hints (more shown on each press) and a configurable default level **[User]** [B2]. Users also complain that "try again" hints can feel like a rejection or be unclear **[User]** [B3].
- **MaruMori** avoids English-to-Japanese cards because English is too ambiguous **[User]**, developer posts [M1].
- **Adaptation (finding 6) [Idea].** Ship 1E as written: one short authored hint per meaning, shown only when that meaning is the cue. Where a wrong answer is another word in the library with the same English meaning, feedback could add one line: "開く also means open. This question asks for 開ける." The grade stays unchanged. Do not build staged hints: they add taps, and Kotoba counts pre-answer help as assistance.
- **Keep** English-to-Japanese production, but as an option. Comprehension focus already leaves out word building in groups (spec, Pack settings).
- **Measure.** Share of production errors where the learner chose Accept once, and errors that match another library word, before and after.

### Task D: related cards giving each other away

- **Anki** delays sibling cards of one note, with separate options for new, review and multi-day learning cards, until the next day **[Doc]** [A1, A3].
- **Kotoba now.** The next question avoids the previous word where possible (`previous` in `src/practice/engine.ts`) and a word gets each exercise at most once per guided session. No rule covers a *different* word's feedback showing an answer, or the same word returning two questions later in another exercise. **[Kotoba]**
- **Adaptation [Idea].** Do not copy next-day delay: it is a compulsory schedule. When planning, prefer at least three questions between two exercises of one word, and place an exercise that shows the reading or meaning after the one that asks for it. When too few questions remain, the owner's rule applies: finish shorter instead of repeating at once.
- **Evidence.** Longer gaps between retrievals help delayed recall. A meta-analysis of 98 effect sizes found a medium-to-large effect for second-language learning **[Study]** [S3]. No source gives an ideal gap of three questions. That number is a guess.
- **Measure.** In seeded sessions, count questions whose answer was visible in the last three screens. This tests logic, not learning.

### Task E: adding or correcting a word

- **Anki** offers Edit during study and returns to the card **[Doc]** [A1]. At eight failures it tags a card a *leech*, suspends it by default and advises rewriting the card first **[Doc]** [A4].
- **Quizlet** has the learner build or reuse sets; it was not possible to compare its creation steps.
- **Kotoba now.** Edit word and Edit sentence are in feedback, and unanswered questions update at once. A shared pack can be corrected from an edited ZIP (D54). **[Kotoba]** This is already stronger. **Keep it.**
- **Adaptation [Idea].** Borrow only the advice: when a word keeps failing the same skill (say six misses), Overview's Difficult tab could show "Often missed. Check its meaning, hint or example." No suspension, no notification.
- **Measure.** Accuracy in the ten attempts before and after an edit of such a word. Expect some improvement by chance alone, so compare with unedited words.

### Task F: preparing for a specific game or show

- **jpdb** has ready-made decks for named anime, novels and visual novels **[Snip]** [J1]. Its coverage number weights each word by how often it occurs **[User]** [J2]. Deck order decides which new words come first **[Snip]** [J3]. Per-deck coverage targets appear to be a paid feature **[User]** [J2].
- **Jiten**, an open-source alternative, separates coverage of the running text from coverage of unique words, and can pick the fewest words that reach a target **[Snip]** [J4]. It combines Sudachi, JMdict and a set of conjugation rules on a server **[Doc]** [J5].
- **Migaku** tracks unknown, learning and known words, highlights sentences with exactly one unknown word, and gives a rough comprehension score **[Snip]** [G1].
- **Kotoba now.** No tool compares text with the library. **[Kotoba]**
- **Coverage evidence.** Comprehension rises gradually, with no sharp threshold, over 90–100% coverage in reading **[Study]** [S4]. For video, one study with invented words suggested about 95% as a good target and 80% as a minimum **[Study]** [S5]. No source tested games or Japanese. The unit "word" is also less clear in Japanese.
- **Adaptation (finding 5)** is described below under "Future options".

### Task G: variety, pacing and personality

- **Renshuu** advertises very wide customization **[Snip]**, a mascot, and multiple choice, typing and writing **[User]** [N1]. One review calls it dated, another warns about its complexity **[User]** [N1].
- **MaruMori** wraps study in an Adventure track with batches unlocked for spaced review **[Snip]** [M2].
- **Memrise** uses short clips of native speakers, limited per day in the free plan **[Snip]** [E1]. Community courses were moved to a separate site in 2024 **[User]** [E2], a reminder that user-made content is safest in files the user owns.
- **Lesson.** Keep Kotoba's few exercises, free choice and exportable packs. Reject adventure maps, unlocked rewards and daily batches. Several voices per word could help listening, but that is a separate question and was not researched.

## What the learning evidence says about Kotoba

### 1. Understanding a new sentence is not tested (finding 1)

- **Problem.** The goal is to understand Japanese in games and dialogue. The current sentence exercises show the English translation and ask for the missing Japanese. Exams test meaning, reading, building and the pack's own sentences, also with translations. Meaning in context, which went from Japanese sentence to meaning, is retired. **[Kotoba]** (spec, "Learner-facing exercise names" and "Practice, scoring and evidence"; `currentExercises` in `src/practice/exercises.ts`)
- **So:** a 90% exam shows strong knowledge of the pack. It does not show understanding of unseen Japanese, and the interface should not suggest that it does.
- **Evidence.** Practice testing does transfer to new situations, but modestly (d about 0.4 over 192 effects), and not when helpful conditions are missing **[Study]** [S6]. Recalling a meaning in a sentence that does *not* give it away led to better retention, and better recognition in a new context, than guessing it from an informative one **[Study]** [S7]. A follow-up found retrieval only about as good as rich context **[Study]** [S7]. Varied sentences beat a repeated one for recalling meaning in a study of bilinguals **[Study]** [S8]. Reading was faster with repeated sentences **[Study]** [S8].
- **Adaptation [Idea].** Start with the voluntary evaluation below, outside progress and exams. If it shows a gap, consider an optional exercise: a Japanese sentence, the target marked, no translation until after the answer, and the meaning typed. Prefer a sentence the learner has not seen.
- **Conflicts to raise with the owner.** Meaning in context and Japanese-only completion were retired deliberately (D50 and the spec). It needs different authored sentences per meaning, and many packs may have one. Kotoba already rotates sentences by meaning and by least recent use (`nextContextExamples`, `src/practice/contextRotation.ts`). **Keep that.**
- **Cost.** Authoring time is the real cost. Runtime cost is small.

### 2. Three consecutive successes (finding 3)

- **Kotoba now.** Two misses in the last five observations flag a skill. Three consecutive independent successes clear it, within or across sessions (`DIFFICULTY_*` in `src/analytics/metrics.ts`). The specification correctly calls such rules engineering heuristics. **[Kotoba]**
- **For.** Repeated retrieval after the first success helps, while more study does not **[Study]** [S9]. Higher first-session targets help, with shrinking returns **[Study]** [S10].
- **Against reading much into it.** One success in each of three spaced sessions gave 68% recall a week later, against 26% for three successes in one session. The benefit of a higher first-session target disappeared after three relearning sessions **[Study]**, reported in a review [S10].
- **Conclusion.** Three is reasonable and not proven. The studies used a set number of successes with word pairs, not consecutive successes that clear a warning. A word cleared by three sessions in one evening has weaker evidence than one cleared over three days.
- **Recommendation.** Keep the rule. First measure how often cleared words fail again within 30 days, comparing streaks completed in one day with streaks over two or more days. If the difference is large, consider wording such as "3/3, all today" on the Difficult list. Never delay practice, add a due date or withhold recovery.
- **Limit.** Harder words may be practiced in a different pattern, so this comparison shows association, not cause.

### 3. Exercises after a stronger skill (finding 4)

- **Kotoba now.** Full preparation needs one success in every applicable exercise. Matching, both simple choices and sentence choice are 4 of 9 tasks but 21 of 100 weight points. Self-rated Flashcards have the largest weight, 20 (`preparationWeights`, `src/progression/skills.ts`). With all nine applicable and none credited, a 50-word pack needs 450 successes. **[Kotoba]**
- **Precedent.** Already familiar credits five easier exercises at once. In recovery, typing the meaning may already cover a recognition failure for the same sense (`recoversRecognition`, `src/analytics/metrics.ts`). **[Kotoba]**
- **Evidence for fewer.** Repeating a task that needs less than the learner has shown probably adds little **[Idea]**. Learners' predictions did not match their later recall **[Study]** [S9], a reason not to give a self-rating the highest weight.
- **Evidence against.** In paired-word learning, recall formats were better for producing spelling, but recognition formats were preferable when spelling was not the goal **[Study]** [S11]. Kotoba's goal is comprehension, so quick recognition may be good value per minute.
- **Experiment [Idea].** Let an independent success cover the easier exercise of the same sense: Type the meaning → Japanese → English and Matching; Word building → English → Japanese choice; typed completion → its choice version. Keep the easier ones for new or weak words. The saving occurs only when the harder exercise comes first, so simulate it on real histories before building.
- **Risks.** It changes progress and exam access. Saved progress must not fall, and D39 and D51 would need revision. Familiarity credit and Recheck should stay: self-rating is quick but unreliable, and Recheck corrects it.
- **Measure.** Delayed recall per minute, not session accuracy. Session accuracy will drop when easy questions go.

### 4. Similar words together

Studies disagree on whether learning related words together causes interference: several found harm, others no difference **[Study]** [S12]. Do not reorder packs automatically. A cheap alternative is to use mistakes: when a learner answers with another library word, show the two side by side in feedback. For pack authors, a note about transitive and intransitive pairs is enough.

### 5. Group progression

No source supports a specific group size or the 40% unlock. Spacing evidence favors returning to earlier groups **[Study]** [S3], which Kotoba's optional earlier vocabulary does. Keep the numbers and describe them as workflow, not mastery.

## Fair grading: three tools compared

| | Authored rules (now) | JMdict-type dictionary | Morphological analysis (Lindera, already shipped) |
| --- | --- | --- | --- |
| Can decide | Exactly what the author allowed | Which English words are listed for a Japanese word | The likely dictionary form and part of speech in a sentence |
| Cannot decide | A correct answer nobody listed | Which sense the sentence uses, or whether two words are interchangeable | Whether an English answer is right, or whether two kana answers are the same word |
| False positives | Lowest. Risk is an author's or learner's bad addition | High if used for grades | Moderate for homographs |
| Size | None | 0.7 MB compressed for 23,120 common entries, 3.0 MB for 101,851 headwords **[Measured]** on third-party JSON | 11.5 MB dictionary plus 2.2 MB program, already in the app **[Kotoba]** |
| Licence | The user's own content | CC BY-SA 4.0 with attribution. Derived files keep the licence **[Doc]** [L1], **[Snip]** [L2] | MIT program, separate IPADIC terms, notices already included **[Kotoba]** |
| Offline speed | Instant | Lookup should be instant once loaded. Not measured on a phone | 3.5 ms per later sentence on one core. First load 0.4–6.3 s in simulated conditions **[Kotoba]** ([report](../furigana/options.md)) |

- **Why a dictionary must not grade [Measured].** In the common-word file, 72.6% of entries share at least one English gloss with another entry and 60.4% share their first one. "Rent" is listed under both 借りる (borrow) and 貸す (lend). "Open" is listed for 13 entries, including 開く, 開ける and 咲く. Method: glosses in lowercase, without "to" and text in parentheses, at most six per entry. The file is a derived subset, so full JMdict will differ.
- **What morphology does well [Measured].** Over 30 short sentences I wrote, Lindera turned 食べさせられた into 食べる, 逃げちゃった into 逃げる and 知らねえ into 知る. It read きいた as きく without telling 聞く from 効く, and gave 開ける both for 窓を開けた (あける) and 視界が開けた (ひらける). This is a demonstration, not an accuracy score.
- **Already in place.** A dictionary form in a conjugated blank gets one prompt, such as "Correct word, but use the past tense" (`sentenceForm`, `src/practice/conjugation.ts`). Bunpro has similar tense hints **[Snip]** [B1]. **Keep it.**
- **Recommendation.** (1) Keep authored rules for every grade. (2) Use Lindera for text matching and pack checks. (3) If owners often add the same answers, prototype *suggested accepted answers* in the word editor, each off until chosen. One simple rule needs no dictionary: for "to save", offer "save". (4) Settle the licence before shipping JMdict. Suggestions a user copies into a shared pack may carry its terms: I am not certain, so ask.

## Future options

| Option | View | Why |
| --- | --- | --- |
| **Check a text against the library** | Prototype | The clearest link to the goal. Paste a script or subtitles, analyze locally with Lindera, and store nothing unless asked |
| Pack-quality view | Next, small | Extends the existing "lacks an example" note. Automatic: missing example or translation, blank not found, duplicate, conjugated blank accepting a dictionary form. Editorial: naturalness, sense, nuance |
| Mistake patterns by skill | Later | Use existing attempts. First useful one: "you answered with this other word" |
| Learning-efficiency statistics | Defer | Minutes per correct answer rewards easy questions. Delayed recall is needed first |
| Bulk editing | Later | Useful for tags and hints. The ZIP correction route covers much of it |
| AI-written packs | Outside the app only (B04) | An external file plus the quality checks. Practice never depends on it |

**Text check, minimum version [Idea].** Show running-text coverage and unique-word coverage separately, then unknown words by frequency *and* where they fall. An average can hide the problem: with 97% coverage in 1,000 words, all 30 unknown words could sit in one quest dialogue. So also show the worst stretch of about 50 words, and sentences with exactly one unknown word.
Matching must be labelled *approximate*: homographs, names, compounds and kana spellings will be wrong at times. "Known" needs a stated definition, for example recent independent success in Recalling the meaning, never Already familiar alone. Unknown words may be added to a chosen pack, without generated meanings.
**Verify** with five short texts whose words are labelled by hand. Suggested bar: 95% of library words found and under 5% false matches. **Legal:** never publish or sync pasted text.

## A small voluntary evaluation

**Question.** For equal study time, does a mix with fewer recognition questions, or with meaning recall in Japanese-only sentences, improve understanding of unseen sentences?

1. Take 60 unknown words of similar difficulty, each with two studied sentences and two held-back ones checked by a competent reader.
2. Assign words at random to the current mix or the alternative, 30 each. Keep related words apart. Each learner does both, which removes differences between people.
3. Study each set for 10 minutes on three days within a week, in alternating order. Fix **time**, not questions.
4. Test after 7 and 21 days with a different held-back sentence each time: Japanese only, meaning typed, no feedback until the end. Also test the word alone.
5. Someone who does not know the condition scores the answers against criteria written beforehand.
6. Main result: unseen sentences understood per study minute at 21 days. Also report words recalled, abandoned sessions and a short comfort question.

**What it can show.** With one learner and 30 words per set, a difference has a standard error of about 13 percentage points, so only very large effects are visible. Ten learners bring that to about 4 points at best. For the owner alone it is a check on assumptions, not proof. Stop at any time, no reminders, and results stay on the device unless exported.

## Interface lessons

### Monkeytype in depth

Sources: README, configuration schema and default settings in the public repository **[Doc]** [T1–T3], plus excerpts. I did not type on it and have no latency figures.

| Lesson | Evidence | For Kotoba [Idea] |
| --- | --- | --- |
| **Quiet by default** | Live speed, accuracy and burst, both sounds and the on-screen keyboard are all off. The timer is a thin "mini" style | No live accuracy during a question. Sound off by default. Progress stays one thin bar |
| **The text is the interface** | The README's aim is a natural typing experience, with typed characters shown in place and a focus mode | Prompt and answer keep one position (1C). Nothing appears or moves while typing |
| **Feedback on the spot** | Errors are marked where they occur. "Stop on error" is optional and off | Show the result at the answer. Never mark letters during Japanese composition |
| **Motion helps tracking** | Smooth caret with off, slow, medium and fast. Default is medium | Use short, interruptible motion only to show where attention goes. Never delay Continue |
| **Themes from few roles** | A custom theme is ten colors: background, caret, main, sub, sub-background, text and four error colors | Define a few roles, generate each palette from them, and check contrast automatically |
| **Fast restart by key** | Optional Tab, Escape or Enter restart, and a searchable command line | Existing Enter flow and shortcuts already cover this |

**Do not take:** roughly 190 themes and more than 40 fonts, a large settings page, pace carets, personal bests, challenges or tests that fail at a minimum speed. Monkeytype trains speed. In Kotoba, pressure to answer fast would conflict with careful recall and Japanese input.

### Other references

| Product | Documented lesson | Kotoba |
| --- | --- | --- |
| **Linear** | A redesign reduced visual noise, aligned labels and icons, trimmed excess icons and generated themes in the LCH color space **[Snip]** [I1] | Align and remove before adding. Generate accents in a perceptual space (OKLCH) so contrast stays similar |
| **Things 3** | Quick entry from anywhere, and "Type Travel": start typing to jump to a list **[Snip]** [I2] | On desktop, typing in Vocabulary could go straight to search. Low priority |
| **Bear** | Font, size, line height, line width and paragraph spacing are separate reading settings **[Snip]** [I3] | Offer Japanese font and one density or text-size choice, not five sliders |
| **Obsidian** | Follows the system's light or dark mode by default. Community themes and CSS. Command search accepts synonyms **[Doc]** [I4] | Add System. No user CSS: it would break layouts and support |
| **GitHub Primer** | Raw colors are never used directly. Named roles map to them in each mode, and typography is a set of fixed styles **[Doc]** [I5] | Best technical model for palettes. Answer language, correct, incorrect and difficult keep their meaning in every palette |
| **Raycast** | Validate forms, show that work is in progress, and let a notice carry an action such as Undo **[Doc]** [I6] | Kotoba's notices and local writes mostly match. No command palette needed for six destinations |

I found nothing reliable about the visual design of Things or the wider Raycast interface, so no claim is made about them.

## Keep as it is

- Practice on demand with no due dates. Spacing evidence supports returning on different days, but the learner can do that freely. A quiet "last practiced" date is enough.
- Separate skills per word. Recognition, meaning, reading and production are different abilities, and one score would hide that.
- Exact authored grading, with visible one-tap correction and the original verdict kept.
- Full correct-answer feedback after every miss.
- Files the user owns, offline use and local analysis. jpdb, Jiten and Migaku depend on services for their main features **[Idea]**, from their descriptions.
- No streaks, points, unlocked rewards, forced queues or reminders.

## Decisions for the owner

1. Run the evaluation, and may it test meaning in Japanese-only sentences despite the earlier retirement? *Recommended: yes, outside progress and exams.*
2. Return a wrong-script answer without grading it, in practice only? *Recommended: yes, if stored attempts show it happens after 1B.*
3. Measure relapse after three successes before discussing the rule? *Recommended: yes, no rule change now.*
4. Simulate skipping easier exercises after a harder success? *Recommended: yes, simulation only.*
5. Prototype the local text check after the section 1 fixes? *Recommended: yes.*

## Sources

All accessed 2026-12-30. "Read" means opened. Everything else was seen only as search excerpts.

**Products, read.** [A1] [Anki: studying](https://github.com/ankitects/anki-manual/blob/main/src/studying.md) · [A2] [fields](https://github.com/ankitects/anki-manual/blob/main/src/templates/fields.md) · [A3] [deck options](https://github.com/ankitects/anki-manual/blob/main/src/deck-options.md) · [A4] [leeches](https://github.com/ankitects/anki-manual/blob/main/src/leeches.md) · [J5] [Jiten README](https://github.com/Sirush/Jiten) · [T1] [Monkeytype README](https://github.com/monkeytypegame/monkeytype) · [T2] [settings schema](https://github.com/monkeytypegame/monkeytype/blob/master/packages/schemas/src/configs.ts) · [T3] [defaults](https://github.com/monkeytypegame/monkeytype/blob/master/frontend/src/ts/constants/default-config.ts) · [I4] Obsidian [appearance](https://github.com/obsidianmd/obsidian-help/blob/master/en/User%20interface/Appearance.md), [command palette](https://github.com/obsidianmd/obsidian-help/blob/master/en/Plugins/Command%20palette.md) · [I5] Primer [color](https://github.com/primer/design/blob/main/content/foundations/color/overview.mdx), [typography](https://github.com/primer/design/blob/main/content/foundations/typography.mdx) · [I6] Raycast [toast](https://github.com/raycast/extensions/blob/main/docs/api-reference/feedback/toast.md), [best practices](https://github.com/raycast/extensions/blob/main/docs/information/best-practices.md) · [L1] [jmdict-simplified](https://github.com/scriptin/jmdict-simplified) · Size and gloss data: npm [kotobako-data 26.7.19](https://www.npmjs.com/package/kotobako-data) (common words) and [@langle/ja-en 2026.1223.1](https://www.npmjs.com/package/@langle/ja-en) (JMdict plus Wiktionary and AI-written glosses)

**Products, excerpts.** WaniKani [W1] [shake](https://community.wanikani.com/t/extension-of-shake-animation-and-messages/49453), [W2] [more cases](https://community.wanikani.com/t/shake-animation-and-messages-for-more-scenarios/61494), [W3] [synonyms](https://knowledge.wanikani.com/account-and-membership/wanikani/user-synonyms/), [W4] [colors](https://community.wanikani.com/t/confused-by-the-colours/38493) and [readings](https://community.wanikani.com/t/kanji-reading-vs-vocabulary-reading/43127) · Bunpro [B1] [N4 hints](https://community.bunpro.jp/t/n4-grammar-alternate-answers-update/143029), [B2] [hint levels](https://community.bunpro.jp/t/what-do-the-settings-in-review-hints-do/69097), [B3] [complaints](https://community.bunpro.jp/t/hints-that-fill-you-with-visceral-rage/152123) · [J1] [jpdb](https://jpdb.io/), [J2] [unofficial FAQ](https://kampffrosch94.github.io/posts/jpdb_faq), [J3] [FAQ](https://jpdb.io/faq) · [J4] [Jiten guides](https://jiten.moe/guides) · [G1] [Migaku guide](https://migaku.com/starter-guide) · [N1] Renshuu [store page](https://apps.apple.com/us/app/renshuu/id1542730063), [review](https://cotoacademy.com/blog/learning-japanese-with-renshuu-app-review/) · MaruMori [M1] [thread](https://community.wanikani.com/t/marumoriio-kitsunio-grammar-srs-in-depth-grammar-lessons-reading-exercises-vocabulary-kanji-and-more/30954), [M2] [help](https://knowledge.marumori.io/article/432807928) · Quizlet [Q1] [grading](https://help.quizlet.com/hc/en-ca/articles/360048313652-Using-grading-options), [Q2] [smart grading](https://medium.com/tech-quizlet/how-quizlet-does-smarter-grading-using-ml-and-nlp-to-grade-millions-of-answers-86514323e332) · Memrise [E1] [store page](https://apps.apple.com/US/app/id635966718), [E2] [Wikipedia](https://en.wikipedia.org/wiki/Memrise) · [I1] [Linear](https://linear.app/now/how-we-redesigned-the-linear-ui) · [I2] [Things](https://apps.apple.com/app/things-3/id904280696) · [I3] [Bear](https://bear.app/faq/typography-options/) · [L2] [EDRDG licence](https://www.edrdg.org/edrdg/licence.html)

**Research, abstracts or excerpts.** [S1] [Pashler et al. 2005](https://escholarship.org/uc/item/7fg8h6zq) · [S2] [Butler and Roediger 2008](https://pubmed.ncbi.nlm.nih.gov/18491500/), [Little and Bjork](https://bjorklab.psych.ucla.edu/wp-content/uploads/sites/13/2017/01/LittleBjorkMC2014.pdf) · [S3] [Kim and Webb 2022](https://eld.bl.uk/catalog/100152978253_0x000001) · [S4] [Schmitt, Jiang and Grabe 2011](https://www.lextutor.ca/cover/papers/schmitt_etal_2011.pdf) · [S5] [Durbahn et al. 2024](https://www.cambridge.org/core/product/DFCA6605076705D5762C98F286D16B27) · [S6] [Pan and Rickard 2018](https://sc-pan.github.io/pdf/PR_2018.pdf) · [S7] [van den Broek et al. 2018](https://research-portal.uu.nl/en/publications/contextual-richness-and-word-learning-context-enhances-comprehens/) and [2022 follow-up](https://pmc.ncbi.nlm.nih.gov/articles/PMC9285746) · [S8] [Lauro, Schwartz and Francis 2020](https://doi.org/10.1016/j.jml.2020.104123), [Education Sciences 2025](https://www.mdpi.com/2227-7102/15/9/1264) · [S9] [Karpicke and Roediger 2008](https://pubmed.ncbi.nlm.nih.gov/18276894/) · [S10] [Review citing Rawson et al. 2018](https://journals.sagepub.com/doi/full/10.1177/09637214221100484) · [S11] [Nakata 2016](https://www.degruyterbrill.com/document/doi/10.1515/iral-2015-0022/html) · [S12] [Nakata and Suzuki 2019](https://www.cambridge.org/core/product/F58BA8D70385603B9C42E408BFCB8A10)
