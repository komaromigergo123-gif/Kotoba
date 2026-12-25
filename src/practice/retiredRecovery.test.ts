import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBackup, restoreBackup } from '../backup/snapshot';
import {
  effectiveDifficulty,
  groupAttempts,
  manualDifficulty,
  manualRecoveryStreak,
  metricsByWord,
  RECALL_VARIANT,
  wordMetrics,
} from '../analytics/metrics';
import { db, deleteWord } from '../db/database';
import {
  type Attempt,
  type Config,
  type Example,
  type Question,
  type Session,
  type Skill,
  type Word,
} from '../domain/models';
import { guidedFixture } from '../guided/fixture';
import { difficultyReasons } from '../progression/DifficultWords';
import { dismissalKey, parseDismissals, readDismissals } from '../progression/dismissals';
import { packPreparation } from '../progression/policy';
import { sessionRecoveryChanges } from '../progression/sessionRecovery';
import { attempt } from '../test-fixtures';
import { savePracticeWord } from './editing';
import { registry, seeded } from './exercises';
import { acceptManually, advance, finishSession, startSession, submitAnswer } from './engine';
import { promptTranslation } from './exerciseMode';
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
  it('clears after three words built from the same English, then the practice ends', async () => {
    const f = await library();
    const [a] = f.words;
    await db.attempts.bulkPut(missedJapanese(a));
    const before = packPreparation(f.words, await db.attempts.toArray());
    expect(difficultyReasons(a, await metricsOf(a))).toEqual([
      { label: 'Recalling the Japanese', streak: 0 },
    ]);
    const s = await startSession(f.difficult);
    expect(s.recovery).toBe('targeted');
    const asked = await complete(s.id);
    expect(asked.map((q) => [q.exercise, q.prompt])).toEqual(
      Array(3).fill(['word-building', a.meanings[0]]),
    );
    expect((await db.sessions.get(s.id))!).toMatchObject({ status: 'completed', planned: 3 });
    expect(effectiveDifficulty(a, await metricsOf(a))).toBe(false);
    expect(await changesOf(s.id, f.words)).toMatchObject([
      { cleared: true, steps: [{ reason: 'production', status: 'recovered' }] },
    ]);
    // Difficult practice stays outside preparation and unlocks.
    const after = packPreparation(f.words, await db.attempts.toArray());
    expect([after.percent, after.ready]).toEqual([before.percent, before.ready]);
    // The answers are stored in a form every client version and backup keeps.
    await withSessions(f.words, f.settings.config);
    const backup = await createBackup();
    expect(backup.attempts.filter((x) => x.variant === RECALL_VARIANT)).toHaveLength(3);
    await restoreBackup(backup);
    expect(effectiveDifficulty(a, await metricsOf(a))).toBe(false);
  });

  it('asks for the missed meaning of the word, not another one', async () => {
    const f = await library();
    const a = await twoMeanings(f.words[0]);
    await db.attempts.bulkPut(missedJapanese(a, 'edge'));
    const s = await startSession(f.difficult);
    // The question keeps the whole word, and an unrelated edit keeps its meaning.
    expect(s.questions[0].targets[0]).toEqual(a);
    await savePracticeWord({ ...a, notes: 'edited' });
    expect((await current(s.id)).q.prompt).toBe('edge');
    const asked = await complete(s.id);
    expect(asked.map((q) => q.prompt)).toEqual(['edge', 'edge', 'edge']);
    expect((await metricsOf(a)).weak).toBe(false);
  });

  it('asks every missed meaning before it repeats one, also without sense details', async () => {
    const f = await library();
    const a: Word = { ...f.words[0], meanings: ['bridge', 'edge'] };
    await db.words.put(a);
    await db.attempts.bulkPut([...missedJapanese(a, 'edge'), ...missedJapanese(a, 'bridge')]);
    const asked = await complete((await startSession(f.difficult)).id);
    expect(asked).toHaveLength(3);
    expect(new Set(asked.map((q) => q.prompt)).size).toBe(2);
  });

  it('counts across sessions; a miss, a reveal, a retry or help never does', async () => {
    const f = await library();
    const [a] = f.words;
    await db.attempts.bulkPut(missedJapanese(a));
    for (const [kind, expected] of [
      ['right', 1],
      ['right', 2],
      ['wrong', 0],
      ['right', 1],
      ['revealed', 0],
      ['right', 1],
      ['hint', 0],
      ['right', 1],
      ['right', 2],
      ['right', undefined],
    ] as const) {
      const s = await startSession({ ...f.difficult, exercises: ['word-building'] });
      await answer(s.id, kind);
      expect([kind, await streak(a, 'production')]).toEqual([kind, expected]);
      await db.sessions.update(s.id, { status: 'completed' });
    }
    // The retry that corrects a miss is recorded, and is no evidence.
    await db.attempts.clear();
    await db.attempts.bulkPut(missedJapanese(a));
    const s = await startSession(f.difficult);
    await answer(s.id, 'wrong');
    await advance(s.id);
    const { s: next } = await current(s.id);
    await db.sessions.update(s.id, {
      index: next.questions.findIndex((q) => q.phase === 'corrective'),
    });
    expect(await answer(s.id)).toMatchObject({ phase: 'corrective', variant: 'word-building' });
    expect(await streak(a, 'production')).toBe(0);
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
    expect(wordMetrics(history).recoveryStreaks).toEqual({ production: 0 });
    // Another meaning, a valid other word or a matching support never count, even if marked.
    for (const other of [
      built('bridge', { variant: RECALL_VARIANT }),
      built('edge', { variant: RECALL_VARIANT, equivalent: true }),
      built('edge', { variant: RECALL_VARIANT, preparationSupport: true }),
      built('edge', { variant: RECALL_VARIANT, phase: 'corrective' }),
    ])
      expect(wordMetrics([...history, other]).recoveryStreaks).toEqual({ production: 0 });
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
    expect(await streak(a, 'production')).toBe(0);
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
    await complete((await startSession(f.difficult)).id);
    expect(effectiveDifficulty(c, await metricsOf(c))).toBe(false);
  });

  it('drops a planned question that no longer asks the missed meaning', async () => {
    const f = await library();
    const a = await twoMeanings(f.words[0]);
    await db.attempts.bulkPut(missedJapanese(a, 'edge'));
    const s = await startSession(f.difficult);
    const other = { ...s.questions[1], id: 'other-meaning', prompt: 'bridge' };
    await db.sessions.update(s.id, { questions: [s.questions[0], other] });
    await answer(s.id);
    await advance(s.id);
    const { s: next, q } = await current(s.id);
    expect(next.questions.some(({ id }) => id === 'other-meaning')).toBe(false);
    expect(q.prompt).toBe('edge');
  });
});

