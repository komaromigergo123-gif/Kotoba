import { describe, expect, it } from 'vitest';
import { missingKana, suggestKana } from './kanaSuggestion';
import { exampleSchema, wordSchema } from './models';

const of = (japanese: string, reading: string) => ({ japanese, reading });

describe('kana suggestions for an inflected blank (30A)', () => {
  it.each([
    ['救った', of('救う', 'すくう'), 'すくった'],
    ['救わない', of('救う', 'すくう'), 'すくわない'],
    ['行った', of('行く', 'いく'), 'いった'],
    ['行った', of('行う', 'おこなう'), 'おこなった'],
    ['食べました', of('食べる', 'たべる'), 'たべました'],
    ['待って', of('待つ', 'まつ'), 'まって'],
    ['勉強した', of('勉強する', 'べんきょうする'), 'べんきょうした'],
    ['勉強した', of('勉強', 'べんきょう'), 'べんきょうした'],
    ['高くて', of('高い', 'たかい'), 'たかくて'],
    ['出来た', of('出来る', 'できる'), 'できた'],
    ['来た', of('来る', 'くる'), 'きた'],
    ['来ない', of('来る', 'くる'), 'こない'],
    ['来れば', of('来る', 'くる'), 'くれば'],
    ['来ます', of('来る', 'くる'), 'きます'],
    ['持って来なかった', of('持って来る', 'もってくる'), 'もってこなかった'],
  ])('%s of %o is %s', (surface, word, kana) => expect(suggestKana(surface, word)).toBe(kana));

  it('offers nothing it cannot derive', () => {
    expect(suggestKana('救助', of('救う', 'すくう'))).toBeUndefined();
    expect(suggestKana('彼を救った', of('救う', 'すくう'))).toBeUndefined();
    expect(suggestKana('すくった', of('救う', 'すくう'))).toBeUndefined();
    expect(suggestKana('', of('救う', 'すくう'))).toBeUndefined();
    expect(suggestKana('走った', of('救う', 'すくう'))).toBeUndefined();
  });

  it('finds only blanks without a kana answer', () => {
    const t = '2024-01-01T00:00:00.000Z';
    const word = wordSchema.parse({
      id: 'w',
      japanese: '救う',
      reading: 'すくう',
      meanings: ['save'],
      createdAt: t,
      updatedAt: t,
    });
    const example = (surface: string, acceptedAnswers: string[]) =>
      exampleSchema.parse({
        id: 'e',
        japanese: `彼を${surface}。`,
        translation: 'x',
        vocabularyIds: ['w'],
        targetVocabularyId: 'w',
        targetSurface: surface,
        segments: [
          { text: '彼を', blank: false, acceptedAnswers: [] },
          { text: surface, blank: true, acceptedAnswers },
          { text: '。', blank: false, acceptedAnswers: [] },
        ],
      });
    expect(missingKana(example('救った', ['救った']), word)).toBe(true);
    expect(missingKana(example('救った', ['救った', 'すくった']), word)).toBe(false);
    expect(missingKana(example('救う', ['救う']), word)).toBe(false);
    expect(missingKana(example('救った', ['救った']), undefined)).toBe(false);
  });
});
