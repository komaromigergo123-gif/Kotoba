import { describe, expect, it } from 'vitest';
import type { Example, Pack, Word } from '../domain/models';
import {
  pickerCharacters,
  pickerDrag,
  pickerSpan,
  pickerTap,
  spanOf,
  trimRange,
  type PickerState,
} from './blankPicker';
import { BLANK_GAP, findItem } from './editHighlight';
import { draftFromExample, exampleFromDraft, placeBlank } from './sentenceDraft';
import { sentencePreviews } from './previews';
import { practiceAction } from '../vocabulary/ExcludeAction';

// v0.16.8 (owner issue #20): blank picker selection, preview highlight matching, Sentence choice
// guidance and the pack of Exclude / Include in practice. Synthetic data only.

const t = '2024-01-01T00:00:00.000Z';
const word = (id: string, japanese: string, reading: string, meanings: string[], extra = {}) =>
  ({
    id,
    japanese,
    reading,
    meanings,
    readings: [],
    acceptedJapanese: [],
    notes: '',
    source: '',
    tags: [],
    packIds: [],
    createdAt: t,
    updatedAt: t,
    archived: false,
    ...extra,
  }) as Word;

const sentence = 'ここでしばらく待っていてくれ。';
const characters = pickerCharacters(sentence);
const at = (char: string, nth = 0) => characters.filter((c) => c.text === char)[nth].start;
const index = (char: string) => characters.findIndex((c) => c.text === char);
const shown = (state: PickerState) => {
  const range = pickerSpan(characters, state.span)!;
  return sentence.slice(range[0], range[1]);
};
const taps = (...chars: string[]) => {
  let state: PickerState = {};
  return chars.map((char) => (state = pickerTap(state, index(char))));
};

describe('blank picker selection', () => {
  it('extends from the first tap: し → ば → ら → く gives し, しば, しばら, しばらく', () => {
    expect(taps('し', 'ば', 'ら', 'く').map(shown)).toEqual(['し', 'しば', 'しばら', 'しばらく']);
  });

  it('selects between two endpoints, in either order', () => {
    expect(shown(taps('し', 'く').at(-1)!)).toBe('しばらく');
    expect(shown(taps('く', 'し').at(-1)!)).toBe('しばらく');
  });

  it('selects one character, shortens the range and starts over', () => {
    expect(shown(taps('ら')[0])).toBe('ら');
    expect(shown(taps('し', 'く', 'ば').at(-1)!)).toBe('しば');
    // Start over clears the starting point: the next tap starts a new range.
    const restarted = pickerTap({}, index('待'));
    expect(shown(restarted)).toBe('待');
    expect(shown(pickerTap(restarted, index('て')))).toBe('待って');
  });

  it('drags from where the drag began, backwards too', () => {
    expect(shown(pickerDrag(index('し'), index('く')))).toBe('しばらく');
    expect(shown(pickerDrag(index('く'), index('し')))).toBe('しばらく');
    // A tap after a drag extends from the drag's start.
    expect(shown(pickerTap(pickerDrag(index('し'), index('ら')), index('ば')))).toBe('しば');
  });

  it('starts from an existing blank without a starting point', () => {
    const span = spanOf(characters, [at('待'), at('待') + 3]);
    expect(shown({ span })).toBe('待って');
    // The first tap starts a new range rather than extending the old blank.
    expect(shown(pickerTap({ span }, index('し')))).toBe('し');
  });

  it('keeps the occurrence of repeated text and whole surrogate pairs', () => {
    const repeated = pickerCharacters('救うと言って、救う。');
    const second = repeated.findIndex((c, i) => c.text === '救' && i > 0);
    const state = pickerTap(pickerTap({}, second), second + 1);
    const range = pickerSpan(repeated, state.span)!;
    expect(range).toEqual([7, 9]);
    expect(placeBlank('救うと言って、救う。', range[0], range[1]).occurrence).toBe(1);
    const emoji = pickerCharacters('𠮷野家');
    expect(emoji.map((c) => c.text)).toEqual(['𠮷', '野', '家']);
    expect(pickerSpan(emoji, [0, 0])).toEqual([0, 2]);
  });

  it('trims surrounding whitespace', () => {
    expect(trimRange('a  b c', [1, 4])).toEqual([3, 4]);
    expect(trimRange('a   b', [1, 3])).toBeUndefined();
  });

  it('previews the picked range in the blank exercise before it is used', () => {
    const matsu = word('matsu', '待つ', 'まつ', ['to wait']);
    const draft = draftFromExample(undefined, 'matsu');
    draft.japanese = sentence;
    draft.translation = 'Wait here for a while.';
    const picked = {
      ...draft,
      ...placeBlank(sentence, at('し'), at('く') + 1),
      practice: true,
    };
    const example = exampleFromDraft(picked, undefined, { wordId: 'matsu', target: matsu });
    const completion = sentencePreviews(matsu, [matsu], example)[1];
    expect(completion.question?.prompt).toBe(`ここで${BLANK_GAP}待っていてくれ。`);
  });
});

