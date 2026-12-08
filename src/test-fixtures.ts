import { type Attempt } from './domain/models';
export function attempt(i: number, overrides: Partial<Attempt> = {}): Attempt {
  return {
    id: String(i),
    sessionId: 's',
    vocabularyId: 'w',
    questionId: 'q',
    exercise: 'ja-en-type',
    variant: 'ja-en-type',
    skill: 'recall',
    prompt: '水',
    expected: ['water'],
    answer: 'water',
    result: 'correct',
    hint: false,
    reveal: false,
    durationMs: 20,
    timestamp: new Date(2020, 0, 1, 0, 0, i).toISOString(),
    ...overrides,
  };
}

/** Restore assigns a fresh study-time generation (A37); compare libraries without it. */
export function withoutGeneration<T extends { metadata: { key: string }[] }>(b: T): T {
  return { ...b, metadata: b.metadata.filter((row) => row.key !== 'study-time-generation') };
}
