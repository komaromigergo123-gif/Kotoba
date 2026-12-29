# Kotoba Pack

A `.kotoba.json` file is a UTF-8 JSON object with `format: "kotoba-pack"`, a numeric `version` (1, 2 or 3), a name, an optional description, and a vocabulary array in pack order. Each entry has a Japanese form, a primary reading, and at least one English meaning. Optional alternate readings and accepted Japanese forms apply to the entry. Each meaning can have alternate accepted English answers and its own examples. General examples can also be attached directly to an entry.

A contextual example can name the exact Japanese target expression with `targetSurface`. Meaning-specific examples without an explicit target can still be used for contextual recall. Completion requires explicit `segments` that reconstruct the Japanese sentence, with one blank matching the target and a nonempty array of its accepted answers. Add valid contextual kana and spelling alternatives in the blank’s `acceptedAnswers`. For example, the blank 食べました can accept たべました. A literal dictionary-form blank can use the word’s authored primary reading. Optional distractors must differ from the accepted answers and one another, including after kana normalization. Use `japaneseOnly` only when the Japanese prompt gives enough information to answer fairly. The importer validates these cross-field constraints and flags repeated entries for review.

Version 1 works for basic entries. Version 2 preserves separate entries with the same spelling and reading, word `notes`, `notesHidden` and sentence `explanationHidden`. Version 3 adds optional `source`, `wordAnswers` (English alternatives for the whole word) and `meanings[].acceptedJapanese` (Japanese alternatives for just that sense). Keep entry-wide `acceptedJapanese` separate. Export uses the earliest version that preserves the content. Update the receiving app before sharing newer formats.

Individual packs contain authored vocabulary and examples. They exclude account information, folder assignment, difficulty marks, practice evidence, exam results, and audio. For complete recovery, use Settings → Data & backups. Packs → Export vocabulary exclusion list generates a smaller file with forms, readings, and meanings from the whole library, including archived entries.

## Multiple packs

In Packs, choose **Export** for the whole collection, a folder or a selection. The ZIP holds one native file per pack, in a directory per folder, and `kotoba-packs.json` with the exact folder names. Hidden notes and inactive vocabulary are optional. Review visible notes, sources and folder names before sharing. A ZIP can be up to 32 MiB, 256 packs, 50,000 entries and 64 MiB of text, with each pack limited to 10 MiB and 10,000 entries.

A ZIP without `kotoba-packs.json` also imports: each file's directory becomes its folder. Only pack files may be inside.

### Correcting exported packs

Entries in a ZIP carry `ref` fields. They let the same library recognize its own words, meanings and sentences, and hold no database ID, progress or date of a word. To correct vocabulary, edit the files, zip them again with any tool and import the ZIP.

- **Keep every `ref` as it is** on entries, meanings and examples you change. Change any other field: the word is updated in place and keeps its progress, packs, difficulty and history.
- **To add** a meaning or an example, write it without a `ref`. **To remove** one, delete it.
- Content you do not touch is left alone, also when it was edited or removed in Kotoba after the export.
- Kotoba asks before it changes a spelling or reading, replaces a meaning by one without a shared answer, removes a meaning, or overrides something edited in Kotoba since the export.
- A word in several packs is in each of their files. Correct it in one of them, or identically in all.
- A sentence listed under a second word follows its target word. Correct it there.
- Deleting an entry or a file from the ZIP removes nothing from the library.
- Importing the same ZIP again changes nothing. **Undo import** restores everything the last import changed, including removed sentences.

In another library the `ref` fields match nothing, and the packs import as shared vocabulary.

In Packs, select **Import pack** to choose or drop a file, or paste its JSON. The preview flags potential duplicates and archives. Link an existing word to share its identity and history across packs, or explicitly add a distinct meaning to it. Excel and CSV can be used as pack sources. Choose **Import workbook with library metadata** for the original spreadsheet workflow, including stable IDs and workbook pack assignments.

