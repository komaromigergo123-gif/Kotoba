import { beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { groupAttempts, metricsByWord } from '../analytics/metrics';
import { db } from '../db/database';
import {
  defaultConfig,
  plannedCount,
  sessionSchema,
  type Config,
  type Session,
} from '../domain/models';
import { guidedFixture } from '../guided/fixture';
import { generateQuestions, startSession, submitAnswer } from '../practice/engine';
import { undoAnswer } from '../practice/undo';
import {
  automaticExercises,
  globalDifficultConfig,
  quickPractice,
} from '../practice/quickPractice';
import { attempt } from '../test-fixtures';
import { homeActivity } from './homeActivity';

// v0.17.1 (issue #23): Home names the activity, ten questions by default, the results' baseline.
const packId = 'guided-pack';
const f = guidedFixture(15, false);
const at = (minute: number) => new Date(Date.UTC(2026, 11, 22, 10, minute)).toISOString();
const session = (id: string, config: Partial<Config>, extra: Partial<Session> = {}): Session => ({
  id,
  config: { ...defaultConfig, ...config },
  seed: 1,
  questions: [],
  index: 0,
  resolved: [],
  hintedQuestionIds: [],
  planned: 12,
  status: 'completed',
  startedAt: at(0),
  endedAt: at(5),
  ...extra,
});
const answers = (sessionId: string, count: number) =>
  f.words.slice(0, count).map((word, i) =>
    attempt(i, {
      id: `${sessionId}-${i}`,
      sessionId,
      vocabularyId: word.id,
      questionId: `q${i}`,
      phase: 'initial',
      result: 'correct',
      timestamp: at(1),
    }),
  );
const home = (current: Session, count: number, config = defaultConfig) => {
  const attempts = answers(current.id, count);
  return homeActivity({
    words: f.words,
    packs: f.packs,
    examples: [],
    sessions: [current],
    attempts,
    attemptsByWord: groupAttempts(attempts),
    attemptsBySession: new Map([[current.id, attempts]]),
    metrics: metricsByWord(attempts),
    journeys: [],
    config,
  });
};

describe('Continue learning leads with the activity (issue #23, 1)', () => {
  const active = { status: 'active', endedAt: undefined } as const;
  it('shows Difficult words over All vocabulary with 5 of 12', () => {
    expect(home(session('isolated-1', {}, active), 5)).toMatchObject({
      kind: 'ongoing',
      type: 'Difficult words',
      titledByPack: false,
      scope: 'All vocabulary',
      answered: 5,
      planned: 12,
      action: 'Resume practice',
    });
  });
  it('leads with Difficult words over a pack too, without that pack’s own status', () => {
    const difficult: Partial<Config> = { packIds: [packId], packActivity: 'difficult' };
    const scope = f.packs.find(({ id }) => id === packId)!.name;
    expect(home(session('isolated-2', difficult, active), 2)).toMatchObject({
      type: 'Difficult words',
      titledByPack: false,
      scope,
      stage: undefined,
    });
    expect(home(session('isolated-3', difficult), 7)).toMatchObject({
      kind: 'last',
      titledByPack: false,
      summary: { type: 'Difficult words', scope },
    });
  });
  it('tells Quick from Custom practice, also for sessions saved before the activity was', () => {
    const quick = quickPractice(defaultConfig);
    const type = (activity: ReturnType<typeof home>) =>
      activity.kind === 'last' ? activity.summary.type : undefined;
    expect(type(home(session('a', { count: 3 }, { activity: 'quick' }), 2))).toBe('Quick practice');
    expect(type(home(session('b', quick, { activity: 'custom' }), 2))).toBe('Custom practice');
    expect(type(home(session('c', quick), 2))).toBe('Quick practice');
    expect(type(home(session('d', { ...quick, count: 33 }), 2))).toBe('Custom practice');
    expect(type(home(session('e', { wordIds: [f.words[0].id] }), 1))).toBe('Practice');
  });
  it('keeps a pack’s name for its own practice', () => {
    expect(
      home(session('p', { packIds: [packId], packActivity: 'practice' }, active), 1),
    ).toMatchObject({ type: 'Pack practice', titledByPack: true });
  });
});

describe('Quick practice default (issue #23, 2)', () => {
  const installed = { ...defaultConfig, count: 12 };
  it('plans ten scored questions and reads an untouched former default as ten', () => {
    expect(defaultConfig.count).toBe(10);
    expect(quickPractice(defaultConfig).count).toBe(10);
    expect(quickPractice(installed).count).toBe(10);
    // Rows installed before later fields existed.
    const { retrieval: _retrieval, mixedNew: _mixedNew, ...older } = installed;
    expect(quickPractice(older).count).toBe(10);
    expect(installed.count).toBe(12);
    for (const words of [f.words, f.words.slice(0, 6)]) {
      const questions = generateQuestions(words, quickPractice(installed), 5);
      expect(plannedCount(questions)).toBe(10);
    }
  });
  it('keeps any 12 the learner may have chosen, with everything else saved', () => {
    const matching = { ...installed, exercises: ['matching' as const] };
    expect(quickPractice(matching)).toMatchObject({ count: 12, exercises: ['matching'] });
    expect(quickPractice(automaticExercises(installed)).count).toBe(12);
    expect(quickPractice({ ...installed, packIds: [packId] }).count).toBe(12);
    expect(quickPractice({ ...installed, count: 30 }).count).toBe(30);
    const board = generateQuestions(f.words, { ...matching, count: 10 }, 2);
    expect(plannedCount(board)).toBe(10);
  });
});

describe('Difficult words since the session began (issue #23, 9)', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await db.words.bulkPut(
      f.words.map((word, i) => ({ ...word, manuallyDifficult: i < 4, archived: i === 3 })),
    );
    await db.packs.bulkPut(f.packs);
    await db.settings.put(f.settings);
  });
  it('records the eligible count of the scope once, and Undo keeps it', async () => {
    const started = await startSession(globalDifficultConfig(defaultConfig));
    expect(started.difficultAtStart).toBe(3);
    expect(started.activity).toBeUndefined();
    const q = started.questions[0];
    await submitAnswer(started.id, q.targets[0].id, 'wrong', { hint: false, durationMs: 1 });
    await undoAnswer('practice');
    const saved = (await db.sessions.get(started.id))!;
    expect(saved.difficultAtStart).toBe(3);
    expect(sessionSchema.parse(saved).difficultAtStart).toBe(3);
    const { difficultAtStart: _, ...earlier } = saved;
    expect(sessionSchema.parse(earlier).difficultAtStart).toBeUndefined();
  });
  it('uses the session’s own packs and remembers the activity', async () => {
    const custom = await startSession(
      { ...quickPractice(defaultConfig), packIds: [packId] },
      false,
      undefined,
      undefined,
      'custom',
    );
    expect(custom.activity).toBe('custom');
    const own = f.words.filter((word, i) => i < 3 && word.packIds.includes(packId)).length;
    expect(custom.difficultAtStart).toBe(own);
  });
});
