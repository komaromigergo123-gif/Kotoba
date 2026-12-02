# Kotoba Pack v1

A `.kotoba.json` file is a UTF-8 JSON object with `format: "kotoba-pack"`, `version: 1`, a name, an optional description, and a vocabulary array in pack order. Each entry has a Japanese form, a primary reading, and at least one English meaning. Optional alternate readings and accepted Japanese forms apply to the entry. Each meaning can have alternate accepted English answers and its own examples. General examples can also be attached directly to an entry.

A contextual example can name the exact Japanese target expression with `targetSurface`. Meaning-specific examples without an explicit target can still be used for contextual recall. Completion requires explicit `segments` that reconstruct the Japanese sentence, with one blank matching the target and a nonempty array of its accepted answers. Optional distractors must differ from the accepted answers and one another, including after kana normalization. Use `japaneseOnly` only when the Japanese prompt gives enough information to answer fairly. The importer validates these cross-field constraints and flags repeated entries for review.

Packs contain authored vocabulary and examples. They exclude account information, folder assignment, difficulty marks, practice evidence, exam results, and audio. For complete recovery, use Settings → Data & backups. Packs → Export vocabulary exclusion list generates a smaller file with forms, readings, and meanings from the whole library, including archived entries.

In Packs, select **Import pack** to choose or drop a file, or paste its JSON. The preview flags potential duplicates and archives. Link an existing word to share its identity and history across packs, or explicitly add a distinct meaning to it. Excel and CSV can be used as pack sources. Choose **Import workbook with library metadata** for the original spreadsheet workflow, including stable IDs and workbook pack assignments.

- [JSON schema](kotoba-pack.schema.json)
- [Complete example](multiple-meanings.kotoba.json)
- [ChatGPT project instructions](KOTOBA-PACK-PROJECT.md)

## Publish catalogue entries

Place the validated pack file in `public/packs/`. Use a lowercase hyphenated filename ending in `.kotoba.json`. Add an object to `public/packs/index.json` with that filename, the pack name, optional description, and the number of vocabulary entries. Check the listing and import it in a clean browser profile before publishing. The normal GitHub Pages build serves both files from its repository base path.
