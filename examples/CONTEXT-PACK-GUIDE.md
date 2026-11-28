# Contextual vocabulary pack authoring guide

Generate an XLSX workbook with Vocabulary, Sentences and Instructions worksheets. Use plain text cells; never formulas. Keep IDs stable across updates. Every list cell is a JSON string array, not comma-separated prose. All content must be accurate, authored Japanese with sufficient cues for the intended completion. Never infer blank positions by replacing strings in arbitrary sentences.

## Vocabulary

Columns: id, japanese, reading, meanings, accepted_japanese, part_of_speech, jlpt, tags, packs, notes, source, readings.

Example: id = example-eat; japanese = 食べる; reading = たべる; meanings = ["to eat","eat"]; accepted_japanese = []; readings = []; part_of_speech = verb; jlpt = N5; tags = ["everyday"]; packs = ["Example collection"]. Other fields may be empty.

Different readings/senses must have distinct IDs. Do not merge entries solely by written form. List legitimate English alternatives explicitly; no fuzzy matching is used.

## Sentences

Columns: id, japanese, translation, vocabulary_ids, segments, tiles, target_vocabulary_id, target_surface, context_meanings, distractors, explanation, japanese_only.

Complete example:

- id: example-sentence-eat
- japanese: 毎朝、パンを食べます。
- translation: I eat bread every morning.
- vocabulary_ids: ["example-eat"]
- target_vocabulary_id: example-eat
- target_surface: 食べます
- context_meanings: ["eat","to eat"]
- segments: [{"text":"毎朝、パンを","blank":false,"acceptedAnswers":[]},{"text":"食べます","blank":true,"acceptedAnswers":["食べます","たべます"]},{"text":"。","blank":false,"acceptedAnswers":[]}]
- distractors: ["飲みます","読みます"]
- explanation: 食べます is the polite form of 食べる.
- tiles: [] (legacy field; no tile exercise)

Concatenating segment text must exactly equal japanese. A completion sentence has exactly one explicit blank, matching target_surface. Target vocabulary must be one of vocabulary_ids. Accepted blank answers must explicitly list every valid conjugation and kana alternative; the application does not conjugate words. Include only unambiguously wrong, distinct authored distractors. Avoid sentences with multiple equally reasonable answers unless all are explicitly accepted. Meanings should express the target's sense in this sentence, not unrelated dictionary senses.

Meaning-in-context exercises display the full Japanese sentence and identified target, accepting context_meanings. Completion displays the authored blank and accepts that segment's acceptedAnswers. Completion normally displays the translation as authored semantic context, without marking assistance. Contextual meaning recall withholds translations before submission. Optional japanese_only = true explicitly approves a sufficiently disambiguated prompt for the Japanese-only completion variant; blank/false leaves it in translation-based completion only. The supplied eat/drink blanks intentionally rely on their translations. Explanations appear after answering.

Legacy sentences without contextual target fields remain readable/exportable but are not automatically turned into exercises. Use the app editor to complete their authoring. Sentences-only imports may leave the Vocabulary worksheet empty if all references already exist locally.

Bulk overwrite, skip and separate-creation decisions all remap both sentence reference fields to the resolved destination ID. A single existing candidate is linked automatically. Multiple plausible candidates require an individual target selection for overwrite or skip; the app never silently selects the first. Individual actions can override a bulk decision, and duplicate/unresolved filters help review large files. Skipping a new referenced vocabulary row without an existing resolved target fails transactionally.

Overwrite keeps the retained ID, creation date, history and existing pack memberships, adds incoming packs and restores archived entries by default. An explicit preview checkbox can keep overwritten entries archived. Skip changes none of the existing word's content, memberships or archive state, but incoming sentences can reference that word. Contextual exercises targeting a skipped archived word remain unavailable until it is restored. Candidate menus show archive status and preview explains this effect. Keep retained IDs in future exports.

Standard ExcelJS and openpyxl workbook layouts are accepted, including inline strings and absolute worksheet relationship paths. Namespace-prefixed SpreadsheetML is normalized locally before ExcelJS reads it; no manual XML repairs or spreadsheet resave is needed. Formulas remain rejected, including in namespaced worksheets.

The generated examples/vocabulary.xlsx demonstrates both 水 and conjugated 食べる targets. The downloadable template includes all current headers and instructions.
