import { describe, expect, it } from 'vitest';
import { alignReading, annotate, type RubyPart } from './annotate';

const word = (id: string, japanese: string, reading: string) => ({ id, japanese, reading });
const library = [
  word('eat', '食べる', 'たべる'),
  word('food', '食べ物', 'たべもの'),
  word('japan', '日本', 'にほん'),
  word('cooking', '料理', 'りょうり'),
  word('friend', '友達', 'ともだち'),
  word('go', '行く', 'いく'),
  word('conduct', '行う', 'おこなう'),
  word('adult', '大人', 'おとな'),
  word('today', '今日', 'きょう'),
  word('cancel', '取り消す', 'とりけす'),
  word('rain', '雨', 'あめ'),
  word('station', '駅', 'エキ'),
  word('tea', 'お茶', 'おちゃ'),
  word('mismatch', '書く', 'よむ'),
  word('kana', 'ありがとう', 'ありがとう'),
];
/** Ruby written as base[reading] for compact expectations. */
const show = (parts: RubyPart[]) =>
  parts.map((p) => (p.reading ? `${p.text}[${p.reading}]` : p.text)).join('');
const read = (text: string, referenced?: Set<string>, hidden?: [number, number][]) =>
  show(annotate(text, library, referenced, hidden));

describe('aligning authored readings', () => {
  it('gives each kanji run its part of the reading around okurigana', () => {
    expect(alignReading('取り消す', 'とりけす')).toEqual([
      { text: '取', kanji: true, reading: 'と' },
      { text: 'り', kanji: false },
      { text: '消', kanji: true, reading: 'け' },
      { text: 'す', kanji: false },
    ]);
    // Irregular readings belong to the whole run.
    expect(alignReading('今日', 'きょう')).toEqual([
      { text: '今日', kanji: true, reading: 'きょう' },
    ]);
    // Katakana readings are shown as hiragana.
    expect(alignReading('駅', 'エキ')?.[0].reading).toBe('えき');
  });
  it('refuses readings that cannot be aligned or have no kanji', () => {
    expect(alignReading('書く', 'よむ')).toBeUndefined();
    expect(alignReading('ありがとう', 'ありがとう')).toBeUndefined();
    expect(alignReading('取り消す', '')).toBeUndefined();
  });
});

describe('sentence furigana from authored readings', () => {
  it('annotates compounds, conjugations, okurigana and irregular readings in context', () => {
    expect(read('友達と日本料理を食べました。')).toBe(
      '友達[ともだち]と日本[にほん]料理[りょうり]を食[た]べました。',
    );
    expect(read('今日、大人が予約を取り消した。')).toBe(
      '今日[きょう]、大人[おとな]が予約を取[と]り消[け]した。',
    );
    expect(read('雨の日に食べ物を買う。')).toBe('雨[あめ]の日に食[た]べ物[もの]を買う。');
    expect(read('駅でお茶を飲む')).toBe('駅[えき]でお茶[ちゃ]を飲む');
  });
  it('leaves kana, punctuation and kanji without an authored word as written', () => {
    const parts = annotate('ありがとう、先生。', library);
    expect(parts).toEqual([{ text: 'ありがとう、先生。' }]);
  });
  it('never annotates part of a longer kanji run it cannot account for', () => {
    // 日本 is known, 語 is not: no partial reading of 日本語.
    expect(read('日本語を話す。')).toBe('日本語を話す。');
  });
  it('leaves homographs plain unless the sentence references one of them', () => {
    expect(read('学校へ行った。')).toBe('学校へ行った。');
    expect(read('学校へ行った。', new Set(['go']))).toBe('学校へ行[い]った。');
    expect(read('会議を行った。', new Set(['conduct']))).toBe('会議を行[おこな]った。');
  });
  it('does not let a conjugating word swallow a following kanji or katakana', () => {
    expect(read('食べ物')).toBe('食[た]べ物[もの]');
    expect(read('食べ放題')).toBe('食[た]べ放題');
  });
  it('requires the okurigana that does not conjugate', () => {
    const verbs = [
      word('live', '生きる', 'いきる'),
      word('read', '読む', 'よむ'),
      word('study', '勉強する', 'べんきょうする'),
      word('come', '来る', 'くる'),
      word('new', '新しい', 'あたらしい'),
    ];
    const verb = (text: string) => show(annotate(text, verbs));
    expect(verb('生きている。生まれた。')).toBe('生[い]きている。生まれた。');
    expect(verb('本を読んだ。読みます。')).toBe('本を読[よ]んだ。読[よ]みます。');
    expect(verb('勉強した。')).toBe('勉強[べんきょう]した。');
    expect(verb('来る人。来ます。来ない。')).toBe('来[く]る人。来ます。来ない。');
    expect(verb('新しかった。新た。')).toBe('新[あたら]しかった。新た。');
  });
  it('keeps hidden ranges as written', () => {
    const text = '友達と日本料理を食べました。';
    const start = text.indexOf('友達');
    expect(read(text, new Set(), [[start, start + 2]])).toBe(
      '友達と日本[にほん]料理[りょうり]を食[た]べました。',
    );
  });
  it('treats the sentence completion blank as a boundary', () => {
    expect(read('友達と＿＿＿を食べました。')).toBe('友達[ともだち]と＿＿＿を食[た]べました。');
  });
  it('reconstructs every sentence exactly', () => {
    const sentences = [
      '友達と日本料理を食べました。',
      '今日は雨が降っていたので、大人も子供も家で本を読んでいました。',
      '駅前の店で、お茶と食べ物を買ってから、友達と学校へ行った。',
      '',
      'ABC 123、テスト。',
    ];
    for (const s of sentences) {
      expect(
        annotate(s, library)
          .map((p) => p.text)
          .join(''),
      ).toBe(s);
    }
  });
  it('annotates long sentences quickly with a large library', () => {
    const big = Array.from({ length: 5000 }, (_, i) =>
      word(`w${i}`, String.fromCharCode(0x4e00 + i) + '物', 'なにもの'),
    ).concat(library);
    const sentence = '今日は雨が降っていたので、友達と日本料理を食べました。'.repeat(20);
    const start = performance.now();
    for (let i = 0; i < 20; i++) annotate(sentence, big);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

it('only aligns readings with a matching first kanji, including kana-prefixed words', () => {
  let reads = 0;
  const entries = Array.from({ length: 2000 }, (_, i) => ({
    id: String(i),
    japanese: '青空',
    get reading() {
      reads++;
      return 'あおぞら';
    },
  }));
  const tea = word('tea', 'お茶', 'おちゃ');
  expect(show(annotate('お茶', [...entries, tea]))).toEqual(show(annotate('お茶', [tea])));
  expect(reads).toBe(0);
  expect(show(annotate('青空', entries))).toContain('あおぞら');
  expect(reads).toBe(entries.length);
  annotate('青空', [...entries, tea]);
  expect(reads).toBe(entries.length);
});
