import { describe, expect, it } from 'vitest';
import { AttemptHistory } from '../analytics/attemptHistory';
import { exampleSchema, wordSchema, type Attempt, type Pack } from '../domain/models';
import type { PackLearning } from '../guided/models';
import { HOME_WORDS, linesOf, packMark, recentWords } from './homeContent';

const word = (id: string, japanese: string, packIds = ['pack'], archived = false) =>
  wordSchema.parse({
    id,
    japanese,
    reading: japanese,
    meanings: [id],
    packIds,
    archived,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  });
const attempt = (sessionId: string, vocabularyId: string, minute: number): Attempt => ({
  id: `${sessionId}-${vocabularyId}`,
  sessionId,
  vocabularyId,
  questionId: vocabularyId,
  exercise: 'ja-en-type',
  variant: 'ja-en-type',
  skill: 'recognition',
  prompt: '',
  expected: [''],
  answer: '',
  result: 'correct',
  hint: false,
  reveal: false,
  durationMs: 1,
  timestamp: `2026-01-01T00:${String(minute).padStart(2, '0')}:00.000Z`,
});
const pack = { id: 'pack', name: 'Pack', description: '', starter: false } as Pack;

describe('a design’s Home content', () => {
  const words = [
    word('first', '水'),
    word('second', '火'),
    word('introduced', '木'),
    word('unknown', '金'),
    word('gone', '土', ['pack'], true),
    word('elsewhere', '月', ['other']),
  ];
  const history = AttemptHistory.of([
    attempt('old', 'first', 1),
    attempt('new', 'second', 9),
    attempt('new', 'gone', 9),
    attempt('new', 'elsewhere', 9),
  ]);
  const journey = {
    version: 1,
    packId: 'pack',
    preferences: {},
    groups: [
      {
        id: 'g',
        wordIds: ['introduced', 'unknown'],
        introduced: { introduced: { source: 'discovered' } },
        phase: 'discover',
        sessionIds: [],
      },
    ],
  } as unknown as PackLearning;

  it('shows the pack’s latest practiced words, then introduced ones, never an unknown word', () => {
    expect(recentWords(history, words, { pack, journey }).map(({ id }) => id)).toEqual([
      'second',
      'first',
      'introduced',
    ]);
    expect(recentWords(history, words, {}).map(({ id }) => id)).not.toContain('unknown');
  });

  it('is empty without study and bounded with much of it', () => {
    expect(recentWords(AttemptHistory.of([]), words, { pack })).toEqual([]);
    const many = Array.from({ length: 200 }, (_, i) => word(`w${i}`, `語${i}`));
    const studied = AttemptHistory.of(many.map(({ id }, i) => attempt(`s${i % 40}`, id, i % 60)));
    expect(recentWords(studied, many, { pack })).toHaveLength(HOME_WORDS);
  });

  it('uses the words’ own sentences and leaves out words without one', () => {
    const example = exampleSchema.parse({
      id: 'line',
      japanese: '水を飲む。',
      translation: 'I drink water.',
      vocabularyIds: ['first'],
      targetVocabularyId: 'first',
      targetSurface: '水',
      segments: [],
    });
    expect(linesOf(words, [example])).toEqual([
      { id: 'line', japanese: '水を飲む。', translation: 'I drink water.', word: words[0] },
    ]);
  });

  it('marks a pack with its first active word', () => {
    expect(packMark([words[4], word('a', '～乗り換え')])).toBe('乗り');
    expect(packMark([])).toBe('言');
  });
});
