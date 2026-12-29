import { describe, expect, it } from 'vitest';
import { defaultConfig, type Example } from '../domain/models';
import { starterWords } from '../domain/starter';
import { registry, seeded } from './exercises';
import { generateQuestions } from './engine';
import { exampleCaption } from './wordExample';

const [base, one, two, three] = starterWords();
const word = {
  ...base,
  japanese: '掛ける',
  reading: 'かける',
  meanings: ['to hang', 'to make a phone call', 'to put on glasses'],
  meaningDetails: [
    { id: 'hang', meaning: 'to hang', acceptedAnswers: ['hang something up'] },
    { id: 'call', meaning: 'to make a phone call', acceptedAnswers: ['phone someone'] },
    { id: 'glasses', meaning: 'to put on glasses', acceptedAnswers: ['wear glasses'] },
  ],
};
const examples: Example[] = word.meaningDetails.map((sense, i) => ({
  id: sense.id + '-example',
  japanese: ['コートを掛ける。', '電話を掛ける。', '眼鏡を掛ける。'][i],
  translation: ['Hang the coat.', 'Make a phone call.', 'Put on glasses.'][i],
  vocabularyIds: [word.id],
  targetVocabularyId: word.id,
  targetSurface: word.japanese,
  meaningId: sense.id,
  segments: [
    { text: ['コートを', '電話を', '眼鏡を'][i], blank: false, acceptedAnswers: [] },
    { text: word.japanese, blank: true, acceptedAnswers: [word.japanese] },
    { text: '。', blank: false, acceptedAnswers: [] },
  ],
}));

it('snapshots ordinary recall with every accepted sense and prompts production with one distinct meaning', () => {
  const typed = registry['ja-en-type'].generate(word, [word], seeded(1), defaultConfig, 1);
  const mental = registry.mental.generate(
    word,
    [word],
    seeded(1),
    { ...defaultConfig, mentalDirection: 'meaning' },
    1,
  );
  for (const sense of word.meaningDetails) {
    expect(registry['ja-en-type'].evaluate(typed, sense.meaning)).toBe(true);
    expect(registry['ja-en-type'].evaluate(typed, sense.acceptedAnswers[0])).toBe(true);
    expect(mental.expected).toContain(sense.meaning);
  }
  expect(typed.prompt).toBe('掛ける');
  expect(registry['ja-en-type'].evaluate(typed, 'glasses')).toBe(false);
  for (const id of ['mental', 'en-ja-type'] as const) {
    const q = registry[id].generate(
      word,
      [word],
      seeded(5),
      { ...defaultConfig, mentalDirection: 'production' },
      1,
    );
    expect(word.meanings).toContain(q.prompt);
    expect(q.expected).toContain('掛ける');
  }
  expect(typed.targets[0]).not.toBe(word);
});

it.each(['word-building', 'en-ja-choice', 'mental'] as const)(
  'shows scoped conflicts for %s without naming accepted forms',
  (id) => {
    const target = {
      ...base,
      japanese: '場所',
      reading: 'ばしょ',
      meanings: ['place'],
      acceptedJapanese: ['所'],
    };
    const pool = [
      target,
      { ...one, japanese: '場', reading: 'ば', meanings: ['place'] },
      { ...two, japanese: '位置', reading: 'いち', meanings: ['place'] },
      { ...three, japanese: '所', meanings: ['place'] },
    ];
    const make = (w = target, scope = pool) =>
      registry[id].generate(
        w,
        scope,
        seeded(2),
        { ...defaultConfig, mentalDirection: 'production' },
        4,
      );
    expect(make().disambiguation?.notWords).toEqual(['場 (ば)', '位置 (いち)']);
    expect(make(target, [target]).disambiguation).toBeUndefined();
    expect(make({ ...target, meanings: ['place', 'location'] }).prompt).toBe('location');
    expect(
      make({ ...target, japanese: '本', reading: 'ほん', meanings: ['book'] }, [
        { ...two, japanese: '図書', reading: 'としょ', meanings: ['book'] },
      ]).disambiguation?.notWords,
    ).toEqual(['図書 (としょ)']);
  },
);

it('keeps uncovered senses in circulation and names what a borrowed example shows (v0.17.6)', () => {
  const seen = new Set<string>();
  for (let seed = 1; seed < 60; seed++) {
    const [q] = generateQuestions(
      [word],
      { ...defaultConfig, count: 1, adaptive: false, exercises: ['word-building'] },
      seed,
      undefined,
      { examples: [examples[0]] },
    );
    seen.add(q.prompt);
    // v0.17.5 left the other senses without any sentence.
    expect(q.example?.id).toBe('hang-example');
    expect(exampleCaption(q, word, q.example)).toBe(
      q.meaningId === 'hang' ? undefined : 'Example for “to hang”',
    );
  }
  expect(seen).toEqual(new Set(word.meanings));
});

it('rotates distinct context senses before repeating and uses only the intended answers', () => {
  const questions = generateQuestions(
    [word],
    {
      ...defaultConfig,
      count: 6,
      adaptive: false,
      exercises: ['sentence-completion'],
    },
    13,
    undefined,
    { examples: [...examples, { ...examples[0], id: 'second-hang' }] },
  );
  expect(new Set(questions.slice(0, 3).map((question) => question.example?.meaningId)).size).toBe(
    3,
  );
  expect(new Set(questions.slice(3).map((question) => question.example?.meaningId)).size).toBe(3);
  const phone = questions.find((question) => question.example?.meaningId === 'call')!;
  expect(registry['sentence-completion'].evaluate(phone, 'かける')).toBe(true);
  expect(registry['sentence-completion'].evaluate(phone, '電話')).toBe(false);
});