describe('preview highlight matching', () => {
  it('matches one whole item of a list, never inside a longer one', () => {
    expect(findItem('save (someone) / save / rescue', 'save')).toEqual([17, 21]);
    expect(findItem('save (someone) / rescue', 'save')).toBeUndefined();
    expect(findItem('rescue (someone) / rescue', 'rescue')).toEqual([19, 25]);
    expect(findItem('救う · すくう', 'すくう')).toEqual([5, 8]);
    expect(findItem('Wait here for a while.', 'Wait here for a while.')).toEqual([0, 22]);
    expect(findItem('anything', '')).toBeUndefined();
  });
});

describe('Sentence choice without wrong choices', () => {
  const matsu = word('matsu', '待つ', 'まつ', ['to wait']);
  const base: Example = {
    id: 'ex',
    japanese: sentence,
    translation: 'Wait here for a while.',
    vocabularyIds: ['matsu'],
    targetVocabularyId: 'matsu',
    targetSurface: '待って',
    segments: [
      { text: 'ここでしばらく', blank: false, acceptedAnswers: [] },
      { text: '待って', blank: true, acceptedAnswers: ['待って', 'まって'] },
      { text: 'いてくれ。', blank: false, acceptedAnswers: [] },
    ],
  };

  it('is selectable guidance, not an error, with a valid blank', () => {
    const choice = sentencePreviews(matsu, [matsu], base)[2];
    expect(choice).toEqual({ id: 'sentence-choice', label: 'Sentence choice', needs: 'choices' });
  });

  it('works as soon as one wrong choice exists', () => {
    const choice = sentencePreviews(matsu, [matsu], { ...base, distractors: ['行って'] })[2];
    expect(choice.needs).toBeUndefined();
    expect(choice.question?.choices.map((c) => c.label).sort()).toEqual(['待って', '行って']);
  });

  it('names the next action for other missing requirements (v0.16.9)', () => {
    const example = { ...base, segments: [{ text: sentence, blank: false, acceptedAnswers: [] }] };
    const choice = sentencePreviews(matsu, [matsu], example)[2];
    expect(choice.needs).toBe('blank');
    expect(choice.reason).toBeUndefined();
    // Fill in the blank on without a valid blank: the picker.
    expect(sentencePreviews(matsu, [matsu], new Error('Choose the blank'), true)[2].needs).toBe(
      'picker',
    );
    // A genuinely invalid draft keeps its specific reason.
    expect(sentencePreviews(matsu, [matsu], new Error('Add the English translation.'))[2]).toEqual(
      expect.objectContaining({ reason: 'Add the English translation.' }),
    );
  });
});

describe('Exclude / Include in practice: the pack', () => {
  const pack = (id: string) =>
    ({ id, name: id.toUpperCase(), description: '', starter: false }) as Pack;
  const packs = [pack('a'), pack('b')];
  const shared = word('w', '待つ', 'まつ', ['to wait'], { packIds: ['a', 'b'] });
  const ids = (result: ReturnType<typeof practiceAction>) =>
    result && { mode: result.mode, packs: result.packs.map((p) => p.id) };

  it('uses the context pack', () => {
    expect(ids(practiceAction(shared, packs, [], 'b'))).toEqual({ mode: 'exclude', packs: ['b'] });
    const excluded = { ...shared, packIds: ['a'] };
    const rows = [{ wordId: 'w', packId: 'b' }];
    expect(ids(practiceAction(excluded, packs, rows, 'b'))).toEqual({
      mode: 'include',
      packs: ['b'],
    });
    // A context pack the word never belonged to offers nothing.
    expect(practiceAction({ ...shared, packIds: ['a'] }, packs, [], 'b')).toBeUndefined();
  });

  it('never guesses: the only pack, or a choice of several', () => {
    expect(ids(practiceAction(shared, packs, []))).toEqual({ mode: 'exclude', packs: ['a', 'b'] });
    expect(ids(practiceAction({ ...shared, packIds: ['a'] }, packs, []))).toEqual({
      mode: 'exclude',
      packs: ['a'],
    });
    const out = { ...shared, packIds: [] };
    const rows = [
      { wordId: 'w', packId: 'a' },
      { wordId: 'w', packId: 'b' },
      { wordId: 'other', packId: 'a' },
    ];
    expect(ids(practiceAction(out, packs, rows))).toEqual({ mode: 'include', packs: ['a', 'b'] });
  });

  it('has no global exclusion: a word without packs offers nothing', () => {
    expect(practiceAction({ ...shared, packIds: [] }, packs, [])).toBeUndefined();
    // A removed pack is ignored.
    expect(practiceAction({ ...shared, packIds: ['gone'] }, packs, [])).toBeUndefined();
  });
});
