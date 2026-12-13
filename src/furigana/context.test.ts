import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { initSync, loadDictionaryFromBytes, Tokenizer } from 'lindera-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { annotate, type RubyPart } from './annotate';
import { contextRuby, type AnalyzedToken } from './context';
import { lexicalGroups, wordReadings } from './identity';
import { dictionary } from './dictionary';
import { countReading, numberValue } from './numerals';
import { parseReference, score } from './reference';

const show = (parts: RubyPart[]) =>
  parts.map((p) => (p.reading ? `${p.text}[${p.reading}]` : p.text)).join('');
const tokens = (...pairs: [string, string?][]): AnalyzedToken[] =>
  pairs.map(([surface, reading]) => ({ surface, reading }));

// The bundled analyzer, loaded as the worker loads it: the same WebAssembly and the committed
// dictionary files.
let tokenizer: Tokenizer;
const folder = `public/furigana/${dictionary.id}`;
beforeAll(() => {
  initSync({ module: readFileSync('node_modules/lindera-wasm/lindera_wasm_bg.wasm') });
  const [metadata, trie, valsIdx, vals, wordsIdx, words, matrix, charDef, unknown] =
    dictionary.files.map((name) => gunzipSync(readFileSync(`${folder}/${name}.gz`)));
  tokenizer = new Tokenizer(
    loadDictionaryFromBytes(
      metadata,
      trie,
      valsIdx,
      vals,
      wordsIdx,
      words,
      matrix,
      charDef,
      unknown,
    ),
  );
});
const analyze = (text: string): AnalyzedToken[] =>
  (tokenizer.tokenize(text) as { surface: string; isUnknown: boolean; details: string[] }[]).map(
    (t) => ({
      surface: t.surface,
      reading: !t.isUnknown && t.details[7] !== '*' ? t.details[7] : undefined,
      base: !t.isUnknown && t.details[6] !== '*' ? t.details[6] : undefined,
    }),
  );
const read = (text: string, options?: Parameters<typeof contextRuby>[2]) =>
  show(contextRuby(text, analyze(text), options));

describe('the bundled dictionary', () => {
  it('matches the manifest generated from the pinned release archive', () => {
    const manifest = JSON.parse(readFileSync(`${folder}/manifest.json`, 'utf8'));
    expect(manifest.id).toBe(dictionary.id);
    const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
    for (const name of dictionary.files) {
      const gz = readFileSync(`${folder}/${name}.gz`);
      expect(sha(gz)).toBe(manifest.files[name].gzipSha256);
      expect(sha(gunzipSync(gz))).toBe(manifest.files[name].sha256);
    }
  });
});

