import { describe, expect, it } from 'vitest';
import type { Example, Word } from '../domain/models';
import {
  draftFromExample,
  exampleFromDraft,
  occurrences,
  sentenceShape,
  suggestedSurface,
} from './sentenceDraft';
import { sentencePreviews, wordPreviews } from './previews';
import { registry } from '../practice/exercises';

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
const sukuu = word('sukuu', '救う', 'すくう', ['save (someone)'], {
  meaningDetails: [
    { id: 'm1', meaning: 'save (someone)', acceptedAnswers: ['save', 'rescue', 'to save'] },
  ],
});
const library = [
  sukuu,
  word('eat', '食べる', 'たべる', ['to eat']),
  word('water', '水', 'みず', ['water']),
  word('book', '本', 'ほん', ['book']),
];
const single: Example = {
  id: 'e1',
  japanese: '彼は子供を救った。',
  translation: 'He saved the child.',
  vocabularyIds: ['sukuu'],
  targetVocabularyId: 'sukuu',
  targetSurface: '救った',
  segments: [
    { text: '彼は子供を', blank: false, acceptedAnswers: [] },
    { text: '救った', blank: true, acceptedAnswers: ['救った', 'すくった'] },
    { text: '。', blank: false, acceptedAnswers: [] },
  ],
  distractors: ['食べた', '飲んだ'],
  explanation: 'Past tense.',
};
const build = (draft: ReturnType<typeof draftFromExample>, original?: Example, wordId = 'sukuu') =>
  exampleFromDraft(draft, original, { wordId, target: sukuu, id: 'new' });

describe('sentence editor draft (v0.16.6)', () => {
  it('saves an unedited sentence exactly as stored', () => {
    expect(build(draftFromExample(single, 'sukuu'), single)).toStrictEqual(single);
    const basic: Example = {
      id: 'b',
      japanese: '水を飲む。',
      translation: 'Drink water.',
      vocabularyIds: ['water'],
      segments: [],
    };
    expect(
      exampleFromDraft(draftFromExample(basic, 'water'), basic, {
        wordId: 'water',
        target: library[2],
      }),
    ).toStrictEqual(basic);
  });

  it('builds before/target/after from a whole sentence, unambiguous text preselected', () => {
    const draft = draftFromExample(undefined, 'sukuu');
    draft.japanese = '友達を救う。';
    draft.translation = 'Save a friend.';
    draft.practice = true;
    draft.surface = suggestedSurface(sukuu, draft.japanese);
    expect(draft.surface).toBe('救う');
    draft.answers = 'すくう';
    const example = build(draft);
    expect(example.segments).toEqual([
      { text: '友達を', blank: false, acceptedAnswers: [] },
      { text: '救う', blank: true, acceptedAnswers: ['救う', 'すくう'] },
      { text: '。', blank: false, acceptedAnswers: [] },
    ]);
    expect(example.targetVocabularyId).toBe('sukuu');
    expect(example.targetSurface).toBe('救う');
    expect(registry['sentence-completion'].eligible(sukuu, library, [example])).toBe(true);
  });

  it('accepts a conjugated surface and keeps the authored answers', () => {
    const draft = draftFromExample(single, 'sukuu');
    draft.japanese = '彼女は猫を救った。';
    const example = build(draft, single);
    expect(example.segments.map((s) => s.text)).toEqual(['彼女は猫を', '救った', '。']);
    expect(example.segments[1].acceptedAnswers).toEqual(['救った', 'すくった']);
    expect(example.distractors).toEqual(single.distractors);
  });

  it('requires a choice for repeated text and hides the chosen occurrence', () => {
    const draft = draftFromExample(undefined, 'sukuu');
    draft.japanese = '救うと言って、救う。';
    draft.translation = 'Said to save, and saved.';
    draft.practice = true;
    draft.surface = '救う';
    draft.occurrence = -1;
    expect(occurrences(draft.japanese, '救う')).toEqual([0, 7]);
    expect(() => build(draft)).toThrow('appears 2 times. Choose which one to hide.');
    draft.occurrence = 1;
    const example = build(draft);
    expect(example.segments.map((s) => s.text)).toEqual(['救うと言って、', '救う', '。']);
    // Reopening keeps the chosen occurrence.
    expect(draftFromExample(example, 'sukuu').occurrence).toBe(1);
  });

  it('keeps example-only sentences without exercise fields', () => {
    const draft = draftFromExample(undefined, 'sukuu');
    draft.japanese = '救う。';
    draft.translation = 'Save.';
    const example = build(draft);
    expect(example).toStrictEqual({
      id: 'new',
      japanese: '救う。',
      translation: 'Save.',
      vocabularyIds: ['sukuu'],
      segments: [],
    });
    const previews = sentencePreviews(sukuu, library, example);
    expect(previews[0].reason).toBeUndefined();
    expect(previews[1].reason).toContain('example only');
  });

  it('turning practice off removes the hidden part only on request', () => {
    const draft = draftFromExample(single, 'sukuu');
    draft.practice = false;
    const example = build(draft, single);
    expect(example.segments).toEqual([]);
    expect(example.distractors).toBeUndefined();
    expect(example.translation).toBe(single.translation);
  });

  it('protects multi-blank sentences: only translation and note change', () => {
    const legacy: Example = {
      id: 'legacy',
      japanese: '水と本',
      translation: 'Water and book',
      vocabularyIds: ['water', 'book'],
      segments: [
        { text: '水', blank: true, acceptedAnswers: ['水'] },
        { text: 'と', blank: false, acceptedAnswers: [] },
        { text: '本', blank: true, acceptedAnswers: ['本'] },
      ],
      tiles: ['水', '本'],
    };
    expect(sentenceShape(legacy).kind).toBe('protected');
    const draft = draftFromExample(legacy, 'water');
    expect(build(draft, legacy, 'water')).toStrictEqual(legacy);
    draft.translation = 'Water and a book';
    draft.japanese = 'changed';
    draft.surface = 'x';
    const saved = exampleFromDraft(draft, legacy, { wordId: 'water', target: library[2] });
    expect(saved).toStrictEqual({ ...legacy, translation: 'Water and a book' });
    expect(sentencePreviews(library[2], library, saved)[1].reason).toContain('one hidden part');
  });

  it('reports concrete reasons for invalid input', () => {
    const draft = draftFromExample(single, 'sukuu');
    draft.surface = '助けた';
    expect(() => build(draft, single)).toThrow('does not appear in the Japanese sentence');
    draft.surface = '救った';
    draft.distractors = '救った';
    expect(() => build(draft, single)).toThrow('Wrong answer choices must be different');
    draft.distractors = '';
    const example = build(draft, single);
    expect(sentencePreviews(sukuu, library, example)[2].reason).toContain('wrong answer choice');
    draft.translation = ' ';
    expect(() => build(draft, single)).toThrow('Add the English translation.');
  });
});