describe('Understanding sentences (D49)', () => {
  it('asks the meaning in a sentence of the same sense, without its translation', async () => {
    const f = await library();
    const a = await twoMeanings(f.words[0]);
    await db.examples.bulkPut([
      sentence(a, 'on-bridge', 'sense-bridge'),
      sentence(a, 'on-edge', 'sense-edge'),
      sentence(a, 'plain'),
    ]);
    await db.attempts.bulkPut(missedSentence(a, { id: 'sense-edge', meaning: 'edge' }));
    const s = await startSession(f.difficult);
    expect(promptTranslation(s.questions[0])).toBeUndefined();
    // Any accepted answer of that sense is right; the other meaning is not.
    await answer(s.id, 'right', 'rim');
    expect(await streak(a, 'understanding')).toBe(1);
    await advance(s.id);
    await answer(s.id, 'right', 'bridge');
    expect(await streak(a, 'understanding')).toBe(0);
    expect((await current(s.id)).s.questions.some((q) => q.phase === 'corrective')).toBe(true);
    await advance(s.id);
    const asked = await complete(s.id);
    for (const q of [...s.questions, ...asked])
      expect([q.exercise, q.example?.id]).toEqual(['context-meaning', 'on-edge']);
    expect(effectiveDifficulty(a, await metricsOf(a))).toBe(false);
  });

  it('also uses a sentence that accepts the missed English when no link was recorded', async () => {
    const f = await library();
    const [a] = f.words;
    await db.examples.put(sentence(a, 'accepts', undefined, [a.meanings[0]]));
    await db.attempts.bulkPut(missedSentence(a, { meaning: a.meanings[0] }));
    const s = await startSession(f.difficult);
    await answer(s.id, 'right', 'nearly');
    await acceptManually(s.id);
    expect(await streak(a, 'understanding')).toBe(1);
    await complete(s.id);
    expect((await metricsOf(a)).weak).toBe(false);
  });

  it('is never cleared by the meaning alone, and says when no sentence can test it', async () => {
    const f = await library();
    const a = await twoMeanings(f.words[0]);
    await db.examples.bulkPut([sentence(a, 'on-bridge', 'sense-bridge'), sentence(a, 'plain')]);
    await db.attempts.bulkPut([
      ...missedSentence(a, { id: 'sense-edge', meaning: 'edge' }),
      ...missedMeaning(a),
    ]);
    const examples = await db.examples.toArray();
    expect(difficultyReasons(a, await metricsOf(a), examples)).toEqual([
      { label: 'Recalling the meaning', streak: 0 },
      {
        label: 'Understanding sentences',
        note: 'No sentence shows the meaning you missed',
        dismissible: 'understanding',
      },
    ]);
    const s = await startSession(f.difficult);
    const asked = await complete(s.id);
    expect(asked.map((q) => q.exercise)).toEqual(Array(3).fill('ja-en-type'));
    expect(await streak(a, 'understanding')).toBe(0);
    // Nothing recoverable is left: the next practice says so and asks no sentence question.
    const again = await startSession(f.difficult);
    expect(again.recovery).toBe('practice');
    expect(again.questions.some((q) => q.exercise === 'context-meaning')).toBe(false);
  });

  it('is asked only for its own weakness and only where meanings are typed', async () => {
    const f = await library();
    const [a, b] = f.words;
    await db.examples.bulkPut(
      [a, b].map((word) => sentence(word, `s-${word.id}`, undefined, word.meanings)),
    );
    const mark = { enabled: true, markedAt: new Date(NOW - 86_500_000).toISOString() };
    await db.words.update(b.id, { manuallyDifficult: true, difficultyRecovery: mark });
    await db.attempts.bulkPut([
      ...missedSentence(a, { meaning: a.meanings[0] }),
      // A longer earlier run in sentences does not make a marked word ask for one.
      ...missedSentence(b, { meaning: b.meanings[0] })
        .slice(0, 1)
        .map((x) => ({ ...x, result: 'correct' as const })),
    ]);
    const used = (s: Session) =>
      s.questions.filter((q) => q.exercise === 'context-meaning').map((q) => q.targets[0].id);
    const s = await startSession(f.difficult);
    expect(new Set(used(s))).toEqual(new Set([a.id]));
    expect((await complete(s.id)).filter((q) => q.targets[0].id === b.id)).toHaveLength(3);
    await db.attempts.where('sessionId').equals(s.id).delete();
    for (const config of [
      { ...f.difficult, exercises: ['word-building'] },
      { ...f.settings.config, adaptive: true, exercises: ['ja-en-type'] },
    ] as Config[]) {
      const other = await startSession(config);
      expect(used(other)).toEqual([]);
      await finishSession(other.id, 'abandoned');
    }
  });
});

