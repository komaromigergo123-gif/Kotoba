import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import {
  defaultConfig,
  defaultSettings,
  scoredTargets,
  type Question,
  type Session,
  type Word,
} from '../domain/models';
import { advance, generateQuestions, submitAnswer } from '../practice/engine';
import { groupAttempts } from '../analytics/metrics';
import { skillProgress } from '../progression/skills';
import { continuePack } from './continuePack';
import { preparationConfig } from '../progression/policy';
import { guidedFixture } from './fixture';
import { guidedPreferencesSchema, type GuidedPreferences } from './models';
import { guidedConfig, planGuidedQuestions } from './policy';
import {
  rateIntroduction,
  revealIntroduction,
  saveGuidedPreferences,
  startLearning,
  syncLearning,
} from './service';
import { attempt } from '../test-fixtures';

const packId = 'guided-pack';

/** Initial (word, visible exercise) pairs that occur more than once; retries are exempt. */
function duplicates(questions: Question[]) {
  const seen = new Set<string>();
  const repeated: string[] = [];
  for (const question of questions) {
    if (question.phase === 'corrective' || question.phase === 'followup') continue;
    for (const word of scoredTargets(question)) {
      const key = `${word.id}:${question.exercise}`;
      if (seen.has(key)) repeated.push(key);
      seen.add(key);
    }
  }
  return repeated;
}

function plan(words: Word[], preferences: Partial<GuidedPreferences>, seed: number) {
  const parsed = guidedPreferencesSchema.parse(preferences);
  const config = guidedConfig(
    parsed,
    packId,
    words.map(({ id }) => id),
  );
  return planGuidedQuestions(words, [], [], [], parsed, config, seed);
}

