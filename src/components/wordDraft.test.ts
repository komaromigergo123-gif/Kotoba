import { describe, expect, it } from 'vitest';
import { defaultConfig, type Example, type Word } from '../domain/models';
import {
  acceptedAnswersOf,
  contextualAnswers,
  meaningAnswers,
  meaningsOf,
  WORD_ANSWERS_ID,
} from '../domain/meanings';
import { registry, seeded } from '../practice/exercises';
import { toPackEntry } from '../transfer/packFormat';
import {
  acceptedList,
  addAnswers,
  addMeanings,
  answerProblem,
  draftFromWord,
  editAnswer,
  makeFirst,
  meaningRemoval,
  removeAnswer,
  removeMeaning,
  renameMeaning,
  wordFromDraft,
} from './wordDraft';

// v0.16.7 (owner issue #19): two flat English lists over the stored sense structure.
const t = '2024-01-01T00:00:00.000Z';
const base = (id: string, japanese: string, reading: string, meanings: string[], extra = {}) =>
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
const sukuu = base('w-sukuu', '救う', 'すくう', ['save (someone)', 'rescue'], {
  meaningDetails: [
    { id: 'sense-save', meaning: 'save (someone)', acceptedAnswers: ['save'] },
    { id: 'sense-rescue', meaning: 'rescue', acceptedAnswers: ['save', 'to save'] },
  ],
});
const library = [
  sukuu,
  base('w-water', '水', 'みず', ['water']),
  base('w-book', '本', 'ほん', ['book']),
  base('w-dog', '犬', 'いぬ', ['dog']),
  base('w-cat', '猫', 'ねこ', ['cat']),
];
const build = (draft: ReturnType<typeof draftFromWord>, original?: Word) =>
  wordFromDraft(draft, original, { id: original?.id ?? 'w-new' });

