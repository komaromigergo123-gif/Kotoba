import { starterWords } from '../domain/starter';
import { defaultConfig, defaultSettings, type Attempt, type Session } from '../domain/models';
import { registry, seeded } from '../practice/exercises';

// Test-only synthetic histories. Never installed in the user's normal storage.
export function guidedFixture(size = 50, withEvidence = true) {
  const base = starterWords();
  const words = Array.from({ length: size }, (_, i) => ({
    ...base[i % base.length],
    id: `guided-word-${String(i).padStart(4, '0')}`,
    japanese: i < base.length ? base[i].japanese : `合成語${i}`,
    reading: i < base.length ? base[i].reading : `ご${i}`,
    meanings: i < base.length ? base[i].meanings : [`synthetic entry ${i}`],
    packIds: ['guided-pack', ...(i === 2 ? ['shared-pack'] : [])],
    source: 'Explicitly synthetic verification fixture',
    tags: ['synthetic'],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    familiarity:
      withEvidence && i === 1
        ? ('familiar' as const)
        : withEvidence && i === 3
          ? ('partial' as const)
          : undefined,
  }));
  const packs = [
    {
      id: 'guided-pack',
      name: `Synthetic ${size}-word pack`,
      description: 'Isolated verification only',
      starter: false,
      wordOrder: words.map((w) => w.id),
    },
    { id: 'shared-pack', name: 'Shared synthetic vocabulary', description: '', starter: false },
  ];
  const config = {
    ...defaultConfig,
    adaptive: false,
    exercises: ['ja-en-type' as const],
    maxRetries: 0,
    count: 1,
  };
  const sessions: Session[] = [],
    attempts: Attempt[] = [];
  if (withEvidence && words[2])
    for (let i = 0; i < 2; i++) {
      const q = registry['ja-en-type'].generate(words[2], words, seeded(i), config, 1);
      q.phase = 'initial';
      sessions.push({
        id: `guided-history-${i}`,
        config,
        seed: i,
        questions: [q],
        index: 0,
        resolved: [words[2].id],
        hintedQuestionIds: [],
        planned: 1,
        status: 'completed',
        startedAt: words[2].createdAt,
        endedAt: words[2].createdAt,
      });
      attempts.push({
        id: `guided-evidence-${i}`,
        sessionId: sessions[i].id,
        questionId: q.id,
        vocabularyId: words[2].id,
        exercise: 'ja-en-type',
        variant: 'ja-en-type',
        skill: 'meaning',
        prompt: q.prompt,
        expected: q.expected,
        answer: q.expected[0],
        result: 'correct',
        automaticResult: 'correct',
        phase: 'initial',
        hint: false,
        reveal: false,
        readingAssisted: false,
        durationMs: 100,
        timestamp: words[2].createdAt,
      });
    }
  const examples = words.length
    ? [
        {
          id: 'guided-water-example',
          japanese: '水を飲みます。',
          translation: 'I drink water.',
          vocabularyIds: [words[0].id],
          targetVocabularyId: words[0].id,
          targetSurface: '水',
          contextMeanings: ['water'],
          segments: [
            { text: '水', blank: true, acceptedAnswers: ['水', 'みず'] },
            { text: 'を飲みます。', blank: false, acceptedAnswers: [] },
          ],
          explanation: '水 is the object of 飲みます.',
        },
      ]
    : [];
  return {
    words,
    packs,
    sessions,
    attempts,
    examples,
    settings: {
      ...defaultSettings,
      config: { ...defaultConfig, adaptive: false, exercises: ['matching' as const], count: 7 },
    },
  };
}
