import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import {
  effectiveDifficulty,
  groupAttempts,
  manualDifficulty,
  manualRecoveryStreak,
  metricsByWord,
  RECALL_VARIANT,
  wordMetrics,
} from '../analytics/metrics';
import { db } from '../db/database';
import {
  type Attempt,
  type Config,
  type Example,
  type Question,
  type Skill,
  type Word,
} from '../domain/models';
import { guidedFixture } from '../guided/fixture';
import { difficultyReasons } from '../progression/DifficultWords';
import { dismissalKey, parseDismissals, readDismissals } from '../progression/dismissals';
import { packPreparation } from '../progression/policy';
import { sessionRecoveryChanges } from '../progression/sessionRecovery';
import { attempt } from '../test-fixtures';

import { registry, seeded } from './exercises';
import { advance, finishSession, startSession, submitAnswer } from './engine';

import { globalDifficultConfig } from './quickPractice';
import { undoAnswer } from './undo';

// Issue #25, D49: difficulties that only retired exercises recorded (Recalling the Japanese and
// Understanding sentences) have a real way out, and nothing else is read as one. Synthetic data.
const NOW = Date.UTC(2026, 5, 1);
let clock = NOW;
const tick = () => vi.setSystemTime((clock += 1000));
beforeEach(async () => {
  await db.delete();
  await db.open();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime((clock = NOW));
});
afterEach(() => vi.useRealTimers());

let serial = 0;
const past = (word: Word, overrides: Partial<Attempt>): Attempt => {
  const n = serial++;
  const id = `past-${n}`;
  return attempt(n, {
    id,
    sessionId: id,
    questionId: id,
    vocabularyId: word.id,
    phase: 'initial',
    result: 'incorrect',
    automaticResult: 'incorrect',
    timestamp: new Date(NOW - 86_400_000 + n * 1000).toISOString(),
    ...overrides,
  });
};
/** Answers as the retired exercises recorded them: from English, and in a sentence. */
const missedJapanese = (word: Word, meaning = word.meanings[0]) =>
  [0, 1].map(() =>
    past(word, {
      exercise: 'en-ja-type',
      variant: 'en-ja-type',
      skill: 'production',
      prompt: meaning,
      expected: [word.japanese],
    }),
  );
const missedSentence = (word: Word, sense: { id?: string; meaning: string }) =>
  [0, 1].map(() =>
    past(word, {
      exercise: 'context-meaning',
      variant: 'context-meaning',
      skill: 'understanding',
      prompt: `${word.japanese}です。`,
      expected: [sense.meaning],
      contextKey: sense.id,
    }),
  );
const missedMeaning = (word: Word) =>
  [0, 1].map(() => past(word, { skill: 'meaning', expected: word.meanings }));
const sentence = (word: Word, id: string, meaningId?: string, meanings?: string[]): Example => ({
  id,
  japanese: `${word.japanese}です（${id}）。`,
  translation: `TRANSLATION ${id}`,
  vocabularyIds: [word.id],
  targetVocabularyId: word.id,
  targetSurface: word.japanese,
  segments: [],
  meaningId,
  contextMeanings: meanings,
});
async function library() {
  const f = guidedFixture(8, false);
  await db.words.bulkPut(f.words);
  await db.packs.bulkPut(f.packs);
  await db.settings.put(f.settings);
  return { ...f, difficult: globalDifficultConfig(f.settings.config) };
}
/** A word with two meanings that have their own identity. */
async function twoMeanings(word: Word) {
  const next: Word = {
    ...word,
    meanings: ['bridge', 'edge'],
    meaningDetails: [
      { id: 'sense-bridge', meaning: 'bridge', acceptedAnswers: [] },
      { id: 'sense-edge', meaning: 'edge', acceptedAnswers: ['rim'] },
    ],
  };
  await db.words.put(next);
  return next;
}
/** Gives the past answers their sessions, as a real library has them. */
async function withSessions(words: Word[], config: Config) {
  for (const a of await db.attempts.toArray()) {
    if (!a.id.startsWith('past-')) continue;
    const word = words.find(({ id }) => id === a.vocabularyId)!;
    const question = registry['ja-en-type'].generate(word, words, seeded(1), config, 1);
    await db.sessions.put({
      id: a.sessionId,
      config,
      seed: 1,
      questions: [{ ...question, id: a.questionId }],
      index: 0,
      resolved: [word.id],
      hintedQuestionIds: [],
      planned: 1,
      status: 'completed',
      startedAt: a.timestamp,
      endedAt: a.timestamp,
    });
  }
}
const metricsOf = async (word: Word) =>
  wordMetrics(
    await db.attempts.where('vocabularyId').equals(word.id).toArray(),
    (await readDismissals(db.metadata)).get(word.id),
  );
