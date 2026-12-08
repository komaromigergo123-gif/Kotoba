import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { guidedFixture } from '../guided/fixture';
import { packProgression } from '../guided/progression';
import { rateIntroduction, revealIntroduction, startLearning } from '../guided/service';
import { continuePack } from '../guided/continuePack';
import { metricsByWord, summarize, wordMetrics, effectiveDifficulty } from '../analytics/metrics';
import { packDifficultConfig, packPreparation } from '../progression/policy';
import { skillProgress } from '../progression/skills';
import { encountered } from '../guided/policy';
import { attempt } from '../test-fixtures';
import { advance, startSession, submitAnswer } from './engine';
import { quickPractice } from './quickPractice';
import { weakSkillExercises } from './policy';
import { registry } from './exercises';
import { createBackup, validateBackup } from '../backup/snapshot';
import { attemptSchema, type Attempt, type Session, type Word } from '../domain/models';

const packId = 'guided-pack';
const options = { hint: false, durationMs: 100 };

beforeEach(async () => {
  await db.delete();
  await db.open();
});

async function seed(size: number) {
  const f = guidedFixture(size, false);
  await db.words.bulkPut(f.words);
  await db.packs.bulkPut(f.packs);
  await db.examples.bulkPut(f.examples);
  await db.settings.put(f.settings);
  return f;
}

async function introduceFirstGroup() {
  await startLearning(packId);
  for (;;) {
    const group = (await db.packLearning.get(packId))!.groups.at(-1)!;
    const id = group.wordIds.find((wordId) => !group.introduced[wordId]);
    if (!id) return group;
    await revealIntroduction(packId, group.id, id);
    await rateIntroduction(packId, group.id, id, 'unfamiliar');
  }
}

/** Answer every question of a session correctly (or incorrectly) through the engine. */
async function answerAll(sessionId: string, correct = true) {
  for (let i = 0; i < 400; i++) {
    const s = (await db.sessions.get(sessionId))!;
    if (s.status !== 'active') return s;
    if (s.feedback) {
      await advance(s.id, s.feedback.id);
      continue;
    }
    const q = s.questions[s.index];
    const target = q.targets.find((word) => !s.resolved.includes(word.id))!;
    if (q.exercise === 'mental')
      await db.sessions.update(s.id, { mentalRevealedIds: [...(s.mentalRevealedIds ?? []), q.id] });
    const answer =
      q.exercise === 'matching' || q.choices.length
        ? correct
          ? target.id
          : (q.choices.find((choice) => choice.id !== target.id)?.id ?? target.id)
        : correct
          ? q.expected[0]
          : 'synthetic wrong answer';
    await submitAnswer(s.id, target.id, answer, {
      ...options,
      assessment: q.exercise === 'mental' ? (correct ? 'knew' : 'did-not-know') : undefined,
      questionId: q.id,
      revision: s.revision ?? 0,
    });
  }
  throw new Error('Session did not finish');
}

/** Two unsuccessful initial meaning observations make a word automatically difficult. */
async function makeDifficult(word: Word) {
  const failures: Attempt[] = [0, 1].map((i) =>
    attempt(i, {
      id: `failure-${word.id}-${i}`,
      sessionId: `historical-${i}`,
      vocabularyId: word.id,
      skill: 'meaning',
      result: 'incorrect',
      automaticResult: 'incorrect',
      phase: 'initial',
      progressionPolicy: 'skills-v1',
    }),
  );
  await db.attempts.bulkPut(failures);
}

async function evidence(words: Word[]) {
  const [sessions, attempts, examples, learning] = await Promise.all([
    db.sessions.toArray(),
    db.attempts.toArray(),
    db.examples.toArray(),
    db.packLearning.get(packId),
  ]);
  const ordinary = attempts.filter((a) => !a.isolated);
  const stage = packProgression(packId, words, learning, sessions, attempts, examples);
  return {
    attempts,
    stage,
    preparation: packPreparation(words, attempts, examples),
    metrics: metricsByWord(attempts),
    accuracy: summarize(attempts).accuracy,
    ordinaryAccuracy: summarize(ordinary).accuracy,
    learning,
  };
}