describe('word draft (v0.16.7)', () => {
  it('shows every accepted answer once and saves an untouched draft identically', () => {
    const draft = draftFromWord(sukuu);
    expect(draft.senses.map((s) => s.meaning)).toEqual(['save (someone)', 'rescue']);
    expect(acceptedList(draft)).toEqual(['save', 'to save']);
    expect(build(draft, sukuu)).toEqual(sukuu);
    // An unrelated edit keeps every association exactly.
    const noted = build({ ...draft, notes: 'A note' }, sukuu);
    expect(noted.meaningDetails).toEqual(sukuu.meaningDetails);
    // A word saved without details keeps them absent (its first-meaning prompt).
    const plain = base('w-plain', '水', 'みず', ['water', 'cold water']);
    expect(build(draftFromWord(plain), plain)).toEqual(plain);
    expect(build({ ...draftFromWord(plain), notes: 'n' }, plain).meaningDetails).toBeUndefined();
  });

  it('stores a new answer once for the word, never on a sense or as a meaning', () => {
    const draft = addAnswers(draftFromWord(sukuu), ['rescue (someone)']);
    const saved = build(draft, sukuu);
    expect(saved.meanings).toEqual(sukuu.meanings);
    expect(saved.meaningDetails).toEqual([
      ...sukuu.meaningDetails!,
      {
        id: WORD_ANSWERS_ID,
        meaning: 'Other accepted answers',
        acceptedAnswers: ['rescue (someone)'],
      },
    ]);
    expect(meaningsOf(saved)).toEqual(meaningsOf(sukuu));
    expect(acceptedAnswersOf(saved)).toEqual(['save', 'to save', 'rescue (someone)']);
    expect(meaningAnswers(saved)).toContain('rescue (someone)');
    // A sentence linked to a sense keeps its own contextual answers.
    const example = { meaningId: 'sense-save', contextMeanings: [] } as unknown as Example;
    expect(contextualAnswers(saved, example)).toEqual(['save (someone)', 'save']);
  });

  it('refuses duplicates and meanings with a contextual reason', () => {
    const draft = draftFromWord(sukuu);
    expect(answerProblem(draft, 'Save')).toBe('“Save” is already accepted.');
    expect(answerProblem(draft, 'rescue')).toBe('“rescue” is already a meaning.');
    expect(answerProblem(draft, 'help')).toBeUndefined();
    expect(addMeanings(draft, ['save']).senses).toHaveLength(2);
  });

  it('edits and removes an answer wherever it is stored, keeping associations', () => {
    let draft = editAnswer(draftFromWord(sukuu), 'save', 'save someone');
    expect(draft.senses.map((s) => s.answers)).toEqual([
      ['save someone'],
      ['save someone', 'to save'],
    ]);
    draft = removeAnswer(draft, 'to save');
    const saved = build(draft, sukuu);
    expect(saved.meaningDetails).toEqual([
      { id: 'sense-save', meaning: 'save (someone)', acceptedAnswers: ['save someone'] },
      { id: 'sense-rescue', meaning: 'rescue', acceptedAnswers: ['save someone'] },
    ]);
  });

  it('renaming and reordering a meaning keep its identity, answers and linked sentences', () => {
    let draft = renameMeaning(draftFromWord(sukuu), 'sense-rescue', 'rescue (from danger)');
    draft = makeFirst(draft, 'sense-rescue');
    const saved = build(draft, sukuu);
    expect(saved.meanings).toEqual(['rescue (from danger)', 'save (someone)']);
    expect(saved.meaningDetails).toEqual([
      { id: 'sense-rescue', meaning: 'rescue (from danger)', acceptedAnswers: ['save', 'to save'] },
      { id: 'sense-save', meaning: 'save (someone)', acceptedAnswers: ['save'] },
    ]);
    const linked = { meaningId: 'sense-rescue', targetVocabularyId: sukuu.id } as Example;
    expect(meaningsOf(saved).find((s) => s.id === linked.meaningId)?.meaning).toBe(
      'rescue (from danger)',
    );
  });

  it('removing a meaning keeps its only answers in the list and names linked sentences', () => {
    const draft = draftFromWord(sukuu);
    const sentences = [{ meaningId: 'sense-rescue' }, { meaningId: 'x' }] as Example[];
    expect(meaningRemoval(draft, 'sense-rescue', sentences)).toEqual({
      answers: ['to save'],
      sentences: 1,
    });
    const saved = build(removeMeaning(draft, 'sense-rescue'), sukuu);
    expect(saved.meanings).toEqual(['save (someone)']);
    expect(saved.meaningDetails).toEqual([
      { id: 'sense-save', meaning: 'save (someone)', acceptedAnswers: ['save'] },
      { id: WORD_ANSWERS_ID, meaning: 'Other accepted answers', acceptedAnswers: ['to save'] },
    ]);
    expect(acceptedList(removeMeaning(draft, 'sense-rescue'))).toEqual(['save', 'to save']);
  });

  it('a new word gives each meaning its own sense and validates required fields', () => {
    const empty = draftFromWord(undefined, ['pack-1']);
    expect(empty.packIds).toEqual(['pack-1']);
    expect(() => build(empty)).toThrow('Add the Japanese.');
    expect(() => build({ ...empty, japanese: '助ける' })).toThrow('Add the reading.');
    expect(() => build({ ...empty, japanese: '助ける', reading: 'たすける' })).toThrow(
      'Add an English meaning.',
    );
    const draft = addMeanings({ ...empty, japanese: '助ける', reading: 'たすける' }, [
      'to help',
      'to rescue',
    ]);
    const saved = wordFromDraft(draft, undefined, { id: 'w-new', fresh: true });
    expect(saved.meanings).toEqual(['to help', 'to rescue']);
    expect(saved.meaningDetails?.map((d) => d.meaning)).toEqual(['to help', 'to rescue']);
    expect(new Set(saved.meaningDetails?.map((d) => d.id)).size).toBe(2);
  });

  it('the 救う table: accepted answers grade, never become prompts or choice labels', () => {
    // The sole meaning save (someone) with three other accepted answers.
    const word = build(
      addAnswers(draftFromWord(base('w-sukuu', '救う', 'すくう', ['save (someone)'])), [
        'save',
        'to save',
        'rescue',
      ]),
      base('w-sukuu', '救う', 'すくう', ['save (someone)']),
    );
    const pool = [word, ...library.slice(1)];
    for (let seed = 1; seed <= 30; seed++) {
      const rng = () => seeded(seed);
      for (const id of ['en-ja-choice', 'word-building', 'en-ja-type'] as const)
        expect(registry[id].generate(word, pool, rng(), defaultConfig, 4).prompt).toBe(
          'save (someone)',
        );
      const choice = registry['ja-en-choice'].generate(word, pool, rng(), defaultConfig, 4);
      expect(choice.choices.find((c) => c.id === word.id)?.label).toBe('save (someone)');
      const typed = registry['ja-en-type'].generate(word, pool, rng(), defaultConfig, 4);
      for (const answer of ['save (someone)', 'save', 'to save', 'rescue'])
        expect(registry['ja-en-type'].evaluate(typed, answer)).toBe(true);
      expect(registry['ja-en-type'].evaluate(typed, 'save someone')).toBe(false);
    }
  });

  it('pack export keeps word-wide answers separate from both meanings', () => {
    const saved = build(addAnswers(draftFromWord(sukuu), ['rescue (someone)']), sukuu);
    const entry = toPackEntry(saved, []);
    expect(entry.wordAnswers).toEqual(['rescue (someone)']);
    expect(entry.meanings.map((m) => m.acceptedAnswers)).toEqual([
      ['save'],
      ['save', 'to save'],
    ]);
  });
});