describe('contextual readings', () => {
  it('reads kanji the library does not hold, in context', () => {
    expect(read('昨日は朝から雨が降っていたので、駅の近くの店に行った。')).toBe(
      '昨日[きのう]は朝[あさ]から雨[あめ]が降[ふ]っていたので、駅[えき]の近[ちか]くの店[みせ]に行[い]った。',
    );
    expect(read('勇者は魔王を倒すために旅に出た。')).toBe(
      '勇者[ゆうしゃ]は魔王[まおう]を倒[たお]すために旅[たび]に出[で]た。',
    );
  });
  it('reads counted numbers with their sound changes', () => {
    expect(read('猫が三匹いる。')).toBe('猫[ねこ]が三匹[さんびき]いる。');
    expect(read('鉛筆を六本と本を一冊買った。')).toBe(
      '鉛筆[えんぴつ]を六本[ろっぽん]と本[ほん]を一冊[いっさつ]買[か]った。',
    );
    expect(read('一人で来た。')).toBe('一人[ひとり]で来[き]た。');
    expect(read('四月一日から二十日まで')).toBe('四月[しがつ]一日[ついたち]から二十日[はつか]まで');
    expect(read('一日中雨が降った。')).toContain('一日中[いちにちじゅう]');
    expect(read('十日間休んだ。')).toBe('十日間[とおかかん]休[やす]んだ。');
    expect(read('今年二十歳になる。')).toBe('今年[ことし]二十歳[はたち]になる。');
    // A word with its own reading stays: 十分 is "enough", 一緒 is not a count.
    expect(read('時間は十分ある。')).toBe('時間[じかん]は十分[じゅうぶん]ある。');
    expect(read('一緒に行こう。')).toBe('一緒[いっしょ]に行[い]こう。');
    expect(read('何人来るか分からない。')).toContain('何人[なんにん]');
    expect(read('何の話ですか。')).toBe('何[なん]の話[はなし]ですか。');
  });
  it('computes counting readings from fixed rules', () => {
    expect(numberValue('三千五百')).toBe(3500);
    expect(numberValue('二三')).toBeUndefined();
    expect(countReading('三百', '本')).toBe('さんびゃっぽん');
    expect(countReading('千', '本')).toBe('せんぼん');
    expect(countReading('三', '階')).toBe('さんがい');
    expect(countReading('四', '時')).toBe('よじ');
    expect(countReading('九', '月')).toBe('くがつ');
    expect(countReading('一', '日')).toBe('いちにち');
    expect(countReading('一', '日', true)).toBe('ついたち');
    expect(countReading('十七', '日')).toBe('じゅうしちにち');
    expect(countReading('六', '冊')).toBe('ろくさつ');
    expect(countReading('一万', '人')).toBe('いちまんにん');
  });
  it('keeps the sentence text exactly', () => {
    for (const text of ['ドアが開いた。', '＿＿＿ました。', '𠮟られた子供は泣いた。', 'ＡＢＣ三匹'])
      expect(
        contextRuby(text, analyze(text))
          .map((p) => p.text)
          .join(''),
      ).toBe(text);
  });
  it('never reads a concealed range or the completion blank', () => {
    const text = '今日は友達と日本料理を食べました。';
    const hidden: [number, number][] = [[11, 13]];
    const parts = contextRuby(text, analyze(text), { hidden });
    expect(show(parts)).toBe(
      '今日[きょう]は友達[ともだち]と日本[にっぽん]料理[りょうり]を食べました。',
    );
    expect(parts.some((p) => p.reading?.includes('た'))).toBe(false);
    // The completion prompt is analyzed as shown: the blank has no reading and no answer.
    expect(read('今日は友達と日本料理を＿＿＿ました。')).toBe(
      '今日[きょう]は友達[ともだち]と日本[にっぽん]料理[りょうり]を＿＿＿ました。',
    );
    // The sentence's own 日本 (にほん) is read as authored.
    const own = [{ id: 'japan', japanese: '日本', reading: 'にほん' }];
    const prompt = '今日は友達と日本料理を＿＿＿ました。';
    expect(read(prompt, { own })).toContain('日本[にほん]料理[りょうり]');
    // A word that spans into the concealed range is not read either.
    expect(show(contextRuby('食べ物', analyze('食べ物'), { hidden: [[0, 2]] }))).toBe('食べ物');
  });
  it('reads the sentence’s own vocabulary as authored where the analyzer agrees on the word', () => {
    const own = [{ id: 'landlord', japanese: '大家', reading: 'たいか' }];
    const text = '彼は書道の大家だ。';
    const authored = annotate(text, own, new Set(['landlord']));
    // The analyzer alone reads おおや (landlord); the sentence references the master, たいか.
    expect(read(text)).toContain('大家[おおや]');
    expect(read(text, { authored })).toContain('大家[たいか]');
    expect(read(text, { own })).toContain('大家[たいか]');
    // A conjugated authored word applies over its kanji (食[た]べ).
    const eat = [{ id: 'eat', japanese: '食べる', reading: 'たべる' }];
    const meal = '朝ご飯を食べた。';
    expect(read(meal, { own: eat })).toContain('食[た]べた');
    expect(read(meal, { authored: annotate(meal, eat, new Set(['eat'])) })).toContain('食[た]べた');
  });
  it('never applies an authored stem or homograph against the analyzer’s words', () => {
    // 生きる must not read 生ビール or 人生.
    const own = [{ id: 'live', japanese: '生きる', reading: 'いきる' }];
    const text = '生ビールを注文した。人生は一度しかない。';
    const authored = annotate(text, own, new Set(['live']));
    expect(read(text, { own, authored })).toBe(read(text));
    expect(read(text)).toContain('生[なま]ビール');
    // An authored word that covers only part of the analyzer's word does not split it.
    const meal = '日本料理を食べた。';
    const split = contextRuby(
      meal,
      [{ surface: '日本料理', reading: 'ニホンリョウリ' }, ...analyze('を食べた。')],
      {
        authored: [
          { text: '日' },
          { text: '本料', reading: 'ほんりょう' },
          { text: '理を食べた。' },
        ],
      },
    );
    expect(show(split)).toContain('日本料理[にほんりょうり]');
  });
  it('fills kanji the analyzer cannot read from the library, and only those', () => {
    const library = [{ id: 'lemon', japanese: '檸檬', reading: 'れもん' }];
    const text = '檸檬を齧った。';
    expect(read(text)).toContain('檸檬を');
    const fromLibrary = annotate(text, library);
    expect(read(text, { library: fromLibrary })).toContain('檸檬[れもん]');
  });
  it('shows nothing for a token whose reading cannot be aligned', () => {
    expect(show(contextRuby('東京', tokens(['東京', 'Tokyo'])))).toBe('東京');
    expect(show(contextRuby('東京', tokens(['東京'])))).toBe('東京');
  });
});