describe('isolated difficult-word practice (D10)', () => {
  it('is available before the whole pack is introduced and never shows future vocabulary', async () => {
    const f = await seed(15);
    const group = await introduceFirstGroup();
    const introduced = new Set(Object.keys(group.introduced));
    const future = f.words.filter((word) => !introduced.has(word.id));
    expect(future.length).toBe(5);
    for (const word of f.words.slice(0, 3)) await makeDifficult(word);
    // Future vocabulary that is difficult elsewhere is still never part of this pack's practice.
    await makeDifficult(future[0]);

    const before = await evidence(f.words);
    expect(before.stage.pending.length).toBe(5);
    const session = await startSession(packDifficultConfig(f.settings.config, packId, group.id));
    expect(session.config.isolated).toBe(true);
    const shown = (s: Session) =>
      s.questions.flatMap((q) => [
        ...q.targets.map((word) => word.id),
        ...q.choices.map((choice) => choice.id),
        q.prompt,
        ...q.expected,
        ...(q.tiles ?? []),
      ]);
    const futureText = new Set(
      future.flatMap((word) => [word.id, word.japanese, ...word.meanings]),
    );
    expect(shown(session).filter((value) => futureText.has(value))).toEqual([]);
    expect(new Set(session.questions.flatMap((q) => scoredIds(q)))).toEqual(
      new Set(f.words.slice(0, 3).map((word) => word.id)),
    );
    const finished = await answerAll(session.id);
    expect(shown(finished).filter((value) => futureText.has(value))).toEqual([]);
  });

  it('records attempts and session accuracy without changing any progression evidence', async () => {
    const f = await seed(15);
    const group = await introduceFirstGroup();
    const difficult = f.words.slice(0, 3);
    for (const word of difficult) await makeDifficult(word);
    await db.words.update(difficult[2].id, {
      manuallyDifficult: true,
      difficultyRecovery: { enabled: true, markedAt: '2026-01-01T00:00:00.000Z' },
    });
    const words = await db.words.bulkGet(f.words.map((word) => word.id));
    const members = words.filter((word): word is Word => !!word);
    const before = await evidence(members);

    // Practice the same difficult words several times, always correctly.
    let sessionIds: string[] = [];
    for (let round = 0; round < 4; round++) {
      const session = await startSession(packDifficultConfig(f.settings.config, packId, group.id));
      sessionIds = [...sessionIds, session.id];
      await answerAll(session.id);
    }
    const after = await evidence(members);
    const isolated = after.attempts.filter((a) => sessionIds.includes(a.sessionId));
    expect(isolated.length).toBeGreaterThan(5);
    expect(isolated.every((a) => a.isolated === true)).toBe(true);
    // The session itself still has an accuracy for its results.
    const own = summarize(isolated.map(({ isolated: _, ...a }) => a));
    expect(own.accuracy).toBe(1);

    expect(after.preparation.percent).toBe(before.preparation.percent);
    expect(after.preparation.ready).toBe(before.preparation.ready);
    expect(after.stage.nextGroupUnlock?.percent).toBe(before.stage.nextGroupUnlock?.percent);
    expect(after.stage.unlocked).toBe(before.stage.unlocked);
    expect(after.learning).toEqual(before.learning);
    expect(after.accuracy).toBe(before.accuracy);
    for (const word of members) {
      const m = after.metrics.get(word.id);
      const b = before.metrics.get(word.id);
      expect(m?.status).toBe(b?.status);
      expect(m?.weakSkills).toEqual(b?.weakSkills);
      expect(m?.objectives.balanced.label).toBe(b?.objectives.balanced.label);
      expect(m?.recoveryStartedAt).toBe(b?.recoveryStartedAt);
      expect(effectiveDifficulty(word, m)).toBe(effectiveDifficulty(word, b));
      expect([...skillProgress(after.attempts.filter((a) => a.vocabularyId === word.id))]).toEqual([
        ...skillProgress(before.attempts.filter((a) => a.vocabularyId === word.id)),
      ]);
    }
    for (const word of difficult)
      expect(effectiveDifficulty(word, after.metrics.get(word.id))).toBe(true);
    // Isolated ratings or successes never make a word count as already encountered elsewhere.
    expect(encountered({ ...difficult[0], familiarity: undefined }, isolated, new Set())).toBe(
      false,
    );

    // Ordinary practice afterwards (the group's own practice) earns progression normally.
    expect(await continuePack(packId)).toBe(`/packs/${packId}/learn`);
    const ordinary = (await db.sessions.toArray()).find(
      (s) => s.status === 'active' && s.guided?.packId === packId,
    )!;
    const ordinaryId = ordinary.id;
    expect(ordinary.config.isolated).toBeUndefined();
    await answerAll(ordinaryId);
    const later = await evidence(members);
    expect(later.preparation.percent).toBeGreaterThan(before.preparation.percent);
    expect(later.attempts.filter((a) => a.sessionId === ordinaryId).every((a) => !a.isolated)).toBe(
      true,
    );
  });

  it('demonstrates automatic recovery only through ordinary practice', () => {
    const failures = [0, 1].map((i) =>
      attempt(i, { result: 'incorrect', automaticResult: 'incorrect', phase: 'initial' }),
    );
    const isolatedSuccesses = [2, 3, 4, 5].map((i) =>
      attempt(i, { phase: 'initial', isolated: true, sessionId: `isolated-${i}` }),
    );
    expect(wordMetrics([...failures, ...isolatedSuccesses]).weak).toBe(true);
    // Isolated attempts never displace earlier valid evidence from the recent window.
    expect(wordMetrics([...failures, ...isolatedSuccesses]).bySkill.meaning).toHaveLength(2);
    const ordinarySuccesses = [6, 7, 8].map((i) =>
      attempt(i, { phase: 'initial', sessionId: `ordinary-${i}` }),
    );
    expect(wordMetrics([...failures, ...isolatedSuccesses, ...ordinarySuccesses]).weak).toBe(false);
    // Recording still counts the practice itself.
    expect(wordMetrics([...failures, ...isolatedSuccesses]).count).toBe(6);
  });

  it('prioritizes the exercises of weak skills and keeps every exercise for manual marks', () => {
    const word = guidedFixture(2, false).words[0];
    const ids = ['ja-en-choice', 'ja-en-type', 'word-building', 'reading'] as const;
    const config = {
      ...quickPractice(guidedFixture(2, false).settings.config),
      isolated: true as const,
    };
    const weak = wordMetrics(
      [0, 1].map((i) =>
        attempt(i, {
          exercise: 'reading',
          variant: 'reading',
          skill: 'reading',
          result: 'incorrect',
          phase: 'initial',
        }),
      ),
    );
    expect(weak.weakSkills.reading).toBe(true);
    expect(weakSkillExercises(word, [...ids], config, weak)).toEqual(['reading']);
    expect(weakSkillExercises(word, [...ids], config, wordMetrics([]))).toEqual([...ids]);
    expect(registry.reading.skill).toBe('reading');
  });

  it('keeps the marker through backups, and earlier sessions and attempts remain ordinary', async () => {
    const f = await seed(15);
    const group = await introduceFirstGroup();
    await db.words.update(f.words[0].id, { manuallyDifficult: true });
    const session = await startSession(packDifficultConfig(f.settings.config, packId, group.id));
    await answerAll(session.id);
    const backup = await createBackup();
    const restored = validateBackup(JSON.parse(JSON.stringify(backup)));
    expect(restored.attempts.filter((a) => a.isolated).length).toBeGreaterThan(0);
    expect(restored.sessions.find((s) => s.id === session.id)?.config.isolated).toBe(true);
    // An attempt saved before v0.14.2 has no marker and keeps counting as evidence.
    const legacy = attemptSchema.parse(
      attempt(1, { phase: 'initial', progressionPolicy: 'skills-v1' }),
    );
    expect(legacy.isolated).toBeUndefined();
    expect(skillProgress([legacy]).has('ja-en-type')).toBe(true);
  });
});

function scoredIds(q: Session['questions'][number]) {
  return q.targets.filter((t) => !q.matchingSupportIds?.includes(t.id)).map((t) => t.id);
}
