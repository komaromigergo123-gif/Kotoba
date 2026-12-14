import {
  defaultConfig,
  defaultSettings,
  wordSchema,
  type Attempt,
  type Example,
  type Session,
  type Config,
  type Pack,
} from '../src/domain/models';
import { registry, seeded } from '../src/practice/exercises';

// Explicitly synthetic collection, inserted only in Playwright's fresh browser contexts.
export function refinementFixture() {
  const timestamp = '2026-01-01T12:00:00.000Z';
  const entries = [
    ['water', '水', 'みず', ['water']],
    ['equip', '装備', 'そうび', ['equipment']],
    ['eat', '食べる', 'たべる', ['eat', 'to eat']],
    ['home', '家', 'いえ', ['home']],
    ['residence', '住居', 'じゅうきょ', ['home', 'residence']],
    ['confirm', '確認', 'かくにん', ['confirmation']],
    ['sky', '空', 'そら', ['sky']],
    ['archived', '花', 'はな', ['flower']],
    ['deleted', '犬', 'いぬ', ['dog']],
  ] as const;
  const allWords = entries.map(([id, japanese, reading, meanings]) =>
    wordSchema.parse({
      id: `synthetic-${id}`,
      japanese,
      reading,
      meanings: [...meanings],
      readings: id === 'home' ? ['うち'] : [],
      acceptedJapanese: id === 'equip' ? ['そうび'] : [],
      partOfSpeech: id === 'eat' ? 'verb' : 'noun',
      tags: ['synthetic', id === 'equip' ? 'intermediate' : 'basic'],
      packIds: ['synthetic-pack', ...(id === 'water' ? ['synthetic-shared'] : [])],
      archived: id === 'archived',
      createdAt: timestamp,
      updatedAt: timestamp,
      familiarity: id === 'sky' ? undefined : 'familiar',
    }),
  );
  const config: Config = {
    ...defaultConfig,
    adaptive: false,
    count: 1,
    exercises: ['ja-en-type'],
    maxRetries: 0,
  };
  const sessions: Session[] = [],
    attempts: Attempt[] = [];
  for (let i = 0; i < 6; i++) {
    const w = allWords[i === 5 ? 8 : i % 2],
      exercise = i === 4 ? 'mental' : 'ja-en-type';
    const q = registry[exercise].generate(
      w,
      allWords,
      seeded(i),
      { ...config, exercises: [exercise] },
      1,
    );
    q.phase = 'initial';
    const session: Session = {
      id: `synthetic-history-${i}`,
      config: { ...config, exercises: [exercise] },
      questions: [q],
      seed: i,
      startedAt: timestamp,
      endedAt: timestamp,
      status: 'completed',
      index: 0,
      resolved: [w.id],
      hintedQuestionIds: [],
      planned: 1,
      deletedVocabularyIds: i === 5 ? [w.id] : undefined,
    };
    sessions.push(session);
    attempts.push({
      id: `synthetic-attempt-${i}`,
      sessionId: session.id,
      vocabularyId: w.id,
      questionId: q.id,
      exercise,
      variant: exercise,
      skill: q.skill,
      prompt: q.prompt,
      expected: q.expected,
      answer: i % 2 ? 'Synthetic incorrect response' : q.expected[0],
      result: exercise === 'mental' ? 'self-assessed' : i % 2 ? 'incorrect' : 'correct',
      automaticResult: exercise === 'mental' ? undefined : i % 2 ? 'incorrect' : 'correct',
      hint: false,
      reveal: false,
      phase: 'initial',
      readingAssisted: i === 4,
      assessment: exercise === 'mental' ? 'knew' : undefined,
      recallDirection: q.recallDirection,
      durationMs: 1000,
      timestamp,
    });
  }
  const examples: Example[] = [
    {
      id: 'synthetic-eat-example',
      japanese: 'パンを食べます。',
      translation: 'I eat bread.',
      vocabularyIds: ['synthetic-eat'],
      targetVocabularyId: 'synthetic-eat',
      targetSurface: '食べます',
      contextMeanings: ['eat'],
      segments: [
        { text: 'パンを', blank: false, acceptedAnswers: [] },
        { text: '食べます', blank: true, acceptedAnswers: ['食べます', 'たべます'] },
        { text: '。', blank: false, acceptedAnswers: [] },
      ],
      distractors: ['飲みます'],
      explanation: '食べる is the dictionary form; 食べます is the form used in this sentence.',
    },
  ];
  return {
    words: allWords.filter((w) => w.id !== 'synthetic-deleted'),
    packs: <Pack[]>[
      {
        id: 'synthetic-pack',
        name: 'Synthetic refinement collection',
        description: 'Isolated browser verification only.',
        starter: false,
      },
      {
        id: 'synthetic-shared',
        name: 'Synthetic shared vocabulary',
        description: '',
        starter: false,
      },
    ],
    examples,
    sessions,
    attempts,
    settings: { ...defaultSettings, config: { ...defaultConfig, count: 5, maxRetries: 0 } },
  };
}