describe('reading accuracy on the reference set (D22)', () => {
  const reference = parseReference(readFileSync('docs/furigana/reference.txt', 'utf8'));
  it('reads the reference sentences at the measured accuracy', () => {
    const result = score(reference, (text) => contextRuby(text, analyze(text)));
    expect(result.runs).toBeGreaterThan(400);
    // Measured for v0.14.9 (docs/furigana/options.md); a change in either direction is reviewed.
    expect(result.errors).toEqual([
      '一日中雨: いちにちじゅうう (いちにちじゅうあめ)',
      '挑: のぞ (いど)',
      '上手: じょうず (うわて)',
      '今日: きょう (こんにち)',
      '方: ほう (かた)',
      '開: ひら (あ)',
      '色紙: いろがみ (しきし)',
      '市場: しじょう (いちば)',
      '大家: おおや (たいか)',
      '檸檬: — (れもん)',
      '千切: せんき (ちぎ)',
      '瞬: まばた (またた)',
      '右上: みぎじょう (みぎうえ)',
    ]);
  });
  it('analyzes a long sentence quickly once loaded', () => {
    const text =
      '昨日は朝から雨が降っていたので、友達と駅の近くの店で日本料理を食べてから、大人も子供も一緒に今日の予定について長い間話しました。';
    const started = performance.now();
    for (let i = 0; i < 100; i++) contextRuby(text, analyze(text));
    expect((performance.now() - started) / 100).toBeLessThan(20);
  });
});

