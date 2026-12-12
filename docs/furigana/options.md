# Contextual sentence furigana: analyzer selection (v0.14.9, D22)

The owner asked for accurate default furigana on Japanese sentences, including the unfamiliar kanji around the tested word that the library does not hold. The first v0.14.9 candidate read only kanji the library's authored words account for (option C); the owner then authorized a bundled analyzer chosen primarily on accuracy, then on mobile runtime performance, with 50–125 MB of local storage acceptable, dictionary assets served statically from GitHub Pages and no Supabase, Azure, paid API or external runtime analysis (issue #1). This page records the comparison and the decision.

## Reference set

[reference.txt](reference.txt) holds 137 sentences with 444 kanji runs, each reading checked by hand: everyday sentences, game dialogue and interface text (勇者, 魔王, 攻撃力, 宝箱, 装備), homographs that depend on context (上手, 今日, 一日, 何, 方, 開く, 色紙, 市場, 大家, 間), counted numbers (三匹, 六本, 一人, 二十日, 九月七日, 三千円), kanji that are unlikely to be in a learner's library (眉間, 蝋燭, 薔薇, 檸檬, 襖) and the Kotoba sentence contexts. Where two readings are equally right in the context (日本, 明日, 紅葉, その間) both are accepted. A run is **correct** when the shown reading matches, **wrong** when another reading is shown and **missing** when any of its kanji has no reading. Missing is better than wrong: a missing reading leaves the sentence as written.

## Comparison

`node scripts/furigana-compare.mjs` installs each candidate in `artifacts/`, downloads its pinned dictionary (SHA-256 checked) and scores it with its own readings ("raw") and through Kotoba's reading rules (`src/furigana/context.ts`: counted numbers, 何, a lone 間). Results: [comparison.json](comparison.json). Node 22 on the development server; RSS is the whole Node process after loading (including the dictionary bytes it read), not a browser figure.

| Analyzer and dictionary | Raw | With rules | Sentences fully right | Download (compressed) | Loaded | Load | Per sentence |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Lindera 7.1.0 (WASM) + IPADIC 2.7.0** (chosen) | 92.1% | **97.1%** | 124/137 | **11.5 MB + 2.2 MB WASM** | 285 MB RSS | **55 ms** | 0.06 ms |
| kuromoji.js 0.1.2 + IPADIC 2.7.0 | 92.1% | 97.1% | 124/137 | 17.8 MB | 395 MB RSS | 569 ms | 0.08 ms |
| Sudachi (sudachi.rs WASM 1.0.4) + SudachiDict core 20260116 | 93.5% | 95.9% | 120/137 | 77 MB (217 MB raw) | 1,311 MB RSS | 556 ms | 0.07 ms |
| Sudachi + SudachiDict small 20260116 | 92.6% | 95.0% | 117/137 | 42 MB (115 MB raw) | 615 MB RSS | 243 ms | 0.12 ms |
| Lindera 7.1.0 + UniDic 2.1.2 | 92.3% | 94.6% | 115/137 | 46 MB (199 MB raw) | 883 MB RSS | 293 ms | 0.14 ms |

By category with the rules (correct of runs): IPADIC everyday 132/133, game 116/117, homographs 69/76, counters 28/28, unlikely kanji 47/50, context 39/40. Sudachi core: 129/133, 117/117, 68/76, 26/28, 48/50, 38/40.

Why the larger dictionaries do not win here:

- **Sudachi** reads more words correctly before the rules (93.5% for core) but has systematic errors the rules cannot touch: 私 is read わたくし everywhere (the lexeme reading), 瞬く間 as しばたたくあいだ, 十日 as とうか. SudachiDict's newest release (20261015) uses a dictionary header the only maintained WebAssembly build cannot read, so the build would also lag the dictionary. Core needs 77 MB compressed, a single 217 MB file in memory and its copy inside WebAssembly (about 1.3 GB process memory in Node), which risks the tab being killed on a phone. Small is no more accurate than IPADIC.
- **UniDic 2.1.2** (the only UniDic Lindera publishes) has no surface kana field: its pronunciation writes long vowels as ー (トーキョー) and its lexeme reading belongs to the dictionary form, so readings of conjugated words and long vowels must be reconstructed, which costs accuracy (誕生日 → たんじょうひ, 私 → わたくし). Its 71 MB connection matrix makes it the slowest to load. Newer UniDic releases (cwj 3.x) with a kana field exceed 500 MB.
- **kuromoji.js** uses the same IPADIC data, so its readings are identical, but it is unmaintained since 2018, loads ten times slower in pure JavaScript and needs 55% more download.