describe('dismissing an obsolete reason (D49)', () => {
  const obstacle = async () => {
    const f = await library();
    const [a, b] = f.words;
    await db.words.update(a.id, { meanings: ['renamed'] });
    await db.attempts.bulkPut([
      ...missedJapanese(a),
      ...missedMeaning(a),
      ...missedJapanese(b),
      past(b, { exercise: 'en-ja-type', skill: 'production', prompt: 'x', result: 'correct' }),
    ]);
    return { ...f, a: (await db.words.get(a.id))!, b };
  };
  const dismiss = (word: Word, skill: Skill) => {
    tick();
    return db.metadata.put({
      key: dismissalKey(word.id, skill),
      value: new Date(clock).toISOString(),
    });
  };

  it('names the obstacle and removes only that reason, keeping every answer', async () => {
    const { a, b, words, settings } = await obstacle();
    const attempts = await db.attempts.toArray();
    expect(difficultyReasons(a, await metricsOf(a))).toEqual([
      { label: 'Recalling the meaning', streak: 0 },
      {
        label: 'Recalling the Japanese',
        note: 'The meaning you missed is no longer on this word',
        dismissible: 'production',
      },
    ]);
    await dismiss(a, 'production');
    expect((await metricsOf(a)).recoveryStreaks).toEqual({ meaning: 0 });
    expect((await metricsOf(b)).recoveryStreaks).toEqual({ production: 1 });
    expect(await db.attempts.toArray()).toEqual(attempts);
    expect(await db.sessions.count()).toBe(0);
    await withSessions(words, settings.config);
    // Backups keep it; deleting the word forgets it.
    await restoreBackup(await createBackup());
    expect((await metricsOf(a)).weakSkills.production).toBe(false);
    await deleteWord(a.id);
    expect((await readDismissals(db.metadata)).size).toBe(0);
  });

  it('reaches every selection, and is never reported as recovered', async () => {
    const { a, b, words, difficult } = await obstacle();
    await db.attempts.where('vocabularyId').equals(b.id).delete();
    const s = await startSession({ ...difficult, count: 2 });
    expect(s.difficultAtStart).toBe(1);
    await answer(s.id);
    const earlier = await changesOf(s.id, words);
    expect(earlier[0].remaining).toContain('Recalling the Japanese');
    await dismiss(a, 'production');
    // A result keeps describing the moment it ended.
    expect(await changesOf(s.id, words)).toEqual(earlier);
    await advance(s.id);
    await answer(s.id);
    const [change] = await changesOf(s.id, words);
    expect(change.steps.map(({ reason }) => reason)).toEqual(['meaning']);
    expect(change.remaining).toEqual(['Recalling the meaning']);
    await finishSession(s.id);
    await complete((await startSession(difficult)).id);
    expect((await metricsOf(a)).weak).toBe(false);
    await expect(startSession(difficult)).rejects.toThrow('No words match');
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
    expect(wordMetrics(history).weakSkills.understanding).toBe(true);
    expect(state(history).weak).toBe(false);
    expect(state(history).recoveryStartedAt).toBe(run[0].timestamp);
    expect(state([...history, later[0]]).weak).toBe(false);
    expect(state([...history, ...later]).weak).toBe(true);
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
  await db.attempts.bulkPut(missedJapanese(a));
  const s = await startSession(f.difficult);
  await answer(s.id);
  await advance(s.id);
  await answer(s.id);
  expect(await streak(a, 'production')).toBe(2);
  expect(await undoAnswer('practice')).toBe(true);
  expect(await streak(a, 'production')).toBe(1);
  db.close();
  await db.open();
  expect(await streak(a, 'production')).toBe(1);
  await complete(s.id);
  expect((await metricsOf(a)).weak).toBe(false);
});