it('protects matching, both choice directions, reading and exam evaluation from overlapping answers', () => {
  const alias = { ...one, meanings: ['to phone someone'] };
  const sameForm = {
    ...two,
    japanese: word.japanese,
    reading: 'かわる',
    meanings: ['a legacy sense'],
  };
  const variant = { ...three, acceptedJapanese: [word.japanese] };
  const pool = [
    word,
    alias,
    sameForm,
    variant,
    { ...one, id: 'safe', japanese: '走る', reading: 'はしる', meanings: ['to run'] },
  ];
  expect(registry.reading.eligible(word, pool)).toBe(false);
  for (const id of ['matching', 'ja-en-choice', 'en-ja-choice'] as const) {
    const q = registry[id].generate(word, pool, seeded(1), defaultConfig, 6);
    expect(q.choices.map((choice) => choice.id)).not.toContain(alias.id);
    expect(q.choices.map((choice) => choice.id)).not.toContain(sameForm.id);
    if (id === 'en-ja-choice')
      expect(q.choices.map((choice) => choice.id)).not.toContain(variant.id);
  }
  const questions = generateQuestions(
    pool,
    {
      ...defaultConfig,
      mode: 'exam',
      feedbackMode: 'deferred',
      adaptive: false,
      count: pool.length,
      exercises: ['ja-en-type'],
    },
    9,
  );
  expect(questions).toHaveLength(pool.length);
  const typed = questions.find((question) => question.targets[0].id === word.id)!;
  // Written alike but read differently: the reading tells them apart, and only the tested word
  // counts (v0.17.0, issue #22 29A; earlier the other word's meaning was accepted).
  expect(typed.disambiguation).toEqual({ reading: word.reading });
  expect(registry['ja-en-type'].evaluate(typed, 'a legacy sense')).toBe(false);
  expect(registry['ja-en-type'].evaluate(typed, 'wear glasses')).toBe(true);
});

it('uses a fair meaning question in exams when a production prompt has competing Japanese answers', () => {
  const words = [base, { ...one, meanings: base.meanings }];
  const config = {
    ...defaultConfig,
    mode: 'exam' as const,
    feedbackMode: 'deferred' as const,
    adaptive: false,
    count: words.length,
    exercises: ['ja-en-type', 'en-ja-type'] as const,
  };
  for (const seed of [1, 2, 3]) {
    const questions = generateQuestions(
      words,
      { ...config, exercises: [...config.exercises] },
      seed,
    );
    expect(questions).toHaveLength(2);
    expect(questions.every((question) => question.exercise === 'ja-en-type')).toBe(true);
  }
});

describe('words written alike (29A)', () => {
  const popularity = {
    ...base,
    id: 'ninki',
    japanese: '人気',
    reading: 'にんき',
    readings: [],
    acceptedJapanese: [],
    meanings: ['popularity'],
    meaningDetails: undefined,
  };
  const presence = {
    ...popularity,
    id: 'hitoke',
    reading: 'ひとけ',
    meanings: ['sign of life'],
  };
  const other = { ...popularity, id: 'mizu', japanese: '水', reading: 'みず', meanings: ['water'] };
  const pool = [popularity, presence, other];
  const ask = (id: 'ja-en-type' | 'mental' | 'ja-en-choice' | 'matching', words = pool) =>
    registry[id].generate(words[0], words, seeded(1), defaultConfig, 6);

  it('shows the reading only where the typed meaning would be ambiguous', () => {
    const typed = ask('ja-en-type');
    expect(typed.disambiguation).toEqual({ reading: 'にんき' });
    expect(typed.expected).toEqual(['popularity']);
    expect(typed.otherMeanings).toBeUndefined();
    expect(registry['ja-en-type'].evaluate(typed, 'sign of life')).toBe(false);
    expect(ask('ja-en-type', [other, popularity, presence]).disambiguation).toBeUndefined();
    expect(ask('ja-en-type', [popularity, other]).disambiguation).toBeUndefined();
  });
  it('never shows the reading a Flashcard asks for; it names the reading it is not', () => {
    const card = ask('mental');
    expect(card.disambiguation).toEqual({ notReadings: ['ひとけ'] });
    expect(JSON.stringify(card.disambiguation)).not.toContain('にんき');
  });
  it('keeps choices and pairs unambiguous without a hint, and avoids the reading question', () => {
    for (const id of ['ja-en-choice', 'matching'] as const) {
      const question = ask(id);
      expect(question.disambiguation).toBeUndefined();
      expect(question.choices.map((choice) => choice.label)).not.toContain('sign of life');
    }
    expect(registry.reading.eligible(popularity, pool)).toBe(false);
  });
  it('accepts every meaning of words that also share the reading', () => {
    const second = { ...popularity, id: 'ninki-2', meanings: ['public favor'] };
    const typed = ask('ja-en-type', [popularity, second, other]);
    expect(typed.disambiguation).toBeUndefined();
    expect(typed.expected).toEqual(['popularity', 'public favor']);
  });
});
