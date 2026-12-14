import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { defaultConfig, defaultSettings, type Config } from '../domain/models';
import { starterWords } from '../domain/starter';
import { guidedFixture } from '../guided/fixture';
import { rateIntroduction, revealIntroduction, startLearning } from '../guided/service';
import { advance, finishSession, startSession, submitAnswer } from './engine';
import { introductionHistory, sessionHistory, sessionMistakes } from './sessionHistory';
import { undoAnswer } from './undo';

const words = starterWords().slice(0, 12);
const config: Config = {
  ...defaultConfig,
  adaptive: false,
  exercises: ['ja-en-type'],
  count: 6,
  maxRetries: 1,
  retryGap: 2,
};
const options = { hint: false, durationMs: 1 };

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.words.bulkPut(words);
  await db.settings.put(defaultSettings);
});

async function history(sessionId: string) {
  const [session, attempts] = await Promise.all([
    db.sessions.get(sessionId),
    db.attempts.where('sessionId').equals(sessionId).toArray(),
  ]);
  return sessionHistory(session!, attempts);
}

async function answer(sessionId: string, value?: string) {
  const s = (await db.sessions.get(sessionId))!;
  const q = s.questions[s.index];
  await submitAnswer(s.id, q.targets[0].id, value ?? q.expected[0], {
    ...options,
    questionId: q.id,
    revision: s.revision ?? 0,
  });
  return q;
}

describe('Session history', () => {
  it('lists only completed exercises with saved answers, retries and outcomes', async () => {
    const session = await startSession(config);
    expect(await history(session.id)).toEqual([]);
    const first = await answer(session.id, 'synthetic wrong answer');
    // The current question counts once its feedback is saved; the retry ahead is not shown.
    let entries = await history(session.id);
    expect(entries.map((entry) => entry.question.id)).toEqual([first.id]);
    expect(entries[0].outcome).toEqual({ label: 'Incorrect', tone: 'incorrect' });
    expect(entries[0].attempts[0].answer).toBe('synthetic wrong answer');
    expect(entries[0].attemptType).toBeUndefined();
    await advance(session.id);
    // Answer until the corrective retry has been completed.
    for (let i = 0; i < 4; i++) {
      await answer(session.id);
      await advance(session.id);
    }
    const saved = (await db.sessions.get(session.id))!;
    expect(saved.status).toBe('active');
    expect(saved.feedback).toBeUndefined();
    entries = await history(session.id);
    const retry = entries.find((entry) => entry.question.retryOf === first.id)!;
    expect(retry.attemptType).toBe('Retry');
    expect(retry.words[0].id).toBe(first.targets[0].id);
    expect(retry.outcome.tone).toBe('correct');
    // Nothing at or after the current unanswered question appears.
    const ahead = new Set(saved.questions.slice(saved.index).map((q) => q.id));
    expect(entries.some((entry) => ahead.has(entry.question.id))).toBe(false);
    expect(entries.map((entry) => entry.number)).toEqual(entries.map((_, i) => i + 1));
    // History reads only: the session itself is unchanged by building it.
    expect(await db.sessions.get(session.id)).toEqual(saved);
  });

  it('drops an undone attempt and uses the saved question snapshot', async () => {
    const session = await startSession({ ...config, maxRetries: 0 });
    const q = await answer(session.id);
    expect(await history(session.id)).toHaveLength(1);
    await undoAnswer('practice');
    expect(await history(session.id)).toEqual([]);
    await answer(session.id);
    // Editing the vocabulary later never rewrites what the history shows.
    await db.words.update(q.targets[0].id, { meanings: ['edited meaning'] });
    const [entry] = await history(session.id);
    expect(entry.words[0].meanings).toEqual(q.targets[0].meanings);
    expect(entry.attempts[0].expected).toEqual(q.expected);
  });

  it('summarizes a completed matching board once, without scoring support pairs', async () => {
    const session = await startSession({ ...config, exercises: ['matching'], count: 4 });
    const s = (await db.sessions.get(session.id))!;
    const board = s.questions[0];
    expect(board.exercise).toBe('matching');
    const [a, b] = board.targets;
    // One incorrect pairing, then every pair matched.
    await submitAnswer(s.id, a.id, b.id, { ...options, questionId: board.id, revision: 0 });
    expect(await history(session.id)).toEqual([]);
    for (const target of board.targets) {
      const current = (await db.sessions.get(session.id))!;
      if (current.resolved.includes(target.id)) continue;
      await submitAnswer(s.id, target.id, target.id, {
        ...options,
        questionId: board.id,
        revision: current.revision ?? 0,
      });
    }
    const [entry] = await history(session.id);
    expect(entry.question.id).toBe(board.id);
    const scored = entry.pairs!.filter((pair) => !pair.support);
    expect(scored.find((pair) => pair.word.id === a.id)?.first?.result).toBe('incorrect');
    expect(entry.outcome.label).toBe(`${scored.length - 1} of ${scored.length} pairs matched`);
    expect(entry.words.map((w) => w.id)).toEqual(scored.map((pair) => pair.word.id));
  });

  it('lists the words introduced in the current group with their familiarity', async () => {
    const f = guidedFixture(10, false);
    await db.words.bulkPut(f.words);
    await db.packs.bulkPut(f.packs);
    await startLearning('guided-pack');
    const group = (await db.packLearning.get('guided-pack'))!.groups[0];
    const [first, second] = group.wordIds;
    await revealIntroduction('guided-pack', group.id, first);
    await rateIntroduction('guided-pack', group.id, first, 'partial');
    // A revealed but unrated word is not yet introduced.
    await revealIntroduction('guided-pack', group.id, second);
    const entries = introductionHistory(
      await db.packLearning.get('guided-pack'),
      group.id,
      f.words,
    );
    expect(entries.map((entry) => [entry.word.id, entry.outcome.label])).toEqual([
      [first, 'Partially familiar'],
    ]);
    await undoAnswer('guided:guided-pack');
    expect(
      introductionHistory(await db.packLearning.get('guided-pack'), group.id, f.words),
    ).toEqual([]);
  });

  it('Review mistakes (PA-09) lists a finished session’s mistakes read-only', async () => {
    const session = await startSession({ ...config, maxRetries: 0, count: 4 });
    const wrong = await answer(session.id, 'synthetic wrong answer');
    await advance(session.id);
    const right = await answer(session.id);
    await advance(session.id);
    // A revealed answer is a mistake too.
    const s = (await db.sessions.get(session.id))!;
    const revealed = s.questions[s.index];
    await submitAnswer(s.id, revealed.targets[0].id, '', {
      ...options,
      result: 'revealed',
      questionId: revealed.id,
      revision: s.revision ?? 0,
    });
    await advance(session.id);
    await finishSession(session.id);
    const finished = (await db.sessions.get(session.id))!;
    expect(finished.status).toBe('completed');
    const entries = await history(session.id);
    expect(entries.map((entry) => entry.question.id)).toEqual([wrong.id, right.id, revealed.id]);
    const mistakes = sessionMistakes(entries);
    expect(mistakes.map((entry) => entry.question.id)).toEqual([wrong.id, revealed.id]);
    expect(mistakes.map((entry) => entry.outcome.label)).toEqual(['Incorrect', 'Answer revealed']);
    // Building the review changes nothing.
    expect(await db.sessions.get(session.id)).toEqual(finished);
  });
});
