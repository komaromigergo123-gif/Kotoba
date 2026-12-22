import { describe, expect, it } from 'vitest';
import { detectText } from './detectImport';
import {
  detectList,
  droppedSentences,
  listEntries,
  mappingProblem,
  readTable,
  type WordList,
} from './plainList';
import type { Word } from '../domain/models';

// v0.17.0 decision 49: ordinary lists are detected and mapped without JSON.
const list = (text: string) => {
  const found = detectText(text);
  if (found.kind !== 'list') throw new Error(found.kind);
  return found.list;
};
const words = (text: string, library: Word[] = []) => listEntries(list(text), library);

describe('reading a table', () => {
  it.each([
    ['tabs', '食べる\tたべる\tto eat\n飲む\tのむ\tto drink'],
    ['commas', '食べる,たべる,to eat\n飲む,のむ,to drink'],
    ['semicolons', '食べる;たべる;to eat\n飲む;のむ;to drink'],
  ])('splits %s and guesses every column', (_name, text) => {
    const found = list(text);
    expect(found).toMatchObject({ header: false, roles: ['japanese', 'reading', 'meaning'] });
    expect(listEntries(found)[0]).toEqual({
      japanese: '食べる',
      reading: 'たべる',
      meanings: [{ meaning: 'to eat' }],
    });
  });
  it.each(['水 - water', '水 = water', '水: water', '水：water', '水 water'])(
    'splits “%s” lines',
    (line) => {
      expect(readTable(`${line}\n犬${line.slice(1).replace('water', 'big dog')}`)).toEqual([
        ['水', 'water'],
        ['犬', 'big dog'],
      ]);
    },
  );
  it('tells column separators from separators inside a cell', () => {
    expect(readTable('食べる, たべる, to eat; to live on\n犬, , dog')).toEqual([
      ['食べる', 'たべる', 'to eat; to live on'],
      ['犬', '', 'dog'],
    ]);
    expect(readTable('食べる;たべる;to eat, consume\n犬;いぬ;dog')[0]).toEqual([
      '食べる',
      'たべる',
      'to eat, consume',
    ]);
  });
  it('keeps quoted cells, a comma inside a meaning and hyphenated English intact', () => {
    expect(readTable('"食べる","to eat, to consume"\n"車","car"')[0]).toEqual([
      '食べる',
      'to eat, to consume',
    ]);
    expect(readTable('自己 - self-esteem\n他人 - other person')[0]).toEqual([
      '自己',
      'self-esteem',
    ]);
  });
  it('recognizes headings in English and Japanese, in any order', () => {
    expect(list('English,Kana,Word,Notes\nto eat,たべる,食べる,verb')).toMatchObject({
      header: true,
      roles: ['meaning', 'reading', 'japanese', 'notes'],
    });
    expect(list('単語\t読み\t意味\n水\tみず\twater').roles).toEqual([
      'japanese',
      'reading',
      'meaning',
    ]);
  });
  it('puts a kana column before the written form in the reading', () => {
    expect(list('たべる,食べる,to eat\nのむ,飲む,to drink').roles).toEqual([
      'reading',
      'japanese',
      'meaning',
    ]);
  });
  it('finds sentences and reports the ones without a translation', () => {
    const found = list(
      '猫,ねこ,cat,猫がいます。,There is a cat.\n犬,いぬ,dog,犬が走ります。,\n鳥,とり,bird,鳥が飛びます。,Birds fly.',
    );
    expect(found.roles).toEqual(['japanese', 'reading', 'meaning', 'sentence', 'translation']);
    expect(droppedSentences(found)).toBe(1);
    expect(listEntries(found).map((entry) => entry.examples?.length ?? 0)).toEqual([1, 0, 1]);
  });
});

describe('entries', () => {
  it('splits several meanings and reads inline and kana readings', () => {
    expect(words('食べる（たべる） - to eat; to live on\nねこ - cat')).toEqual([
      {
        japanese: '食べる',
        reading: 'たべる',
        meanings: [{ meaning: 'to eat' }, { meaning: 'to live on' }],
      },
      { japanese: 'ねこ', reading: 'ねこ', meanings: [{ meaning: 'cat' }] },
    ]);
  });
  it('takes a missing reading only from an unambiguous library word', () => {
    const word = (japanese: string, reading: string) => ({ japanese, reading }) as Word;
    const text = '空 - sky\n人気 - popularity\n海 - sea';
    const library = [word('空', 'そら'), word('人気', 'にんき'), word('人気', 'ひとけ')];
    expect(words(text, library).map((entry) => entry.reading)).toEqual(['そら', '', '']);
  });
  it('explains an incomplete or contradictory mapping', () => {
    const base: WordList = detectList([['水', 'みず', 'water']]);
    expect(mappingProblem(base)).toBeUndefined();
    expect(mappingProblem({ ...base, roles: ['skip', 'reading', 'meaning'] })).toMatch(/Japanese/);
    expect(mappingProblem({ ...base, roles: ['japanese', 'japanese', 'meaning'] })).toMatch(
      /Only one column/,
    );
  });
});

describe('detection', () => {
  it('names packs, word lists for authors, backups and broken files', () => {
    expect(detectText('{"format":"kotoba-pack","version":1,"name":"x","vocabulary":[]}').kind).toBe(
      'pack',
    );
    expect(detectText('[{"japanese":"水","reading":"みず","meanings":["water"]}]')).toMatchObject({
      kind: 'entries',
      vocabulary: [{ meanings: [{ meaning: 'water' }] }],
    });
    expect(() => detectText('{"format":"kotoba","version":16}')).toThrow(/Data & backups/);
    expect(() => detectText('{ not json')).toThrow(/not valid JSON/);
    expect(() => detectText('  \n ')).toThrow(/No words found/);
  });
});
