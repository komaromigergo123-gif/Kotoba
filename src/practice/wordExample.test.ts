import { expect, it } from 'vitest';
import { defaultConfig, type Example, type Question, type Word } from '../domain/models';
import { starterWords } from '../domain/starter';
import { registry, seeded } from './exercises';
import { generateQuestions } from './engine';
import { exampleCaption, exampleFor, testedSense } from './wordExample';
import { meaningsOf } from '../domain/meanings';

// Synthetic entries modelled on the reported case: 相手 tested as “partner” (v0.17.6).
const base = starterWords()[0];
const plain: Word = {
  ...base,
  id: 'aite',
  japanese: '相手',
  reading: 'あいて',
  meanings: ['partner', 'opponent'],
  meaningDetails: undefined,
};
const structured: Word = {
  ...plain,
  meaningDetails: [
    { id: 'partner', meaning: 'partner', acceptedAnswers: ['companion'] },
    { id: 'opponent', meaning: 'opponent', acceptedAnswers: [] },
  ],
};
const example = (id: string, extra: Partial<Example> = {}): Example => ({
  id,
  japanese: '相手は強かった。',
  translation: 'The opponent was strong.',
  vocabularyIds: ['aite'],
  segments: [],
  ...extra,
});
const production = (word: Word, meaning: string, examples: Example[]): Question =>
  registry['word-building'].generate(
    word,
    [word],
    seeded(3),
    defaultConfig,
    1,
    examples,
    [word],
    examples,
    meaning,
  );

it('prefers the tested meaning, then a reliable gloss, then any example of the word', () => {
  const linked = example('linked', { targetVocabularyId: 'aite', meaningId: 'partner' });
  const other = example('other', { targetVocabularyId: 'aite', meaningId: 'opponent' });
  const gloss = example('gloss', { targetVocabularyId: 'aite', contextMeanings: ['companion'] });
  const general = example('general');
  const mentioned = example('mentioned', { targetVocabularyId: 'strong' });
  const [partner] = meaningsOf(structured);
  const choose = (...list: Example[]) => exampleFor(structured, list, partner)?.id;
  expect(choose(mentioned, general, other, gloss, linked)).toBe('linked');
  expect(choose(mentioned, general, other, gloss)).toBe('gloss');
  expect(choose(mentioned, other, general)).toBe('general');
  expect(choose(mentioned, other)).toBe('other');
  expect(choose(mentioned)).toBe('mentioned');
  expect(choose()).toBeUndefined();
  // A link to a removed meaning proves nothing, but the sentence is still the word's.
  expect(choose(example('stale', { targetVocabularyId: 'aite', meaningId: 'gone' }))).toBe('stale');
});

it('shows an old unstructured import’s only example and never calls it the tested meaning’s', () => {
  const q = production(plain, 'partner', [example('old')]);
  expect(q.prompt).toBe('partner');
  expect(q.example?.id).toBe('old');
  expect(exampleCaption(q, plain, q.example)).toBe('General example');
});

it('names the other meaning an example shows and says nothing when it fits', () => {
  const list = [
    example('p', { targetVocabularyId: 'aite', meaningId: 'partner' }),
    example('o', { targetVocabularyId: 'aite', meaningId: 'opponent' }),
  ];
  const q = production(structured, 'partner', list);
  expect(q.example?.id).toBe('p');
  expect(exampleCaption(q, structured, q.example)).toBeUndefined();
  const borrowed = production(structured, 'partner', [list[1]]);
  expect(exampleCaption(borrowed, structured, borrowed.example)).toBe('Example for “opponent”');
  // A single-meaning word needs no caption, nor does a question about the whole word.
  const single = { ...plain, meanings: ['partner'] };
  const own = production(single, 'partner', [example('old')]);
  expect(exampleCaption(own, single, own.example)).toBeUndefined();
  const recall = registry['ja-en-type'].generate(plain, [plain], seeded(1), defaultConfig, 1);
  expect(testedSense(recall, plain)).toBeUndefined();
  expect(exampleCaption(recall, plain, list[0])).toBeUndefined();
});

it('takes turns between several examples of the tested meaning', () => {
  const list = [1, 2, 3].map((n) =>
    example(`p${n}`, { targetVocabularyId: 'aite', meaningId: 'partner' }),
  );
  const [partner] = meaningsOf(structured);
  const only = {
    ...structured,
    meanings: ['partner'],
    meaningDetails: [structured.meaningDetails![0]],
  };
  const words = [only, ...starterWords().slice(1, 6)];
  const shown = new Set(
    generateQuestions(
      words,
      { ...defaultConfig, count: 30, adaptive: false, exercises: ['word-building'] },
      5,
      undefined,
      { examples: list },
    )
      .filter((q) => q.targets[0].id === 'aite')
      .map((q) => q.example?.id),
  );
  expect(shown.size).toBeGreaterThan(1);
  expect(exampleFor(structured, list, partner, (count) => count - 1)?.id).toBe('p3');
});