describe('editor previews (v0.16.6)', () => {
  it('uses the real generators: main meaning shown, alternatives accepted', () => {
    const previews = wordPreviews(sukuu, library, [single], true);
    const byId = Object.fromEntries(previews.map((p) => [p.id, p]));
    expect(byId['en-ja-choice'].question?.prompt).toBe('save (someone)');
    const typing = byId['ja-en-type'].question!;
    expect(typing.expected).toEqual(['save (someone)', 'save', 'rescue', 'to save']);
    expect(registry['ja-en-type'].evaluate(typing, 'rescue')).toBe(true);
    expect(registry['ja-en-type'].evaluate(typing, 'save someone')).toBe(false);
    expect(byId['ja-en-choice'].question?.choices.find((c) => c.id === 'sukuu')?.label).toBe(
      'save (someone)',
    );
    expect(byId['sentence-completion'].question?.prompt).toBe('彼は子供を＿＿＿。');
    expect(byId['sentence-choice'].question?.choices).toHaveLength(3);
    // Deterministic: the same draft gives the same question.
    const again = wordPreviews(sukuu, library, [single], true);
    expect(again.map((p) => p.question?.choices)).toEqual(previews.map((p) => p.question?.choices));
  });

  it('explains unavailable exercises', () => {
    const kana = word('nani', 'なに', 'なに', ['what']);
    const previews = wordPreviews(kana, [kana], [], false);
    const byId = Object.fromEntries(previews.map((p) => [p.id, p]));
    expect(byId.matching.reason).toContain('Needs another word');
    expect(byId.reading.reason).toContain('no kanji');
    expect(byId['sentence-completion'].reason).toContain('Save the word');
    expect(byId['ja-en-type'].question).toBeDefined();
  });
});
