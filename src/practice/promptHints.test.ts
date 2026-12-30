import { describe, expect, it } from 'vitest';
import { defaultConfig, wordSchema, type Word } from '../domain/models';
import { hintReveals, promptHint } from '../domain/meanings';
import { starterWords } from '../domain/starter';
import { packContents } from '../progression/policy';
import {
  draftFromWord,
  makeFirst,
  removeMeaning,
  renameMeaning,
  setHint,
  wordFromDraft,
} from '../components/wordDraft';
import { mergeWord } from '../transfer/rowMerge';
import { questionHint } from './exerciseMode';
import { registry, seeded } from './exercises';

/** Learner-written clarifications of one meaning (owner issue #26, 1E). */
const hint = 'As in medicine taking effect';
const [base, ...others] = starterWords();
const word: Word = wordSchema.parse({
  ...base,
  japanese: '効く',
  reading: 'きく',
  meanings: ['work', 'be good for'],
  meaningDetails: [
    { id: 'work', meaning: 'work', acceptedAnswers: ['take effect'], promptHint: hint },
    { id: 'good', meaning: 'be good for', acceptedAnswers: [] },
  ],
});
const save = (draft: ReturnType<typeof draftFromWord>, original: Word = word) =>
  wordFromDraft(draft, original, { id: word.id, fresh: true });
const hints = (value: Word) =>
  Object.fromEntries((value.meaningDetails ?? []).map((d) => [d.id, d.promptHint]));

describe('where a hint shows', () => {
  const ask = (id: 'word-building' | 'en-ja-choice' | 'ja-en-type' | 'mental', meaning: string) =>
    registry[id].generate(
      word,
      [word, ...others],
      seeded(1),
      defaultConfig,
      1,
      [],
      [word],
      [],
      meaning,
    );
  it('only when its own meaning is the prompt, without a competing word', () => {
    for (const id of ['word-building', 'en-ja-choice'] as const) {
      expect(ask(id, 'work').disambiguation).toBeUndefined();
      expect(questionHint(ask(id, 'work'), 'practice')).toBe(hint);
      expect(questionHint(ask(id, 'be good for'), 'practice')).toBeUndefined();
    }
    for (const id of ['ja-en-type', 'mental'] as const)
      expect(questionHint(ask(id, 'work'), 'practice')).toBeUndefined();
  });
  it('in practice and previews, not in exams or checks', () => {
    const q = ask('word-building', 'work');
    expect(questionHint(q, 'preview')).toBe(hint);
    for (const mode of ['assessment', 'exam', 'final-exam'] as const)
      expect(questionHint(q, mode)).toBeUndefined();
  });
  it('leaves the question, its answers and an earned exam unchanged', () => {
    const plain = save(setHint(draftFromWord(word), 'work', ''));
    expect(hints(plain)).toEqual({ work: undefined, good: undefined });
    const generate = (value: Word) =>
      registry['word-building'].generate(value, [value, ...others], seeded(4), defaultConfig, 1);
    const [a, b] = [generate(word), generate(plain)];
    expect([a.prompt, a.expected, a.tiles]).toEqual([b.prompt, b.expected, b.tiles]);
    expect(packContents([word], [])).toBe(packContents([plain], []));
  });
  it('never when it names the word or its reading', () => {
    for (const text of ['same as 効く', 'read きく', 'キク'])
      expect(hintReveals(word, text)).toBe(true);
    expect(hintReveals(word, '薬 (medicine)')).toBe(false);
    expect(hintReveals({ ...word, japanese: 'OK' }, 'look at this')).toBe(false);
    const revealing = {
      ...word,
      meaningDetails: [{ ...word.meaningDetails![0], promptHint: '効く' }],
    };
    expect(promptHint(revealing, 'work')).toBeUndefined();
    expect(() => save(setHint(draftFromWord(word), 'work', '効く'))).toThrow(/contains the answer/);
  });
});

describe('editing', () => {
  it('stays with its meaning through a rename and a new order, and leaves with it', () => {
    const draft = draftFromWord(word);
    expect(save(draft).meaningDetails).toEqual(word.meaningDetails);
    const moved = save(makeFirst(renameMeaning(draft, 'work', 'be effective'), 'good'));
    expect(moved.meanings).toEqual(['be good for', 'be effective']);
    expect(promptHint(moved, 'be effective')).toBe(hint);
    expect(JSON.stringify(save(removeMeaning(draft, 'work')))).not.toContain(hint);
  });
  it('gives a word without sense details its first hint, and reads an older kept draft', () => {
    const { meaningDetails: _, ...bare } = word;
    const draft = draftFromWord(bare as Word);
    const next = save(setHint(draft, 'meaning-0', `  ${hint} `), bare as Word);
    expect(promptHint(next, 'work')).toBe(hint);
    const older = { ...draft, senses: draft.senses.map(({ hint: _hint, ...sense }) => sense) };
    expect(save(older, bare as Word).meaningDetails).toBeUndefined();
  });
  it('survives a spreadsheet that does not state it', () => {
    const merged = mergeWord(
      word,
      { meaningDetails: [{ id: 'work', meaning: 'work', acceptedAnswers: ['function'] }] },
      new Set(),
    );
    expect(hints(merged)).toMatchObject({ work: hint });
  });
});
