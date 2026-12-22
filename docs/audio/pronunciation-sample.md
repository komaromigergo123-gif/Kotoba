# Pronunciation sample (v0.17.0, issue #22 decision 63)

The voices and the text sent to them are unchanged. This list is the check to make **by ear** before proposing any change. It has **not** been listened to: the development environment has no audio output and calls no speech service, so every result below is still open.

## What Kotoba sends today

- A word: its authored kana reading, or its written form when it has none (`vocabularySpeech`). Kana fixes the reading of a homograph but carries no pitch accent and hides the word's shape from the voice.
- A sentence: its written text, unchanged. The voice chooses every reading, so a homograph may differ from the authored reading.
- Voices: `ja-JP-NanamiNeural` and `ja-JP-KeitaNeural`, without phonemes or prosody markup; playback speed is applied on the device.

## Sample

Synthetic words, one risk each. For words, note whether the accent and vowel length are natural; for sentences, note the reading that was spoken.

| # | Kind | Text sent | Expected | Risk | Nanami | Keita |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Word | はし | 箸 (はし, high–low) | Kana loses the accent that separates 箸, 橋 and 端 | open | open |
| 2 | Word | はし | 橋 (はし, low–high) | Same audio as 1 | open | open |
| 3 | Word | あめ | 雨 and 飴 | Accent pair | open | open |
| 4 | Word | かみ | 紙, 髪 and 神 | Accent | open | open |
| 5 | Word | きのう | 昨日 and 機能 | Accent | open | open |
| 6 | Word | はな | 花 and 鼻 | Differs only before a particle | open | open |
| 7 | Word | こうえん | 公園 (long o) | Vowel length in kana | open | open |
| 8 | Word | おもう | 思う (o-mo-u, two vowels) | う read as a long vowel | open | open |
| 9 | Word | けいさつ | 警察 (long e) | えい | open | open |
| 10 | Word | は | 歯 (ha) | A single は read as the particle wa | open | open |
| 11 | Word | へ | the letter he | A single へ read as the particle e | open | open |
| 12 | Word | ひとけ | 人気 (ひとけ) | Uncommon reading | open | open |
| 13 | Word | にんき | 人気 (にんき) | Pair of 12 | open | open |
| 14 | Word | コンピューター | コンピューター | Katakana long vowels | open | open |
| 15 | Sentence | 人気のない道を歩いた。 | ひとけ | Homograph in context | open | open |
| 16 | Sentence | この歌は人気がある。 | にんき | Pair of 15 | open | open |
| 17 | Sentence | 今日は市場で魚を買った。 | いちば | 市場 いちば / しじょう | open | open |
| 18 | Sentence | 株の市場が開いた。 | しじょう | Pair of 17 | open | open |
| 19 | Sentence | 彼は上手に着物を着る。 | じょうず | 上手 じょうず / うわて | open | open |
| 20 | Sentence | 一日中、雨が降っていた。 | いちにちじゅう | Counter reading | open | open |
| 21 | Sentence | 四月一日に会いましょう。 | しがつついたち | Date reading | open | open |
| 22 | Sentence | 辛いカレーを食べた。 | からい | 辛い からい / つらい | open | open |
| 23 | Sentence | 後で行きます。 | あとで | 後 あと / のち / ご | open | open |
| 24 | Sentence | 橋の端を箸を持って渡る。 | はし・はし・はし | Accents in one sentence | open | open |

## Procedure

1. In a synthetic library add the words with the readings above and the sentences as examples. Sign in to an account that may generate audio. The whole sample is about 145 characters per voice.
2. Settings → Audio: neural voice, speed 1.0×. Play each item twice with Nanami, then with Keita. Settings → Audio → Advanced shows the last source; it must read Azure or Neural cache, not Local fallback.
3. Record **right**, **wrong reading** (write what was heard), or **unnatural accent** in the table.
4. Decide from the result:
   - Only accents of isolated words are wrong (1–6): compare sending the written form with the kana reading for the same items before changing anything. It would change every word's recording key, so existing recordings would be generated again within the monthly limit.
   - Sentence readings are wrong (15–23): compare a phoneme or substitution hint taken from the sentence's authored reading.
   - No more than one item is wrong: keep current speech.
