import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { guidedFixture } from '../guided/fixture';
import { effectiveDifficulty, wordMetrics } from '../analytics/metrics';
import { attempt } from '../test-fixtures';
import { advance, startSession, submitAnswer } from './engine';
import { difficultPracticeConfig } from './quickPractice';
import { scoredTargets, type Attempt, type Session, type Word } from '../domain/models';

// Difficult-word practice ends naturally (v0.16.5): synthetic data only.
const options = { hint: false, durationMs: 100 };
beforeEach(async () => {
  await db.delete();
  await db.open();
});
async function seed(size: number) {
  const f = guidedFixture(size, false);
  await db.words.bulkPut(f.words);
  await db.packs.bulkPut(f.packs);
  await db.settings.put(f.settings);
  return f;
}
/** Two unsuccessful initial meaning observations make a word automatically difficult. */
async function makeDifficult(word: Word, recognition = false) {
  const failures: Attempt[] = [0, 1].map((i) =>
    attempt(i, {
      id: `failure-${word.id}-${i}`,
      sessionId: `historical-${i}`,
      vocabularyId: word.id,
      skill: recognition ? 'recognition' : 'meaning',
      exercise: recognition ? 'matching' : 'ja-en-type',
      variant: recognition ? 'matching' : 'ja-en-type',
      result: 'incorrect',
      automaticResult: 'incorrect',
      phase: 'initial',
      progressionPolicy: 'skills-v1',
    }),
  );
  await db.attempts.bulkPut(failures);
}
const difficult = async (word: Word) =>
  effectiveDifficulty(
    (await db.words.get(word.id))!,
    wordMetrics(await db.attempts.where('vocabularyId').equals(word.id).toArray()),
  );
/** Answers every question through the engine; `wrong` words are answered incorrectly. */
async function answerAll(sessionId: string, wrong = new Set<string>(), reload?: () => void) {
  for (let i = 0; i < 400; i++) {
    const s = (await db.sessions.get(sessionId))!;
    if (s.status !== 'active') return s;
    if (s.feedback) {
      await advance(s.id, s.feedback.id);
      reload?.();
      continue;
    }
    const q = s.questions[s.index];
    const target = q.targets.find((word) => !s.resolved.includes(word.id))!;
    const answer = wrong.has(target.id)
      ? 'synthetic wrong answer'
      : q.choices.length
        ? target.id
        : q.expected[0];
    await submitAnswer(s.id, target.id, answer, {
      ...options,
      questionId: q.id,
      revision: s.revision ?? 0,
    });
  }
  throw new Error('Session did not finish');
}
const config = (base: Session['config']) =>
  difficultPracticeConfig({ ...base, exercises: ['ja-en-type'], maxRetries: 1 }, []);
const scored = async (id: string) =>
  (await db.attempts.where('sessionId').equals(id).toArray()).filter(
    (a) => a.phase !== 'corrective',
  );