const streak = async (word: Word, skill: Skill) => (await metricsOf(word)).recoveryStreaks[skill];
const current = async (id: string) => {
  const s = (await db.sessions.get(id))!;
  return { s, q: s.questions[s.index] };
};
type Kind = 'right' | 'wrong' | 'revealed' | 'hint';
async function answer(id: string, kind: Kind = 'right', value?: string) {
  const { s, q } = await current(id);
  tick();
  return submitAnswer(
    s.id,
    q.targets[0].id,
    value ?? (kind === 'wrong' ? 'wrong' : kind === 'revealed' ? '' : q.expected[0]),
    {
      hint: kind === 'hint',
      durationMs: 1,
      result: kind === 'revealed' ? 'revealed' : undefined,
    },
  );
}
/** Answers everything correctly and returns the first questions asked. */
async function complete(id: string) {
  const asked: Question[] = [];
  for (let i = 0; i < 60; i++) {
    const { s, q } = await current(id);
    if (s.status !== 'active') break;
    if (q.phase === 'initial') asked.push(q);
    await answer(id);
    await advance(id);
  }
  return asked;
}
const changesOf = async (id: string, words: Word[]) =>
  sessionRecoveryChanges(
    id,
    words,
    groupAttempts(await db.attempts.toArray()),
    await readDismissals(db.metadata),
  );