describe('unique initial word–exercise combinations (item 6)', () => {
  const unfamiliar = guidedFixture(10, false).words.map((word) => ({
    ...word,
    familiarity: 'unfamiliar' as const,
  }));

  for (const retrieval of ['mixed', 'typed', 'mental'] as const)
    for (const objective of ['balanced', 'comprehension', 'production'] as const)
      it(`never repeats an initial exercise in guided practice (${retrieval}, ${objective})`, () => {
        for (let seed = 0; seed < 40; seed++) {
          const questions = plan(unfamiliar, { retrieval, objective }, seed);
          expect(duplicates(questions)).toEqual([]);
          // Every word still receives its first question.
          expect(new Set(questions.map((q) => q.targets[0].id)).size).toBe(10);
        }
      });

  it('treats every Mental recall direction as the same visible exercise', () => {
    for (let seed = 0; seed < 60; seed++) {
      const questions = plan(unfamiliar, { retrieval: 'mixed' }, seed);
      const mental = questions.filter((q) => q.exercise === 'mental').map((q) => q.targets[0].id);
      expect(new Set(mental).size).toBe(mental.length);
    }
    // Mental recall as the only recall form leaves no unused exercise for additional practice.
    const mentalOnly = plan(unfamiliar, { retrieval: 'mental' }, 3);
    expect(mentalOnly.every((q) => q.exercise === 'mental')).toBe(true);
    expect(mentalOnly).toHaveLength(10);
  });

  it('gives unfamiliar words distinct additional exercises and keeps the planned count', () => {
    for (let seed = 0; seed < 40; seed++) {
      const questions = plan(unfamiliar, { retrieval: 'typed' }, seed);
      // Ten initial questions plus additional practice for six unfamiliar words.
      expect(questions).toHaveLength(16);
      const extra = new Map<string, Question['exercise'][]>();
      for (const q of questions)
        extra.set(q.targets[0].id, [...(extra.get(q.targets[0].id) ?? []), q.exercise]);
      for (const exercises of extra.values())
        expect(new Set(exercises).size).toBe(exercises.length);
    }
  });

  it('finishes cleanly with a tiny pool whose only eligible exercise is used', () => {
    const [word] = guidedFixture(1, false).words;
    const single = [{ ...word, familiarity: 'unfamiliar' as const }];
    for (let seed = 0; seed < 10; seed++) {
      const questions = plan(single, { retrieval: 'typed', objective: 'comprehension' }, seed);
      expect(duplicates(questions)).toEqual([]);
      expect(questions.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('keeps ordinary pack preparation sessions free of duplicate initial exercises', () => {
    const { words, examples } = guidedFixture(12, false);
    for (const familiarity of ['unfamiliar', 'partial', 'familiar'] as const) {
      const pool = words.map((word) => ({ ...word, familiarity }));
      const config = preparationConfig(defaultConfig, packId, pool, [], examples);
      for (let seed = 0; seed < 30; seed++)
        expect(
          duplicates(generateQuestions(pool, config, seed, undefined, { attempts: [], examples })),
        ).toEqual([]);
    }
  });
});

// v0.16.2 (issue #13): a word whose Type the meaning succeeded in the previous ordinary practice
// came back as Type the meaning in the next group's practice with previous words included. The
// review exercise was drawn by confidence alone, which one success does not establish.
describe('previous words in the next group (v0.16.2)', () => {
  const { words } = guidedFixture(15, false);
  const current = words.slice(10).map((word) => ({ ...word, familiarity: 'unfamiliar' as const }));
  const previous = words.slice(0, 10);
  const success = (
    index: number,
    wordId: string,
    exercise: 'ja-en-type' | 'reading' | 'word-building',
  ) =>
    attempt(index, {
      id: `${wordId}-${exercise}`,
      sessionId: 'earlier-practice',
      vocabularyId: wordId,
      exercise,
      variant: exercise,
      skill:
        exercise === 'ja-en-type' ? 'meaning' : exercise === 'reading' ? 'reading' : 'construction',
      phase: 'initial',
      result: 'correct',
    });
  const reviewExercises = (
    attempts: ReturnType<typeof attempt>[],
    preferences: Partial<GuidedPreferences>,
    seed: number,
  ) => {
    const parsed = guidedPreferencesSchema.parse({ includePrevious: true, ...preferences });
    const config = guidedConfig(
      parsed,
      packId,
      [...previous, ...current].map(({ id }) => id),
    );
    const ids = new Set(previous.map(({ id }) => id));
    return planGuidedQuestions(current, previous, attempts, [], parsed, config, seed)
      .filter((q) => ids.has(q.targets[0].id))
      .map((q) => [q.targets[0].id, q.exercise] as const);
  };

  it('does not repeat a completed word–exercise pair while another is incomplete', () => {
    const attempts = previous.map((word, i) => success(i, word.id, 'ja-en-type'));
    let reviewed = 0;
    for (const retrieval of ['typed', 'mixed'] as const)
      for (let seed = 0; seed < 40; seed++) {
        const reviews = reviewExercises(attempts, { retrieval }, seed);
        reviewed += reviews.length;
        expect(reviews.filter(([, exercise]) => exercise === 'ja-en-type')).toEqual([]);
      }
    expect(reviewed).toBeGreaterThan(0);
  });

  it('keeps reviewing a fully completed word, avoiding its latest exercise', () => {
    const attempts = previous.flatMap((word, i) => [
      success(i * 3, word.id, 'reading'),
      success(i * 3 + 1, word.id, 'word-building'),
      success(i * 3 + 2, word.id, 'ja-en-type'),
    ]);
    let reviewed = 0;
    for (let seed = 0; seed < 40; seed++) {
      const reviews = reviewExercises(attempts, { retrieval: 'typed' }, seed);
      reviewed += reviews.length;
      expect(reviews.filter(([, exercise]) => exercise === 'ja-en-type')).toEqual([]);
    }
    // Intentional review still happens: previous words keep their share of the session.
    // Five current words plus three extras leave room for two previous words.
    expect(reviewed).toBe(40 * 2);
  });

  it('keeps previous words out when the option is off', () => {
    const attempts = previous.map((word, i) => success(i, word.id, 'ja-en-type'));
    for (let seed = 0; seed < 10; seed++)
      expect(reviewExercises(attempts, { includePrevious: false }, seed)).toEqual([]);
  });
});

describe('saved guided sessions and corrective retries', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
  });

  it('still schedules corrective retries of the same word and exercise', async () => {
    const f = guidedFixture(10, false);
    await db.words.bulkPut(f.words);
    await db.packs.bulkPut(f.packs);
    await db.settings.put(f.settings);
    await startLearning(packId);
    for (;;) {
      const group = (await db.packLearning.get(packId))!.groups.at(-1)!;
      const id = group.wordIds.find((wordId) => !group.introduced[wordId]);
      if (!id) break;
      await revealIntroduction(packId, group.id, id);
      await rateIntroduction(packId, group.id, id, 'unfamiliar');
    }
    const session = (await db.sessions.toArray()).find((s) => s.status === 'active')!;
    expect(duplicates(session.questions)).toEqual([]);
    // Fail a question that allows retries. The random plan can place one too near
    // the end for a retry to fit, and the engine never pads a short session, so
    // move it to the current position first.
    const failed = session.questions.findIndex(
      (q) =>
        !['mental', 'matching', 'introduction', 'en-ja-type', 'context-meaning'].includes(
          q.exercise,
        ),
    );
    expect(failed).toBeGreaterThanOrEqual(0);
    const questions = [...session.questions];
    questions.splice(session.index, 0, ...questions.splice(failed, 1));
    await db.sessions.update(session.id, { questions });
    const current: Session = (await db.sessions.get(session.id))!;
    const q = current.questions[current.index];
    const wrong = q.choices.find((choice) => choice.id !== q.targets[0].id)?.id;
    await submitAnswer(current.id, q.targets[0].id, wrong ?? 'synthetic wrong answer', {
      hint: false,
      durationMs: 1,
      questionId: q.id,
      revision: current.revision ?? 0,
    });
    const saved = (await db.sessions.get(session.id))!;
    const retry = saved.questions.find((q) => q.phase === 'corrective');
    expect(retry).toBeDefined();
    const original = saved.questions.find((q) => q.id === retry!.retryOf)!;
    expect(retry!.exercise).toBe(original.exercise);
    expect(retry!.targets[0].id).toBe(original.targets[0].id);
    expect(duplicates(saved.questions)).toEqual([]);
  });
});

// v0.16.3 (issue #14): introduction practice followed at once by the pack's next practice, the
// opposite direction of A81. A word–exercise pair answered independently and correctly in the
// group's practice is complete, so the next pack practice never schedules it again; incorrect,
// self-assessed and assisted answers stay eligible, as do corrective retries within a session.
describe('introduction practice, then the next pack practice (v0.16.3)', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
  });

  /** Answer the session's questions; every third initial answer is wrong when `wrong` is set. */
  async function answerAll(sessionId: string, wrong: boolean) {
    for (let i = 0; i < 400; i++) {
      const s = (await db.sessions.get(sessionId))!;
      if (s.status !== 'active') return;
      if (s.feedback) {
        await advance(s.id, s.feedback.id);
        continue;
      }
      const q = s.questions[s.index];
      const target = q.targets.find((word) => !s.resolved.includes(word.id))!;
      const fail = wrong && q.phase === 'initial' && s.index % 3 === 0;
      if (q.exercise === 'mental')
        await db.sessions.update(s.id, {
          mentalRevealedIds: [...(s.mentalRevealedIds ?? []), q.id],
        });
      const answer =
        q.exercise === 'matching' || q.choices.length
          ? fail
            ? (q.choices.find((choice) => choice.id !== target.id)?.id ?? target.id)
            : target.id
          : fail
            ? 'synthetic wrong answer'
            : q.expected[0];
      await submitAnswer(s.id, target.id, answer, {
        hint: false,
        durationMs: 100,
        assessment: q.exercise === 'mental' ? (fail ? 'did-not-know' : 'knew') : undefined,
        questionId: q.id,
        revision: s.revision ?? 0,
      });
    }
    throw new Error('Session did not finish');
  }

  for (const size of [10, 15])
    for (const retrieval of ['typed', 'mixed'] as const)
      it(`does not repeat a completed pair (${size} words, ${retrieval})`, async () => {
        let checked = 0;
        for (let run = 0; run < 4; run++) {
          await db.delete();
          await db.open();
          const f = guidedFixture(size, false);
          await db.words.bulkPut(f.words);
          await db.packs.bulkPut(f.packs);
          await db.examples.bulkPut(f.examples);
          await db.settings.put(defaultSettings);
          // Keep this a preparation journey even when the new familiarity credit clears 40%.
          await saveGuidedPreferences(packId, { groupSize: size === 15 ? 15 : 10 });
          await startLearning(packId);
          await db.packLearning.update(packId, { 'preferences.retrieval': retrieval });
          for (;;) {
            const group = (await db.packLearning.get(packId))!.groups.at(-1)!;
            const id = group.wordIds.find((wordId) => !group.introduced[wordId]);
            if (!id) break;
            await revealIntroduction(packId, group.id, id);
            const familiarity = (['unfamiliar', 'partial', 'familiar'] as const)[
              group.wordIds.indexOf(id) % 3
            ];
            await rateIntroduction(packId, group.id, id, familiarity);
          }
          // The group's practice (and its recall check, when one follows), then the pack's
          // next practice from the same state the pack card and Home use.
          for (let guard = 0; guard < 3; guard++) {
            const active = (await db.sessions.toArray()).find((s) => s.status === 'active');
            if (!active) break;
            await answerAll(active.id, run % 2 === 1);
          }
          await syncLearning(packId);
          const before = new Set((await db.sessions.toArray()).map((s) => s.id));
          const attempts = await db.attempts.toArray();
          await continuePack(packId, false);
          const next = (await db.sessions.toArray()).find(
            (s) => s.status === 'active' && !before.has(s.id),
          );
          expect(next?.guided).toBeUndefined();
          const history = groupAttempts(attempts);
          for (const question of next!.questions)
            for (const word of scoredTargets(question)) {
              checked++;
              const complete = skillProgress(history.get(word.id) ?? []);
              expect(complete.has(question.exercise), `${word.id} ${question.exercise}`).toBe(
                false,
              );
            }
        }
        expect(checked).toBeGreaterThan(0);
      });
});