describe('readings of a given word (v0.14.11)', () => {
  const word = (id: string, japanese: string, reading: string, readings: string[] = []) => ({
    id,
    japanese,
    reading,
    readings,
  });
  // The kanji whose readings belong to the words, as the page would leave them plain.
  const plain = (text: string, words: ReturnType<typeof word>[], own = words) => {
    const tokens = analyze(text);
    const parts = contextRuby(text, tokens, {
      own,
      authored: annotate(text, own, new Set(own.map((w) => w.id))),
    });
    const marked = wordReadings(text, parts, words, tokens);
    return parts.flatMap((p, i) => (marked[i] ? [`${p.text}[${p.reading}]`] : []));
  };
  const library = (text: string, words: ReturnType<typeof word>[]) => {
    const parts = annotate(text, words);
    const marked = wordReadings(text, parts, words);
    return parts.flatMap((p, i) => (marked[i] ? [`${p.text}[${p.reading}]`] : []));
  };

  it('finds the word by its dictionary form, in every conjugation', () => {
    const noboru = word('noboru', '登る', 'のぼる');
    expect(plain('はしごを登る。', [noboru])).toEqual(['登[のぼ]']);
    expect(plain('山に登った。', [noboru])).toEqual(['登[のぼ]']);
    expect(plain('山に登りました。', [noboru])).toEqual(['登[のぼ]']);
    const shoji = word('shoji', '所持', 'しょじ');
    expect(plain('鍵を所持しているか確認する。', [shoji])).toEqual(['所持[しょじ]']);
    const kakunin = word('kakunin', '確認', 'かくにん');
    expect(plain('鍵を所持しているか確認する。', [kakunin])).toEqual(['確認[かくにん]']);
    expect(plain('確認しました。', [word('k2', '確認する', 'かくにんする')])).toEqual([
      '確認[かくにん]',
    ]);
    expect(plain('日本料理を食べた。', [word('taberu', '食べる', 'たべる')])).toEqual(['食[た]']);
    expect(plain('足元に気をつけて。', [word('ki', '気をつける', 'きをつける')])).toEqual([
      '気[き]',
    ]);
  });

  it('never matches a substring, a homograph or another reading', () => {
    // 生 is part of 人生 and 生ビール, which are other words.
    expect(plain('人生は長い。', [word('sei', '生', 'せい')])).toEqual([]);
    expect(plain('生ビールを飲む。', [word('nama', '生', 'なま')])).toEqual([]);
    // 来ない is read こ, not the く of the word's reading.
    expect(plain('彼は来ない。', [word('kuru', '来る', 'くる')])).toEqual([]);
    // A word absent from the sentence is never claimed; the sentence's 鍵 is.
    expect(plain('鍵を所持しているか確認する。', [word('tashika', '確か', 'たしか')])).toEqual([]);
    expect(plain('鍵を所持しているか確認する。', [word('kagi', '鍵', 'かぎ')], [])).toEqual([
      '鍵[かぎ]',
    ]);
    // Same kanji, another reading: 上手 read じょうず is not the library's うわて.
    expect(plain('彼は上手に話せる。', [word('uwate', '上手', 'うわて')], [])).toEqual([]);
    expect(plain('彼は上手に話せる。', [word('jouzu', '上手', 'じょうず')])).toEqual([
      '上手[じょうず]',
    ]);
  });

  it('follows the authored reading the sentence shows', () => {
    // The analyzer reads 日本 にっぽん; the sentence's own 日本 is read にほん and is the word.
    const nihon = word('nihon', '日本', 'にほん');
    expect(plain('日本料理を食べた。', [nihon])).toEqual(['日本[にほん]']);
    // Another reading of the word counts too.
    expect(plain('日本料理を食べた。', [word('n2', '日本', 'にっぽん', ['にほん'])], [])).toEqual([
      '日本[にっぽん]',
    ]);
  });

  it('uses the library alignment without the analyzer', () => {
    expect(library('山に登った。', [word('noboru', '登る', 'のぼる')])).toEqual(['登[のぼ]']);
    expect(library('人生は長い。', [word('sei', '生', 'せい')])).toEqual([]);
  });
});

describe('lexical words for readings on demand (v0.14.12)', () => {
  // The readings shown together when one word is revealed.
  const words = (text: string) => {
    const tokens = analyze(text);
    const parts = contextRuby(text, tokens);
    const groups = lexicalGroups(text, parts, tokens);
    const out = new Map<number, string>();
    parts.forEach((p, i) => {
      if (groups[i] >= 0) out.set(groups[i], `${out.get(groups[i]) ?? ''}${p.text}[${p.reading}]`);
    });
    return [...out.values()];
  };

  it('groups the readings of one word and keeps neighbouring words apart', () => {
    expect(words('引き出しを開けた。')).toEqual(['引[ひ]出[だ]', '開[あ]']);
    expect(words('今日は日本料理を食べました。')).toEqual([
      '今日[きょう]',
      '日本[にっぽん]',
      '料理[りょうり]',
      '食[た]',
    ]);
  });

  it('without the analyzer, each reading stands alone', () => {
    const parts: RubyPart[] = [
      { text: '引', reading: 'ひ' },
      { text: 'き' },
      { text: '出', reading: 'だ' },
      { text: 'し' },
    ];
    expect(lexicalGroups('引き出し', parts)).toEqual([0, -1, 2, -1]);
  });
});
