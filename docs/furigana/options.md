# Contextual sentence furigana: options for owner review (v0.14.9, D22)

The owner asked for default ruby furigana on the kanji of Japanese sentences (sentence completion, contextual prompts, introduction and feedback examples, vocabulary details and review screens) with readings generated automatically from context, offline, without inventing readings. The brief requires owner review before committing to a significantly larger dictionary, an external service, a new data representation or an architectural dependency. This page records the investigation.

## What the data offers today

- `Example` has `japanese`, `translation`, `segments` (one blank for contextual completion), `vocabularyIds` and an optional `targetVocabularyId`/`targetSurface`. It has **no reading representation**.
- Each referenced `Word` has an authored `reading` (and optional alternative `readings`) for its dictionary form. Nothing describes the readings of the other kanji in a sentence (particles aside, typically 2–6 other words).
- The project has no morphological analyzer. `wanakana` converts kana and romaji only; it cannot read kanji.

So readings for the **unrelated** kanji, the owner's main difficulty, cannot come from existing data. They need either a dictionary-based analyzer or new authored data.

## Measurements (this environment, Node 22, kuromoji 0.1.2 with IPADIC)

| Item | Value |
| --- | --- |
| Library code | 304 KB (67 KB gzipped) |
| Dictionary download | 12 files, **17.8 MB** (already gzip-compressed; no further transfer saving) |
| Dictionary in memory | **100 MB** of typed arrays after decompression; about 76 MB heap and 360 MB process RSS measured after loading |
| Load time | 0.6 s on this server CPU (expect roughly 2–5 s on a mid-range phone, plus the first download) |
| Analysis | under 1 ms per sentence once loaded |

Sample output (kanji tokens only, readings converted to hiragana), errors in bold: 昨日[きのう] 友達[ともだち] 一緒[いっしょ] 日本[にっぽん] 料理[りょうり] 食べ[たべ]; 一日中[いちにちじゅう] **雨[う]** 降っ[ふっ] 家[いえ] 本[ほん] 読ん[よん]; 今日[きょう] 大人[おとな] 三[さん] 人[にん] 来[き]; 上手[じょうず] 日本語[にほんご] 話せる[はなせる]; 明日[あした] 東京[とうきょう] 行か[いか]; 一[いち] 日[にち] 二[に] 回[かい] **薬[やく]** 飲ん[のん]; 生ビール[なまびーる] 注文[ちゅうもん]; 人気[にんき] 店[みせ] 行き[いき]. Compounds, conjugations, okurigana and most irregular readings (今日, 大人, 明日) were right. Single-kanji nouns are IPADIC's known weakness (雨 → う, 薬 → やく). 日本 → にっぽん is valid but unusual. A token's reading covers its okurigana too (食べ → たべ), so ruby needs the same alignment as C.

## Options

| | Approach | Coverage and accuracy | Size, startup, memory | Offline and cost | Data and compatibility |
| --- | --- | --- | --- | --- | --- |
| **A** | **kuromoji + IPADIC, loaded lazily** in a Web Worker the first time a sentence is shown. The dictionary is cached by the service worker as a separate runtime cache (not precached at install). Authored word readings override the analyzer for the sentence's referenced vocabulary (fixes 雨/薬 when they are the words being learned). Results are cached in memory and in a device-local cache keyed by sentence text and dictionary version. | Good in context. Wrong readings are possible, mostly on isolated single-kanji nouns; they can be reduced but not eliminated with authored overrides. | +17.8 MB once per device (cached offline afterwards); ~100 MB memory while loaded, which can be released after idle; app startup unaffected (only sentence screens wait, showing plain text first). | Works offline after the first sentence screen online; no recurring cost. Apache-2.0 (dictionary under the IPADIC licence). | Presentation only; no format, migration or fingerprint change. New dependency. |
| **B** | **UniDic-based analyzer** (for example Sudachi or MeCab compiled to WebAssembly) | Better than IPADIC on modern usage | 50–125 MB packages; impractical for a phone PWA | Offline after download | As A, much larger |
| **C** | **Authored and library readings only**: annotate kanji runs that match a library word (the referenced vocabulary first, then other library words), aligning okurigana and conjugated stems with the authored reading; leave every other kanji plain. | Exact where it annotates, but annotates only words in the owner's library. Ambiguous surfaces (一日, 生, 今日 when several library readings exist) stay plain. Unrelated kanji outside the library, the owner's main difficulty, stay unannotated. | Negligible | Fully offline, no cost | Presentation only; no dependency |
| **D** | **Server-side analysis** (Supabase Edge Function running an analyzer, results cached on the device) | As A or B | Nothing on the device beyond the cache | Needs a network call per new sentence; local-only builds get nothing; new server code to deploy and maintain | New external dependency |
| **E** | **Authored furigana field** on examples (an optional ruby markup or per-segment readings), generated once with an analyzer at authoring or import time and editable | Exact once reviewed | Negligible at runtime | Offline | **New portable data representation: format, migration, writer barrier and synchronization change.** Hundreds of existing sentences need a one-off generation pass and review. |

## What v0.14.9 implements, and the decision left

The brief allows a large dictionary or a new dependency only after owner review, so the v0.14.9 candidate implements **C** (`src/furigana/annotate.ts`), which needs neither: the ruby rendering, the answer protection, the cache and the layout are complete, and readings come from the library's authored words. It is exact where it annotates, but a kanji the library does not hold stays unannotated, which is often the case for the owner's main difficulty.

**Recommendation: A on top of C.** The analyzer would fill the kanji C cannot read, with the authored library readings still taking precedence (which also corrects IPADIC on the learned words, such as 雨 and 薬). It is the only option that reads unrelated kanji offline without a format change. Its costs are the 17.8 MB one-time download and the memory, so it would load in a Web Worker only when a sentence screen first needs it, never at app start, with the sentence shown plain (or with C's readings) until it is ready. It would be released only with its own verification of size, memory on a phone, the PWA cache and accuracy on the owner's sentences. **Owner decision D22:** keep C only, or authorize A (or another option).

## What is the same in every option

- Ruby is presentation only: authored text, segments, accepted answers, fingerprints, grading, progression and attempts are untouched.
- The blank of sentence completion is never annotated, and the target word's reading is never shown before the answer where it is protected (Kanji reading, Word building, guided checks, assessments and official exams) or where the existing reading control governs it (contextual meaning, introductions with readings hidden).
- Annotation failure renders the original sentence.