- [JSON schema](kotoba-pack.schema.json)
- [Complete example](multiple-meanings.kotoba.json)
- [ChatGPT project instructions](KOTOBA-PACK-PROJECT.md)

The optional entry field `tags` is an array of non-empty strings. Use concise organization labels. Omit JLPT and parts of speech when generating packs. Existing files with those obsolete fields still import.

## Write examples that teach the meaning

Kotoba shows a word's sentence after most answers. It prefers one written for the tested meaning, and otherwise shows another sentence of the word with a note naming the meaning it shows. Give every meaning its own sentence so the note is never needed.

- **Place the word in a situation.** 「問題を起こす。」 only repeats the dictionary phrase. 「彼の行動が大きな問題を起こした。」 shows who caused what. 「明日の朝、７時に起こしてください。」 shows a different meaning of the same verb.
- **Separate paired verbs.** 起こす takes を (to wake someone, to cause); 起きる takes が (to wake up, to happen). Keep each sentence under its own entry.
- **Use the partners the word really has** (問題を起こす, 事故を起こす, 風邪をひく), in the politeness the situation calls for.
- **Vary the form.** With two or three sentences for a meaning, Kotoba takes turns. Use different endings: 起こした, 起こして, 起こさない.
- **Keep the sentence at the word's level**, about 8 to 25 characters, with one clear point and one possible reading of the English translation.
- **Write your own sentences.** Do not copy dialogue or reveal the plot of a game, book or series the pack accompanies.
- **Blank the whole inflected form**, and accept each correct spelling, kana included. Choose a sentence whose other words rule out near-synonyms, and give distractors in the same form as the answer.

Check a finished file on a computer with this repository. The command reads the file and changes nothing:

```bash
npm run check-pack -- my-pack.kotoba.json
```

It lists meanings without an example, fragments, targets that look like another verb, reused sentences and incomplete blanks. **Fix** lines deserve a correction; **Idea** lines are optional. The import preview also shows which words lack an example for every meaning. These are hints: only a reader can judge whether a sentence is natural.

## Add sentences to words you already study

1. Download a full backup first. Export the native pack separately as a reference for spellings, readings and current sense labels. Share only the material you want an external author to see.
2. Keep the written form, reading and primary English label of each intended sense. Put sentences under that item's `meanings[].examples`. Keep interchangeable glosses together as `acceptedAnswers`. A separately tested meaning needs its own item. A top-level example is general and may be omitted from feedback on a particular sense. The example below is one vocabulary entry within the existing v1 format.

```json
{
  "japanese": "場",
  "reading": "ば",
  "meanings": [
    {
      "meaning": "occasion",
      "examples": [
        {
          "japanese": "その場にふさわしい服装を選ぶ。",
          "translation": "Choose clothing appropriate for the occasion.",
          "targetSurface": "場"
        }
      ]
    }
  ]
}
```

3. In the import review choose the existing pack or the library. Link each row to the intended word. Check the reading, proposed additions and any omitted material. A partial set of senses can require review. Matching uses the authored English labels and alternatives. If several senses match, choose one explicitly. If none matches, correct the source or deliberately add a genuinely new meaning. Skip uncertain rows. Creating a separate entry gives it a new identity.
4. Check the preview and import. The link reuses the local word and sense IDs, creating a stable sense ID when needed for a legacy gloss. Existing examples and nonempty notes remain. Identical examples under that sense are deduplicated. A changed translation or blank can create an additional example. Linking can also add tags and accepted answers. No past attempts or exam sessions are rewritten. Changed testable content may make an earlier exam result historical.
   Importing the same file again adds nothing. Preparation, difficulty, familiarity credits, exam results and history stay with the word. The Import window can undo the last import while nothing it added has changed or been practiced.
5. Inspect the result in Vocabulary. Use the full backup for recovery. A native pack transfers authored vocabulary and sense-specific Japanese answers. Study records remain on the device.