The remaining IPADIC errors are true homographs whose reading depends on meaning (上手 うわて, 今日 こんにち, 方 かた, 開く あく, 色紙 しきし, 市場 いちば, 大家 たいか, 一日 ついたち without a month), a suffix misread after a compound (一日中雨 → う, 右上 → じょう) and rare verbs (挑む, 千切る, 瞬く). Where the sentence references the word as library vocabulary, its authored reading replaces the analyzer's (大家 → たいか), which fixes the homographs that matter most: the word being learned.

## Decision and implementation

**Lindera 7.1.0 with IPADIC, under the sentence's own authored readings.** It has the highest measured accuracy, the smallest download and memory and the fastest load. Lindera is MIT-licensed and actively maintained; 7.1.0 is the newest release at least two weeks old (published 2026-11-28). IPADIC (mecab-ipadic 2.7.0, NAIST/ICOT licence) allows redistribution with its notice, which is served with the files.

- **Assets.** `scripts/furigana-dictionary.mjs` downloads the pinned release archive (`lindera-ipadic-7.1.0.zip`, SHA-256 `14cabff5…a721`), compresses its nine files with deterministic gzip and writes them with a manifest of hashes to `public/furigana/ipadic-7.1.0/`; `--check` verifies the committed files without network, and the unit suite checks them against the manifest. The largest file is 4.1 MB (GitHub's limits are 50 MB recommended and 100 MB per file; a Pages site may be 1 GB). The build copies them to the site unchanged; the WebAssembly module (2.2 MB) is a hashed build asset. Neither is precached by the service worker, so installing or updating Kotoba downloads nothing extra.
- **Loading.** The analyzer runs in a module Web Worker (`src/furigana/analyzer.worker.ts`), started the first time a sentence with kanji is shown, never at app start. It reads each file from Cache Storage (`kotoba-furigana`) and downloads only missing ones, under a Web Lock so that two tabs download once; after a successful load it removes entries for other dictionary or analyzer versions. The cache key is the versioned URL, so a release with the same dictionary keeps the device copy, a new dictionary replaces it, and the device works offline after the first download. The worker is stopped after a quiet minute to release its memory and restarts from the device copy for the next sentence. Results are cached per sentence for the page's lifetime.
- **Rendering.** `SentenceText` shows the library's readings immediately (option C) and reserves the reading row of the other kanji with an empty placeholder, so the analyzer's readings arriving later never move the sentence vertically. When the analyzer cannot load (offline first use, no `DecompressionStream` or module workers, a failed download), the library's readings remain and the analyzer is tried again after 30 seconds. The sentence text is never changed.
- **Readings.** `contextRuby` (`src/furigana/context.ts`) takes the analyzer's words and readings and applies, in order: counted-number rules (`numerals.ts`: 三匹 さんびき, 一人 ひとり, 二十日 はつか, 一日 ついたち after a month, 〜中 じゅう after a count; a word the analyzer reads differently, such as 十分 じゅうぶん, stays); 何 before a counter or だ/で/と/の/な (なん); a lone 間 after の or an adjective (あいだ); the sentence's own vocabulary read as authored where the analyzer finds that word or both of its ends (never a stem or homograph covering part of another word); and the library's readings only for kanji the analyzer cannot read. A concealed range (the tested word) and the completion blank are never read; the prompt sent to the worker is the displayed text, so the answer never reaches it.

## Measured in Chromium

`node scripts/measure-furigana.mjs <label> [--cpu <share>]` serves the production build, starts the built worker on the app's origin and records load, latency, main-thread long tasks, frame gaps and memory. `--cpu` confines the whole browser to a share of one core with a Linux cgroup quota (Chromium's own CPU throttling does not reach workers). Chromium 1243 headless on the development server; [benchmark](benchmark/).

| CPU | First load (download from a local server) | Later load (device copy) | First sentence after a later load | Next sentence | Main-thread long tasks during load | Analyzer memory |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| 1 core | 419 ms | 306 ms | 323 ms | 3.5 ms | none | 93 MB WebAssembly |
| ¼ core | 3.7 s | 1.6 s | 1.8 s | 4.7 ms | one of 90 ms | 93 MB |
| ⅙ core | 6.3 s | 2.6 s | 2.8 s | 0.2 s | none | 93 MB |

Renderer processes grew by about 30 MB after the worker had loaded and stopped; their peak was 371–403 MB for the whole browser page including the app. The first download of 13.7 MB adds network time (about 11 s at 10 Mbit/s). A quarter or a sixth of a server core approximates a mid-range or low-end phone only roughly; no physical phone was measured.

## Earlier options (kept for the record)

The first investigation (option C implemented, A recommended) considered: **A** kuromoji + IPADIC lazily loaded (superseded by Lindera, same data); **B** a UniDic-based analyzer (measured above); **C** authored library readings only (kept as the immediate and fallback rendering); **D** server-side analysis (excluded by the owner: no external runtime analysis); **E** an authored furigana field (a portable-format change, not authorized).
