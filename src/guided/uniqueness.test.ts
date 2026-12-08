import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import {
  defaultConfig,
  scoredTargets,
  type Question,
  type Session,
  type Word,
} from '../domain/models';
import { advance, generateQuestions, submitAnswer } from '../practice/engine';
import { preparationConfig } from '../progression/policy';
import { guidedFixture } from './fixture';
import { guidedPreferencesSchema, type GuidedPreferences } from './models';
import { guidedConfig, planGuidedQuestions } from './policy';
import { rateIntroduction, revealIntroduction, startLearning } from './service';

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
    // Fail the first typed question: its retry repeats the same word and exercise.
    let current: Session = session;
    for (let i = 0; i < 40; i++) {
      current = (await db.sessions.get(session.id))!;
      const q = current.questions[current.index];
      if (q.exercise === 'mental' || q.choices.length) {
        if (q.exercise === 'mental')
          await db.sessions.update(current.id, { mentalRevealedIds: [q.id] });
        await submitAnswer(current.id, q.targets[0].id, q.choices.length ? q.targets[0].id : '', {
          hint: false,
          durationMs: 1,
          assessment: q.exercise === 'mental' ? 'knew' : undefined,
          questionId: q.id,
          revision: (await db.sessions.get(current.id))!.revision ?? 0,
        });
        await advance(current.id);
        continue;
      }
      await submitAnswer(current.id, q.targets[0].id, 'synthetic wrong answer', {
        hint: false,
        durationMs: 1,
        questionId: q.id,
        revision: current.revision ?? 0,
      });
      break;
    }
    const saved = (await db.sessions.get(session.id))!;
    const retry = saved.questions.find((q) => q.phase === 'corrective');
    expect(retry).toBeDefined();
    const original = saved.questions.find((q) => q.id === retry!.retryOf)!;
    expect(retry!.exercise).toBe(original.exercise);
    expect(retry!.targets[0].id).toBe(original.targets[0].id);
    expect(duplicates(saved.questions)).toEqual([]);
  });
});
