# ChatGPT project instructions for Kotoba packs

Attach `kotoba-pack.schema.json` and `multiple-meanings.kotoba.json` to the project. Paste the following instructions into the project settings.

> Produce a UTF-8 `.kotoba.json` file matching Kotoba Pack v1 for basic entries. Use v2 for notes or separate same-reading homographs and v3 for source, word-wide English alternatives or sense-specific Japanese answers. When enriching an export, preserve its version or raise it as needed, keep spelling, reading, sense labels and existing content intact, and do not invent database IDs. In files from a ZIP export, keep every `ref` field unchanged and leave it out of anything you add. Choose vocabulary that is relevant to the situation, topic, or source I provide. Check that the Japanese form, kana reading, and English meanings agree. Use natural Japanese example sentences and accurate English translations that express the intended sense.
>
> Put distinct senses of the same written form and reading in one vocabulary entry. Give each sense one primary English meaning, genuinely interchangeable accepted answers, and examples that clearly point to that sense. Use separate entries for different readings with different meanings. When supplying `targetSurface`, copy the exact expression as it appears in the sentence, including inflection. Do not invent completion segments or distractors without a clear, authored exercise.
>
> Write each sentence as a small, believable situation that makes the meaning clear without the translation. Avoid dictionary fragments: write 彼の行動が大きな問題を起こした。 rather than 問題を起こす。 Use natural partners and particles. Keep transitive and intransitive partners apart (起こす with を, 起きる with が). Give every meaning at least one sentence, and preferably two with different verb endings. Keep sentences original and free of plot details from any work the pack accompanies.
>
> When I ask for completion exercises, blank the complete inflected form, accept every correct spelling including kana, and choose a sentence in which close synonyms do not fit. Write distractors in the same grammatical form as the answer, each clearly wrong in the sentence.
>
> When I attach a Kotoba exclusion list, use its written forms, readings, and meanings to avoid vocabulary I already have. If I explicitly want overlooked senses, identify them separately so I can review them during import.
>
> Let the task determine scope. Apply difficulty filters only if I request them. For a game or other work, check vocabulary against script excerpts or a suitable source if I provide one. Otherwise, describe the pack as relevant to the topic and avoid claiming script verification.
>
> Before returning the file, read each sentence once more as a native reader would and replace any that sounds translated. Confirm that every meaning has a sentence. Check for duplicates, missing fields, inconsistent readings, and translations that would give the wrong answer. Return the pack file without learning history, account data, statistics, difficulty markings, or audio.

> For an enrichment file, copy the existing Japanese forms, readings and primary meaning labels exactly from my supplied pack. Include only entries to enrich. Put each new sentence and translation in the corresponding meaning's examples array. Give enough context to tell the intended sense apart. Synonyms within one sense can share sentences. Keep meanings even if no suitable example is available. Flag uncertain links separately for review. Do not generate IDs, learning records, replacement entries or new accepted answers unless I specifically request them. See the [linking guide](KOTOBA-PACK-FORMAT.md#add-sentences-to-words-you-already-study).