describe('Recalling the Japanese (D49)', () => {
  it('retires old obligations without a fabricated answer, mastery or progress change on restore', async () => {
    const f = await library();
    const a = await twoMeanings(f.words[0]);
    const old = [
      ...missedJapanese(a, 'edge'),
      ...missedSentence(a, { id: 'sense-edge', meaning: 'edge' }),
    ];
    await db.attempts.bulkPut(old);
    await db.examples.put(sentence(a, 'edge', 'sense-edge'));
    await withSessions([a], f.settings.config);
    const before = packPreparation([a], old);
    const backup = await createBackup();
    await restoreBackup(JSON.parse(JSON.stringify(backup)));
    const state = await metricsOf(a);
    expect(difficultyReasons(a, state)).toEqual([]);
    expect(state.profiles.production.accuracy).toBe(0);
    expect(state.profiles.understanding.accuracy).toBe(0);
    expect(state.recoveryStartedAt).toBeUndefined();
    expect(await db.attempts.count()).toBe(old.length);
    expect(packPreparation([a], await db.attempts.toArray())).toEqual(before);
    await expect(startSession(f.difficult)).rejects.toThrow('No words match');
    await db.attempts.bulkPut(missedMeaning(a));
    const s = await startSession(f.difficult);
    expect(s.questions.map((q) => q.exercise)).toEqual(['ja-en-type']);
    await complete(s.id);
    expect(await changesOf(s.id, [a])).toMatchObject([
      { cleared: false, steps: [{ reason: 'meaning', status: 'progress' }] },
    ]);
  });
  it('never reads other Word building answers as Japanese recall', async () => {
    const f = await library();
    const a = await twoMeanings(f.words[0]);
    const built = (prompt: string, overrides: Partial<Attempt> = {}) =>
      past(a, {
        exercise: 'word-building',
        variant: 'word-building',
        skill: 'construction',
        result: 'correct',
        automaticResult: 'correct',
        prompt,
        ...overrides,
      });
    const history = missedJapanese(a, 'edge');
    // Earlier answers, also of earlier difficult-word practice, keep what they meant then.
    for (let i = 0; i < 4; i++)
      history.push(built('edge'), built('edge', { sessionId: `isolated-${i}` }));
    expect(wordMetrics(history).recoveryStreaks).toEqual({});
    // Another meaning, a valid other word or a matching support never count, even if marked.
    for (const other of [
      built('bridge', { variant: RECALL_VARIANT }),
      built('edge', { variant: RECALL_VARIANT, equivalent: true }),
      built('edge', { variant: RECALL_VARIANT, preparationSupport: true }),
      built('edge', { variant: RECALL_VARIANT, phase: 'corrective' }),
    ])
      expect(wordMetrics([...history, other]).recoveryStreaks).toEqual({});
    // Ordinary practice of the same word records construction only.
    await db.attempts.bulkPut(history);
    const s = await startSession({
      ...f.settings.config,
      adaptive: false,
      exercises: ['word-building'],
      wordIds: [a.id],
      count: 3,
    });
    await complete(s.id);
    const own = await db.attempts.where('sessionId').equals(s.id).toArray();
    expect(own.every((x) => x.variant === 'word-building')).toBe(true);
    expect(await streak(a, 'production')).toBeUndefined();
  });

  it('leaves building words, other weaknesses and manual marks to their own evidence', async () => {
    const f = await library();
    const [a, b, c] = f.words;
    const mark = { enabled: true, markedAt: new Date(NOW - 1000).toISOString() };
    await db.words.update(a.id, { manuallyDifficult: true, difficultyRecovery: mark });
    await db.words.update(b.id, { manuallyDifficult: true });
    await db.attempts.bulkPut([
      ...missedJapanese(a),
      ...missedJapanese(b),
      ...missedJapanese(c),
      ...missedMeaning(c),
    ]);
    const s = await startSession({ ...f.difficult, exercises: ['word-building'] });
    await complete(s.id);
    for (const word of [a, b, c]) {
      expect((await metricsOf(word)).weakSkills.production).toBe(false);
      expect(effectiveDifficulty((await db.words.get(word.id))!, await metricsOf(word))).toBe(true);
    }
    const marked = (await db.words.get(a.id))!;
    expect(manualRecoveryStreak(marked, await metricsOf(a))).toBe(0);
    expect(manualDifficulty((await db.words.get(b.id))!, await metricsOf(b))).toBe(true);
    expect(await streak(c, 'meaning')).toBe(0);
    // The other weakness is practiced next and clears the word.
    for (let i = 0; i < 3; i++) await complete((await startSession(f.difficult)).id);
    expect(effectiveDifficulty(c, await metricsOf(c))).toBe(false);
  });

  it('never schedules a missed sense or other sense, even in a restricted setup', async () => {
    const f = await library();
    const a = await twoMeanings(f.words[0]);
    await db.examples.bulkPut([
      sentence(a, 'a', 'sense-bridge'),
      sentence(a, 'b', 'sense-edge'),
      sentence(a, 'legacy', undefined, ['edge']),
    ]);
    await db.attempts.bulkPut([
      ...missedSentence(a, { meaning: 'edge' }),
      ...missedJapanese(a),
      ...missedMeaning(a),
    ]);
    for (const exercises of [
      ['context-meaning'],
      ['ja-en-type'],
      ['en-ja-type', 'ja-en-type'],
    ] as Config['exercises'][]) {
      const s = await startSession({ ...f.difficult, exercises });
      expect(s.questions.map((q) => q.exercise)).toEqual(['ja-en-type']);
      await finishSession(s.id);
    }
    expect((await metricsOf(a)).recoveryStreaks).toEqual({ meaning: 0 });
  });
  it('sets aside the past only: new misses count again, a cleared mark stays cleared', () => {
    const word = guidedFixture(1, false).words[0];
    const run = [0, 1, 2].map(() =>
      past(word, { exercise: 'context-meaning', skill: 'understanding', result: 'correct' }),
    );
    const history = [...run, ...missedSentence(word, { meaning: 'x' })];
    const at = new Date(NOW).toISOString();
    const later = missedSentence(word, { meaning: 'x' }).map((x, i) => ({
      ...x,
      timestamp: new Date(NOW + 1000 * (i + 1)).toISOString(),
    }));
    const state = (attempts: Attempt[]) =>
      metricsByWord(
        attempts,
        parseDismissals([{ key: dismissalKey(word.id, 'understanding'), value: at }]),
      ).get(word.id)!;
    expect(wordMetrics(history).weakSkills.understanding).toBe(false);
    expect(state(history).weak).toBe(false);
    expect(state(history).recoveryStartedAt).toBe(run[0].timestamp);
    expect(state([...history, later[0]]).weak).toBe(false);
    expect(state([...history, ...later]).weak).toBe(false);
  });

  it('ignores malformed rows', () => {
    const at = new Date(NOW).toISOString();
    const rows = ['nonsense', '["w"]', '["w","unknown"]', '[1,"recall"]'].map((key) => ({
      key: `difficulty-dismissed:${key}`,
      value: at,
    }));
    const invalid = { key: dismissalKey('w', 'recall'), value: 'yesterday' };
    expect(parseDismissals([...rows, invalid]).size).toBe(0);
  });
});

it('Undo and a reload keep the recovery consistent with the stored answers (D49)', async () => {
  const f = await library();
  const [a] = f.words;
  await db.attempts.bulkPut([...missedJapanese(a), ...missedMeaning(a)]);
  await complete((await startSession(f.difficult)).id);
  const s = await startSession(f.difficult);
  await answer(s.id);
  expect(await streak(a, 'meaning')).toBe(2);
  expect(await undoAnswer('practice')).toBe(true);
  expect(await streak(a, 'meaning')).toBe(1);
  db.close();
  await db.open();
  expect(await streak(a, 'meaning')).toBe(1);
  await complete(s.id);
  await complete((await startSession(f.difficult)).id);
  expect((await metricsOf(a)).weak).toBe(false);
});
