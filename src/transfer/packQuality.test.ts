import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { packCoverage, packHints } from './packQuality';

const entry = (extra: object = {}) => ({
  japanese: '起こす',
  reading: 'おこす',
  meanings: [
    {
      meaning: 'to wake (someone)',
      examples: [
        {
          japanese: '明日の朝、７時に起こしてください。',
          translation: 'Please wake me at seven tomorrow morning.',
          targetSurface: '起こして',
        },
      ],
    },
    {
      meaning: 'to cause',
      examples: [
        {
          japanese: '彼の行動が大きな問題を起こした。',
          translation: 'Their actions caused a serious problem.',
          targetSurface: '起こした',
        },
      ],
    },
  ],
  ...extra,
});
const kinds = (...vocabulary: unknown[]) => packHints(vocabulary).map(({ kind }) => kind);

it('has nothing to say about natural sentences tied to each meaning', () => {
  expect(kinds(entry())).toEqual([]);
  const sample = JSON.parse(readFileSync('examples/multiple-meanings.kotoba.json', 'utf8'));
  expect(kinds(...sample.vocabulary)).toEqual([]);
});

it('finds missing examples per word and per meaning', () => {
  const [wake, cause] = entry().meanings;
  expect(kinds(entry({ meanings: [{ meaning: 'to cause' }] }))).toEqual(['missing']);
  expect(packHints([entry({ meanings: [wake, { meaning: 'to cause' }] })])).toEqual([
    { entry: 1, word: '起こす', kind: 'missing-meaning', detail: 'to cause' },
  ]);
  // General examples keep a word covered, but say nothing about which meaning they show.
  const general = { meanings: [wake, { meaning: 'to cause' }], examples: cause.examples };
  expect(kinds(entry(general))).toEqual(['missing-meaning', 'unassigned']);
  expect(kinds(entry({ meanings: [{ meaning: 'to cause' }], examples: cause.examples }))).toEqual(
    [],
  );
  expect(packCoverage([entry(), entry({ meanings: [{ meaning: 'x' }] })])).toMatchObject({
    entries: 2,
    meanings: 3,
    examples: 2,
    withoutExample: 1,
  });
});

it('points at fragments, forms of the paired verb and reused sentences', () => {
  const only = (example: object) =>
    entry({ meanings: [{ meaning: 'to cause', examples: [{ translation: 'x', ...example }] }] });
  expect(kinds(only({ japanese: '問題を起こす。', targetSurface: '起こす' }))).toEqual(['short']);
  // 起きた is a form of 起きる, not of 起こす.
  expect(
    kinds(only({ japanese: '昨日、近所で大きな事故が起きた。', targetSurface: '起きた' })),
  ).toEqual(['other-word']);
  expect(kinds(only({ japanese: '昨日、近所で大きな事故がありました。' }))).toEqual(['target']);
  const sentence = {
    japanese: '彼の行動が大きな問題を起こした。',
    targetSurface: '起こした',
  };
  expect(kinds(only(sentence), only(sentence))).toEqual(['repeated']);
  expect(kinds(only({ ...sentence, translation: 'To cause' }))).toEqual(['translation']);
});

it('checks completion blanks and names invalid entries instead of failing', () => {
  const blank = (answers: string[], extra: object = {}) =>
    entry({
      meanings: [
        {
          meaning: 'to cause',
          examples: [
            {
              japanese: '彼の行動が大きな問題を起こした。',
              translation: 'Their actions caused a serious problem.',
              targetSurface: '起こした',
              segments: [
                { text: '彼の行動が大きな問題を', blank: false, acceptedAnswers: [] },
                { text: '起こした', blank: true, acceptedAnswers: answers },
                { text: '。', blank: false, acceptedAnswers: [] },
              ],
              ...extra,
            },
          ],
        },
      ],
    });
  expect(kinds(blank(['起こした', 'おこした'], { distractors: ['起こす'] }))).toEqual([]);
  expect(kinds(blank(['起こした']))).toEqual(['kana', 'distractors']);
  expect(packHints([{ japanese: '壊れた' }, null])).toMatchObject([
    { entry: 1, word: '壊れた', kind: 'invalid' },
    { entry: 2, word: '', kind: 'invalid' },
  ]);
});
