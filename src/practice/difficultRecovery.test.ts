import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/database';
import { guidedFixture } from '../guided/fixture';
import {
  effectiveDifficulty,
  groupAttempts,
  manualDifficulty,
  manualRecoveryStreak,
  wordMetrics,
} from '../analytics/metrics';
import { sessionRecoveryChanges } from '../progression/sessionRecovery';
import { attempt } from '../test-fixtures';
import { registry, seeded } from './exercises';
import { acceptManually, advance, startSession, submitAnswer } from './engine';
import { undoAnswer } from './undo';
import { globalDifficultConfig } from './quickPractice';
import {
  scoredTargets,
  sessionSchema,
  type Attempt,
  type Example,
  type ExerciseId,
  type Session,
  type Skill,
  type Word,
} from '../domain/models';

// Issue #24: every scored first answer of difficult-word practice can advance a recoverable
// difficulty. Synthetic data only; the clock is fixed so evidence has one order.
const NOW = Date.UTC(2026, 5, 1);
let clock = NOW;
const tick = () => vi.setSystemTime((clock += 1000));
beforeEach(async () => {
  await db.delete();
  await db.open();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime((clock = NOW));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const exerciseOf: Partial<Record<Skill, ExerciseId>> = {
  recognition: 'ja-en-choice',
  meaning: 'ja-en-type',
  reading: 'reading',
  construction: 'word-building',
  contextual: 'sentence-completion',
  production: 'en-ja-type',
  understanding: 'context-meaning',
};
let serial = 0;
/** Recorded answers in one skill, before the practice (day 0 unless given). */
const answers = (word: Word, skill: Skill, results: boolean[], day = 0): Attempt[] =>
  results.map((correct) => {
    const n = serial++;
    return attempt(n, {
      id: `history-${n}`,
      sessionId: `history-${n}`,
      questionId: `history-${n}`,
      vocabularyId: word.id,
      exercise: exerciseOf[skill],
      variant: exerciseOf[skill],
      skill,
      prompt: word.japanese,
      expected: word.meanings,
      phase: 'initial',
      result: correct ? 'correct' : 'incorrect',
      automaticResult: correct ? 'correct' : 'incorrect',
      timestamp: new Date(NOW - 86_400_000 * (10 - day) + n * 1000).toISOString(),
    });
  });
const weak = (word: Word, ...skills: Skill[]) =>
  skills.flatMap((skill) => answers(word, skill, [false, false]));
const sentence = (word: Word): Example => ({
  id: `sentence-${word.id}`,
  japanese: `${word.japanese}です。`,
  translation: `It is ${word.meanings[0]}.`,
  vocabularyIds: [word.id],
  targetVocabularyId: word.id,
  targetSurface: word.japanese,
  segments: [
    { text: word.japanese, blank: true, acceptedAnswers: [word.japanese] },
    { text: 'です。', blank: false, acceptedAnswers: [] },
  ],
});
async function library(size = 12) {
  const f = guidedFixture(size, false);
  await db.words.bulkPut(f.words);
  await db.packs.bulkPut(f.packs);
  await db.settings.put(f.settings);
  return f;
}
const historyOf = (id: string) => db.attempts.where('vocabularyId').equals(id).toArray();
const metricsOf = async (word: Word) => wordMetrics(await historyOf(word.id));

type Traced = { word: string; exercise: ExerciseId; advanced: boolean };
/** Answers like a learner and records, for each first answer, whether any difficulty moved. */
async function practice(
  sessionId: string,
  { correct = () => true, limit = 200 }: { correct?: (n: number) => boolean; limit?: number } = {},
) {
  const trace: Traced[] = [];
  let n = 0;
  for (let i = 0; i < limit; i++) {
    const s = (await db.sessions.get(sessionId))!;
    if (s.status !== 'active') break;
    if (s.feedback) {
      await advance(s.id, s.feedback.id);
      continue;
    }
    const q = s.questions[s.index];
    const target = q.targets.find((word) => !s.resolved.includes(word.id))!;
    const before = await metricsOf(target);
    const right = correct(n++);
    if (q.exercise === 'mental') await db.sessions.update(s.id, { mentalRevealedIds: [q.id] });
    tick();
    const saved = await submitAnswer(
      s.id,
      target.id,
      right
        ? q.choices.length
          ? target.id
          : q.expected[0]
        : (q.choices.find((c) => c.id !== target.id)?.id ?? 'wrong'),
      {
        hint: false,
        durationMs: 100,
        assessment: q.exercise === 'mental' ? (right ? 'knew' : 'did-not-know') : undefined,
        questionId: q.id,
        revision: s.revision ?? 0,
      },
    );
    if (saved!.phase !== 'initial' || saved!.preparationSupport) continue;
    const word = (await db.words.get(target.id))!;
    const after = await metricsOf(target);
    const skills = Object.entries(before.recoveryStreaks) as [Skill, number][];
    const manual = manualRecoveryStreak(word, before);
    trace.push({
      word: target.id,
      exercise: q.exercise,
      advanced:
        skills.some(
          ([skill, streak]) => !after.weakSkills[skill] || after.recoveryStreaks[skill]! > streak,
        ) ||
        (manual !== undefined &&
          (!manualDifficulty(word, after) || manualRecoveryStreak(word, after)! > manual)),
    });
  }
  return trace;
}

async function mixedDifficulties() {
  const f = await library();
  const [a, b, c, d, e, g] = f.words;
  await db.examples.put(sentence(a));
  await db.attempts.bulkPut([
    ...weak(a, 'contextual'),
    ...weak(b, 'meaning', 'construction'),
    ...weak(c, 'recognition'),
    ...weak(d, 'meaning'),
    ...weak(e, 'construction'),
    // Retired exercises only: nothing in Kotoba practices this skill any more.
    ...weak(g, 'production'),
    ...weak(f.words[6], 'reading'),
    ...weak(f.words[7], 'meaning'),
  ]);
  return f;
}

describe('ten correct answers in difficult-word practice (issue #24)', () => {
  it('each advances a recoverable difficulty, and results account for every one', async () => {
    const f = await mixedDifficulties();
    const baseline = await db.attempts.toArray();
    let wasted = 0;
    for (let seed = 1; seed <= 12; seed++) {
      await db.sessions.clear();
      await db.attempts.clear();
      await db.attempts.bulkPut(baseline);
      vi.spyOn(Math, 'random').mockReturnValue(seed / 13);
      const s = await startSession(globalDifficultConfig(f.settings.config));
      const trace = await practice(s.id);
      wasted += trace.filter(({ advanced }) => !advanced).length;
      expect(trace).toHaveLength(10);
      const attempts = await db.attempts.toArray();
      const changes = sessionRecoveryChanges(s.id, f.words, groupAttempts(attempts));
      const steps = changes.flatMap((change) => change.steps);
      const earned = steps.reduce(
        (n, step) => n + (step.status === 'recovered' ? 3 : step.after) - step.before,
        0,
      );
      expect.soft(earned).toBe(trace.length);
    }
    expect(wasted).toBe(0);
  });

  it('stored attempts, streaks, queue and results agree when skills recover on the way', async () => {
    const f = await library();
    const [a, b] = f.words;
    // One answer from recovery in reading, two from recovery in meaning, building untouched.
    await db.attempts.bulkPut([
      ...weak(a, 'reading', 'construction'),
      ...answers(a, 'reading', [true, true], 1),
      ...weak(b, 'meaning'),
      ...answers(b, 'meaning', [true], 1),
    ]);
    const s = await startSession(globalDifficultConfig(f.settings.config));
    const trace = await practice(s.id);
    // Three distinct tasks this session, then two and one.
    expect(trace).toHaveLength(3);
    expect(trace.every(({ advanced }) => advanced)).toBe(true);
    const done = (await db.sessions.get(s.id))!;
    expect(done).toMatchObject({ status: 'completed', recovery: 'targeted', planned: 3 });
    expect(await db.attempts.where('sessionId').equals(s.id).count()).toBe(3);
    const changes = sessionRecoveryChanges(
      s.id,
      f.words,
      groupAttempts(await db.attempts.toArray()),
    );
    expect(changes.map(({ cleared }) => cleared)).toEqual([false, false]);
    for (const n of [2, 1])
      expect(await practice((await startSession(s.config)).id)).toHaveLength(n);
    for (const word of [a, b]) expect((await metricsOf(word)).weak).toBe(false);
    expect(new Set((await db.sessions.get(s.id))!.difficultyChanges)).toEqual(new Set(changes));
    expect(changes.flatMap(({ steps }) => steps.map(({ reason }) => reason)).sort()).toEqual([
      'construction',
      'meaning',
      'reading',
    ]);
  });

  it('a skill that recovers leaves the queue while the word stays for its other skill', async () => {
    const f = await library();
    const [a] = f.words;
    await db.attempts.bulkPut([
      ...weak(a, 'meaning', 'reading'),
      ...answers(a, 'meaning', [true, true], 1),
    ]);
    const s = await startSession(globalDifficultConfig(f.settings.config));
    // Ask meaning first: its one missing answer recovers it.
    const at = s.questions.findIndex((q) => q.exercise === 'ja-en-type');
    const reordered = [s.questions[at], ...s.questions.filter((_, i) => i !== at)];
    await db.sessions.update(s.id, { questions: reordered });
    await practice(s.id, { limit: 2 });
    const next = (await db.sessions.get(s.id))!;
    expect(next.index).toBe(1);
    expect(next.planned).toBe(2);
    expect(new Set(next.questions.slice(1).map((q) => q.exercise))).toEqual(new Set(['reading']));
    expect(effectiveDifficulty(a, await metricsOf(a))).toBe(true);
  });
});

describe('three qualifying answers in a row (issue #24)', () => {
  const only = (f: Awaited<ReturnType<typeof library>>, ...exercises: ExerciseId[]) => ({
    ...globalDifficultConfig(f.settings.config),
    exercises,
  });
  it('recover a skill across sessions; a miss, a reveal or help never counts', async () => {
    const f = await library();
    const [a] = f.words;
    await db.attempts.bulkPut(weak(a, 'meaning'));
    const streak = async () => (await metricsOf(a)).recoveryStreaks.meaning;
    const answer = async (kind: 'right' | 'wrong' | 'revealed' | 'hint') => {
      const s = await startSession(only(f, 'ja-en-type'));
      tick();
      await submitAnswer(
        s.id,
        a.id,
        kind === 'wrong' ? 'wrong' : kind === 'revealed' ? '' : s.questions[0].expected[0],
        {
          hint: kind === 'hint',
          durationMs: 1,
          result: kind === 'revealed' ? 'revealed' : undefined,
        },
      );
      await db.sessions.update(s.id, { status: 'completed' });
    };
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
      await answer(kind);
      expect([kind, await streak()]).toEqual([kind, expected]);
    }
    expect(effectiveDifficulty(a, await metricsOf(a))).toBe(false);
  });

  it('retries repeat the miss without advancing; accepting an answer counts; Undo restores the plan', async () => {
    const f = await library();
    const [a] = f.words;
    await db.attempts.bulkPut([...weak(a, 'meaning'), ...answers(a, 'meaning', [true, true], 1)]);
    const s = await startSession(only(f, 'ja-en-type'));
    const extra = f.words[1];
    await db.attempts.bulkPut(weak(extra, 'meaning'));
    s.questions.push({
      ...registry['ja-en-type'].generate(extra, f.words, seeded(1), s.config, 1),
      phase: 'initial',
    });
    s.planned = 2;
    await db.sessions.put(s);
    const planned = s.questions;
    tick();
    await submitAnswer(s.id, a.id, 'nearly', { hint: false, durationMs: 1 });
    expect((await metricsOf(a)).recoveryStreaks.meaning).toBe(0);
    expect((await db.sessions.get(s.id))!.questions).toHaveLength(3);
    await acceptManually(s.id);
    // The learner's correction is the third success in a row.
    expect((await metricsOf(a)).weakSkills.meaning).toBe(false);
    expect((await db.sessions.get(s.id))!.questions).toHaveLength(2);
    expect(await undoAnswer('practice')).toBe(true);
    expect((await metricsOf(a)).recoveryStreaks.meaning).toBe(2);
    expect((await db.sessions.get(s.id))!.questions).toEqual(planned);
    // Missed first, then corrected by its retry: the retry itself is never evidence.
    const trace = await practice(s.id, { correct: (n) => n > 0 });
    expect(trace.map(({ advanced }) => advanced)).toEqual([false, true]);
    const own = await db.attempts.where('sessionId').equals(s.id).toArray();
    expect(own.filter(({ phase }) => phase === 'corrective').length).toBe(1);
    expect((await metricsOf(a)).recoveryStreaks.meaning).toBe(0);
  });

  it('typed answers recover recognition when the setup leaves recognition out', async () => {
    const f = await library();
    const [a] = f.words;
    await db.attempts.bulkPut(weak(a, 'recognition'));
    const s = await startSession(only(f, 'ja-en-type', 'mental'));
    expect(s.recovery).toBe('targeted');
    expect(new Set(s.questions.map((q) => q.exercise))).toEqual(new Set(['ja-en-type']));
    for (let i = 0; i < 3; i++)
      expect(
        (await practice(i ? (await startSession(s.config)).id : s.id)).map(
          ({ advanced }) => advanced,
        ),
      ).toEqual([true]);
    expect((await metricsOf(a)).weak).toBe(false);
    expect((await db.sessions.get(s.id))!.status).toBe('completed');
  });
});

describe('what cannot recover is never filled in silently (issue #24)', () => {
  it('scores only recognition words on a matching board; the others are support', async () => {
    const f = await library();
    const [a, b, ...others] = f.words.slice(0, 6);
    await db.attempts.bulkPut([
      ...weak(a, 'recognition'),
      ...weak(b, 'recognition'),
      ...others.flatMap((word) => weak(word, 'meaning')),
    ]);
    const s = await startSession({
      ...globalDifficultConfig(f.settings.config),
      exercises: ['matching'],
    });
    const boards = s.questions.filter((q) => q.exercise === 'matching');
    expect(boards[0].targets.length).toBeGreaterThan(2);
    for (const q of s.questions)
      expect(scoredTargets(q).every(({ id }) => id === a.id || id === b.id)).toBe(true);
    const trace = await practice(s.id);
    expect(trace.every(({ advanced }) => advanced)).toBe(true);
    expect(trace).toHaveLength(2);
    for (let i = 0; i < 2; i++) await practice((await startSession(s.config)).id);
    for (const word of [a, b]) expect((await metricsOf(word)).weak).toBe(false);
    for (const word of others) expect((await metricsOf(word)).recoveryStreaks.meaning).toBe(0);
  });

  it('a skill without an eligible or current exercise waits, and is not replaced', async () => {
    const f = await library();
    const [a, b, c] = f.words;
    await db.attempts.bulkPut([
      ...weak(a, 'contextual'), // no sentence
      ...weak(b, 'production', 'understanding'), // retired exercises
      ...weak(c, 'meaning'),
    ]);
    const s = await startSession(globalDifficultConfig(f.settings.config));
    expect(s.recovery).toBe('targeted');
    expect(new Set(s.questions.flatMap(scoredTargets).map(({ id }) => id))).toEqual(
      new Set([c.id]),
    );
    for (let i = 0; i < 3; i++)
      expect(await practice(i ? (await startSession(s.config)).id : s.id)).toHaveLength(1);
    expect(effectiveDifficulty(a, await metricsOf(a))).toBe(true);
    expect(effectiveDifficulty(b, await metricsOf(b))).toBe(false);
    // Nothing recoverable is left: the next one says that it only practices, and ends.
    const again = await startSession(globalDifficultConfig(f.settings.config));
    expect(again.recovery).toBe('practice');
    const tasks = await practice(again.id);
    expect(tasks.length).toBeGreaterThan(0);
    expect(new Set(tasks.map((x) => x.exercise)).size).toBe(tasks.length);
    expect((await db.sessions.get(again.id))!.status).toBe('completed');
  });

  it('a mark kept until removed gives way to recoverable words and is practiced alone', async () => {
    const f = await library();
    const [a, b] = f.words;
    await db.words.update(a.id, { manuallyDifficult: true });
    await db.words.update(b.id, {
      manuallyDifficult: true,
      difficultyRecovery: { enabled: true, markedAt: new Date(NOW).toISOString() },
    });
    const s = await startSession(globalDifficultConfig(f.settings.config));
    expect(s.questions.flatMap(scoredTargets).every(({ id }) => id === b.id)).toBe(true);
    const trace = await practice(s.id);
    for (let i = 0; i < 2; i++) trace.push(...(await practice((await startSession(s.config)).id)));
    expect(trace.map(({ advanced }) => advanced)).toEqual([true, true, true]);
    expect(manualDifficulty((await db.words.get(b.id))!, await metricsOf(b))).toBe(false);
    const again = await startSession(globalDifficultConfig(f.settings.config));
    expect(again.recovery).toBe('practice');
    expect(new Set(again.questions.map((q) => q.exercise)).size).toBe(again.planned);
    await practice(again.id);
    expect(manualDifficulty((await db.words.get(a.id))!, await metricsOf(a))).toBe(true);
  });
});

describe('sessions saved by an earlier or older version (issue #24)', () => {
  it('leave their unrelated questions at the next one and keep every recorded answer', async () => {
    const f = await library();
    const [a, b] = f.words;
    await db.attempts.bulkPut([...weak(a, 'reading'), ...weak(b, 'meaning')]);
    const s = await startSession(globalDifficultConfig(f.settings.config));
    const unrelated = [a, b, a, b].map((word, i) => ({
      ...registry['word-building'].generate(word, f.words, () => 0.5, s.config, 1),
      id: `unrelated-${i}`,
      phase: 'initial' as const,
    }));
    const { recovery: _, ...older } = { ...s, questions: unrelated, planned: 4 };
    await db.sessions.put(older as Session);
    await practice(s.id, { limit: 2 });
    const next = (await db.sessions.get(s.id))!;
    expect(next.recovery).toBe('targeted');
    expect(next.questions[0].id).toBe('unrelated-0');
    expect(next.planned).toBe(3);
    for (const q of next.questions.slice(1))
      expect(q.exercise).toBe(q.targets[0].id === a.id ? 'reading' : 'ja-en-type');
    expect(await db.attempts.where('sessionId').equals(s.id).count()).toBe(1);
    // The field survives backup and synchronization, and its loss only repeats this step.
    expect(sessionSchema.parse(next).recovery).toBe('targeted');
    await db.sessions.put({ ...next, recovery: undefined });
    expect((await practice(s.id)).every(({ advanced }) => advanced)).toBe(true);
  });
});

it('records a second wrong form once, then rotates the sentence without advancing the streak', async () => {
  const f = await library();
  const w = { ...f.words[0], japanese: '急ぐ', reading: 'いそぐ', meanings: ['hurry'] };
  await db.words.put(w);
  await db.examples.bulkPut(
    ['昨日', '今日'].map((prefix) => ({
      ...sentence(w),
      id: prefix,
      japanese: prefix + '急いだ。',
      targetSurface: '急いだ',
      segments: [
        { text: prefix, blank: false, acceptedAnswers: [] },
        { text: '急いだ', blank: true, acceptedAnswers: ['急いだ', '急ぐ'] },
        { text: '。', blank: false, acceptedAnswers: [] },
      ],
    })),
  );
  await db.attempts.bulkPut(answers(w, 'contextual', [false, false, true]));
  const config = globalDifficultConfig(f.settings.config);
  const first = await startSession(config);
  expect(first.questions).toHaveLength(1);
  const submit = () => submitAnswer(first.id, w.id, '急ぐ', { hint: false, durationMs: 100 });
  await submit();
  expect(await historyOf(w.id)).toHaveLength(3);
  expect((await metricsOf(w)).recoveryStreaks.contextual).toBe(1);
  tick();
  expect(await submit()).toMatchObject({ result: 'incorrect', hint: true, phase: 'initial' });
  await advance(first.id);
  expect((await metricsOf(w)).recoveryStreaks.contextual).toBe(0);
  const next = await startSession(config);
  expect(next.questions[0].example!.id).not.toEqual(first.questions[0].example!.id);
  expect(next.questions[0].phase).toBe('initial');
});

/**
 * An independent account of the recovery rules, written from PRODUCT_SPEC.md rather than from the
 * metrics: it follows every answer of whole synthetic sessions and must agree after each one.
 */
class Ledger {
  private skills = new Map<string, { streak: number; recent: boolean[]; missed: ExerciseId[] }>();
  weak = new Set<string>();
  constructor(start: [Word, Skill][]) {
    for (const [word, skill] of start) {
      this.weak.add(`${word.id}:${skill}`);
      this.skills.set(`${word.id}:${skill}`, {
        streak: 0,
        recent: [true, true],
        missed: [exerciseOf[skill]!, exerciseOf[skill]!],
      });
    }
  }
  copy() {
    const copy = new Ledger([]);
    copy.weak = new Set(this.weak);
    copy.skills = structuredClone(this.skills);
    return copy;
  }
  record(word: string, exercise: ExerciseId, skill: Skill, correct: boolean) {
    this.observe(`${word}:${skill}`, exercise, correct);
    const recognition = this.skills.get(`${word}:recognition`);
    if (!correct || skill === 'recognition' || !this.weak.has(`${word}:recognition`)) return;
    // A harder answer covers recognition only for what was actually missed.
    const covers: Partial<Record<ExerciseId, ExerciseId[]>> = {
      'ja-en-type': ['matching', 'ja-en-choice'],
      'word-building': ['en-ja-choice'],
    };
    if (recognition!.missed.every((id) => covers[exercise]?.includes(id)))
      this.observe(`${word}:recognition`, exercise, true);
  }
  private observe(key: string, exercise: ExerciseId, correct: boolean) {
    const state = this.skills.get(key) ?? { streak: 0, recent: [], missed: [] };
    this.skills.set(key, state);
    state.recent = [...state.recent, !correct].slice(-5);
    state.streak = correct ? state.streak + 1 : 0;
    if (!correct) state.missed = [...state.missed, exercise].slice(-5);
    if (state.streak >= 3) {
      this.weak.delete(key);
      Object.assign(state, { recent: [], missed: [], streak: 2 });
    } else if (state.recent.filter(Boolean).length >= 2) this.weak.add(key);
  }
  streaks(word: string) {
    return Object.fromEntries(
      [...this.weak]
        .filter((key) => key.startsWith(`${word}:`))
        .map((key) => [key.slice(word.length + 1), this.skills.get(key)!.streak]),
    );
  }
}

describe('whole sessions against an independent account of the rules (v0.17.6)', () => {
  it.each([1, 2, 3, 4])('agrees after every answer, retry, reveal and Undo (%i)', async (seed) => {
    const f = await library();
    const start: [Word, Skill][] = [
      [f.words[0], 'recognition'],
      [f.words[0], 'meaning'],
      [f.words[1], 'meaning'],
      [f.words[1], 'construction'],
      [f.words[2], 'reading'],
      [f.words[3], 'construction'],
      [f.words[4], 'recognition'],
      [f.words[5], 'contextual'],
      [f.words[5], 'reading'],
    ];
    await db.examples.put(sentence(f.words[5]));
    await db.attempts.bulkPut(start.flatMap(([word, skill]) => weak(word, skill)));
    const random = seeded(seed);
    vi.spyOn(Math, 'random').mockImplementation(random);
    let ledger = new Ledger(start);
    const packs = JSON.stringify(await db.packLearning.toArray());
    let [scoredAnswers, retries, undone, sessions] = [0, 0, 0, 0];
    while (ledger.weak.size && sessions < 40) {
      const before = ledger.copy();
      const session = await startSession(globalDifficultConfig(f.settings.config));
      sessions++;
      expect(session.recovery).toBe('targeted');
      const ownFirst = new Set<string>();
      for (let i = 0; i < 200; i++) {
        const s = (await db.sessions.get(session.id))!;
        if (s.status !== 'active') break;
        if (s.feedback) {
          await advance(s.id, s.feedback.id);
          continue;
        }
        const q = s.questions[s.index];
        const target = q.targets.find((word) => !s.resolved.includes(word.id))!;
        const skill = registry[q.exercise].skill;
        const first = q.phase !== 'corrective' && scoredTargets(q).some((w) => w.id === target.id);
        if (first) {
          // Every scored first question works on something still difficult, once per session.
          expect(ledger.weak.has(`${target.id}:${skill}`) || q.exercise === 'ja-en-type').toBe(
            true,
          );
          const pair = `${target.id}:${q.exercise}`;
          if (q.exercise !== 'matching') expect(ownFirst.has(pair)).toBe(false);
          ownFirst.add(pair);
        }
        const roll = random();
        const outcome = roll < 0.72 ? 'right' : roll < 0.9 ? 'wrong' : 'reveal';
        const previous = ledger.copy();
        tick();
        const saved = await submitAnswer(
          s.id,
          target.id,
          outcome === 'right'
            ? q.choices.length
              ? target.id
              : q.expected[0]
            : outcome === 'reveal'
              ? ''
              : (q.choices.find((c) => c.id !== target.id && !s.resolved.includes(c.id))?.id ??
                'wrong'),
          {
            hint: false,
            durationMs: 100,
            result: outcome === 'reveal' ? 'revealed' : undefined,
            questionId: q.id,
            revision: s.revision ?? 0,
          },
        );
        // Form guidance asks once more without recording anything; the last pair has no wrong one.
        if (!saved) continue;
        if (saved.phase === 'initial' && !saved.preparationSupport) {
          scoredAnswers++;
          ledger.record(target.id, q.exercise, skill, outcome === 'right');
        } else retries++;
        for (const word of f.words)
          expect((await metricsOf(word)).recoveryStreaks).toEqual(ledger.streaks(word.id));
        if (random() < 0.12 && (await undoAnswer('practice'))) {
          undone++;
          ledger = previous;
          if (first) ownFirst.delete(`${target.id}:${q.exercise}`);
          expect((await metricsOf(target)).recoveryStreaks).toEqual(ledger.streaks(target.id));
        }
      }
      const done = (await db.sessions.get(session.id))!;
      expect(done.status).toBe('completed');
      // The saved result names exactly the skills that recovered, and nothing else as recovered.
      const recovered = [...before.weak].filter((key) => !ledger.weak.has(key)).sort();
      expect(
        (done.difficultyChanges ?? [])
          .flatMap(({ word, steps }) =>
            steps.flatMap(({ reason, status }) =>
              status === 'recovered' ? `${word.id}:${reason}` : [],
            ),
          )
          .sort(),
      ).toEqual(recovered);
    }
    expect(ledger.weak.size).toBe(0);
    expect([scoredAnswers, retries, undone].every((count) => count > 0)).toBe(true);
    // Difficult-word practice never touches pack preparation or unlocks.
    expect(JSON.stringify(await db.packLearning.toArray())).toBe(packs);
  });
});