describe('difficult-word practice ends naturally (v0.16.5)', () => {
  it('ends early once every difficult word recovered, without padding', async () => {
    const f = await seed(5);
    await makeDifficult(f.words[0]);
    await makeDifficult(f.words[1]);
    const s = await startSession(config(f.settings.config));
    expect(s.planned).toBe(2);
    const done = await answerAll(s.id);
    expect(done.status).toBe('completed');
    for (let i = 1; i < 3; i++) {
      expect(await difficult(f.words[0])).toBe(true);
      await answerAll((await startSession(config(f.settings.config))).id);
    }
    expect(await difficult(f.words[0])).toBe(false);
    expect(await difficult(f.words[1])).toBe(false);
    const answers = await db.attempts.where('sessionId').equals(s.id).toArray();
    expect(answers.length).toBeLessThan(10);
    expect(answers.length).toBe(2);
    expect(done.planned).toBe(answers.length);
    expect(new Set(answers.map((a) => a.vocabularyId))).toEqual(
      new Set([f.words[0].id, f.words[1].id]),
    );
  });

  it('keeps genuine retries separate from first answers', async () => {
    const f = await seed(5);
    await makeDifficult(f.words[0]);
    await makeDifficult(f.words[1]);
    const stays = new Set([f.words[1].id]);
    for (let i = 0; i < 2; i++)
      await answerAll((await startSession(config(f.settings.config))).id, stays);
    const s = await startSession(config(f.settings.config));
    s.questions.sort(
      (a, b) => Number(stays.has(b.targets[0].id)) - Number(stays.has(a.targets[0].id)),
    );
    await db.sessions.put(s);
    const done = await answerAll(s.id, stays);
    expect(await difficult(f.words[0])).toBe(false);
    expect(await difficult(f.words[1])).toBe(true);
    const initial = await scored(s.id);
    expect(initial).toHaveLength(2);
    // The recovered word is not scheduled after it recovered.
    const recoveredAt = initial.filter((a) => a.vocabularyId === f.words[0].id).length;
    expect(recoveredAt).toBe(1);
    // Wrong answers keep their retries.
    const retries = (await db.attempts.where('sessionId').equals(s.id).toArray()).filter(
      (a) => a.phase === 'corrective',
    );
    expect(retries.length).toBeGreaterThan(0);
    expect(retries.every((a) => a.vocabularyId === f.words[1].id)).toBe(true);
    expect(done.questions.slice(0, 1)).toEqual(s.questions.slice(0, 1));
  });

  it('a wrong answer resets the streak and the word stays scheduled', async () => {
    const f = await seed(5);
    await makeDifficult(f.words[0]);
    const s = await startSession(config(f.settings.config));
    // Fail the first answer only, then succeed.
    let first = true;
    for (let i = 0; i < 200; i++) {
      const current = (await db.sessions.get(s.id))!;
      if (current.status !== 'active') break;
      if (current.feedback) {
        await advance(current.id, current.feedback.id);
        continue;
      }
      const q = current.questions[current.index];
      await submitAnswer(current.id, q.targets[0].id, first ? 'wrong' : q.expected[0], {
        ...options,
        questionId: q.id,
        revision: current.revision ?? 0,
      });
      first = false;
    }
    const answers = (await db.attempts.where('sessionId').equals(s.id).toArray()).sort((a, b) =>
      a.timestamp.localeCompare(b.timestamp),
    );
    expect(answers[0].result).toBe('incorrect');
    // One failure, then three successes recover the word and the practice ends.
    expect(answers).toHaveLength(1);
    for (let i = 0; i < 3; i++) {
      const next = await startSession(config(f.settings.config));
      expect(next.planned).toBe(1);
      await answerAll(next.id);
      expect(await difficult(f.words[0])).toBe(i < 2);
    }
    expect((await db.sessions.get(s.id))!.status).toBe('completed');
  });

  it('resumes with the filtered queue after a reload', async () => {
    const f = await seed(5);
    await makeDifficult(f.words[0]);
    const s = await startSession(config(f.settings.config));
    for (let i = 0; i < 1; i++) {
      db.close();
      await db.open();
      const current = (await db.sessions.get(s.id))!;
      const q = current.questions[current.index];
      await submitAnswer(current.id, q.targets[0].id, q.expected[0], {
        ...options,
        questionId: q.id,
        revision: current.revision ?? 0,
      });
      await advance(current.id);
    }
    const saved = (await db.sessions.get(s.id))!;
    expect(saved.status).toBe('completed');
    expect(saved.questions.flatMap(scoredTargets)).toHaveLength(1);
  });

  it('stops scoring a recovered word in matching boards and ends when all recovered', async () => {
    const f = await seed(6);
    for (const word of f.words.slice(0, 3)) await makeDifficult(word, true);
    const s = await startSession(
      difficultPracticeConfig({ ...f.settings.config, exercises: ['matching'], maxRetries: 1 }, []),
    );
    const done = await answerAll(s.id);
    expect(done.status).toBe('completed');
    const answers = await db.attempts.where('sessionId').equals(s.id).toArray();
    for (let i = 0; i < 2; i++) await answerAll((await startSession(s.config)).id);
    for (const word of f.words.slice(0, 3)) {
      expect(await difficult(word)).toBe(false);
      // Matching is recognition, so recovery follows its own skill streak; never beyond it.
      expect(answers.filter((a) => a.vocabularyId === word.id).length).toBe(1);
    }
    expect(answers.every((a) => f.words.slice(0, 3).some((w) => w.id === a.vocabularyId))).toBe(
      true,
    );
  });
});
