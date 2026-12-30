import { beforeEach, describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import { db } from '../db/database';
import { guidedFixture } from '../guided/fixture';
import { difficultScope, introducedInPacks, packProgression } from '../guided/progression';
import { rateIntroduction, revealIntroduction, startLearning } from '../guided/service';
import { continuePack } from '../guided/continuePack';
import { metricsByWord, summarize, wordMetrics, effectiveDifficulty } from '../analytics/metrics';
import { packDifficultConfig, packPreparation } from '../progression/policy';
import { skillProgress } from '../progression/skills';
import { encountered } from '../guided/policy';
import { attempt } from '../test-fixtures';
import { advance, selectPool, sessionCandidates, startSession, submitAnswer } from './engine';
import { difficultPracticeConfig, quickPractice } from './quickPractice';
import { recoveryExercises } from './policy';
import { refreshFutureQuestions } from './editing';
import { undoAnswer } from './undo';
import { registry } from './exercises';
import { createBackup, validateBackup, type Backup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import {
  attemptSchema,
  isolatedSessionId,
  ownSessionView,
  plannedCount,
  progressionEvidence,
  type Attempt,
  type Session,
  type Word,
} from '../domain/models';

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
  const ordinary = attempts.filter(progressionEvidence);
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
  it('uses one eligible question with a small pool and gives no retry for an assisted correct answer', async () => {
    const f = await seed(5);
    const word = f.words[0];
    await db.words.update(word.id, { manuallyDifficult: true });
    const config = difficultPracticeConfig(
      {
        ...f.settings.config,
        exercises: ['ja-en-type'],
        count: 12,
        unlimited: true,
        maxRetries: 1,
      },
      [],
    );
    const s = await startSession(config);
    expect(s.config).toMatchObject({ count: 10, unlimited: false });
    expect(plannedCount(s.questions)).toBe(1);
    expect(s.questions.every((q) => q.phase === 'initial' && q.targets[0].id === word.id)).toBe(
      true,
    );
    const q = s.questions[0];
    const correct = await submitAnswer(s.id, word.id, q.expected[0], { ...options, hint: true });
    expect(correct).toMatchObject({ result: 'correct', hint: true });
    const finished = await answerAll(s.id);
    expect(finished.questions).toEqual(s.questions);
    const observed = await db.attempts.where('sessionId').equals(s.id).toArray();
    expect(observed).toHaveLength(1);
    expect(observed.every((a) => !progressionEvidence(a))).toBe(true);
  });

  it('retries a failed Mental recall rating in difficult practice (v0.15.3 review)', async () => {
    const f = await seed(5);
    for (const word of f.words) await db.words.update(word.id, { manuallyDifficult: true });
    const config = difficultPracticeConfig(
      { ...f.settings.config, exercises: ['mental'], maxRetries: 1 },
      [],
    );
    const s = await startSession(config);
    const q = s.questions[0];
    const word = q.targets[0];
    expect(q.exercise).toBe('mental');
    await db.sessions.update(s.id, { mentalRevealedIds: [q.id] });
    await submitAnswer(s.id, word.id, '', {
      ...options,
      assessment: 'did-not-know',
      questionId: q.id,
      revision: s.revision ?? 0,
    });
    const after = (await db.sessions.get(s.id))!;
    const retries = after.questions.filter((x) => x.phase === 'corrective');
    expect(retries).toHaveLength(1);
    expect(retries[0].retryOf).toBe(q.id);
    expect(after.questions.indexOf(retries[0])).toBeGreaterThan(1);
  });

  it('merges failed pairs of one matching board into one retry board (v0.15.3 review)', async () => {
    const f = await seed(8);
    for (const word of f.words) await db.words.update(word.id, { manuallyDifficult: true });
    const config = difficultPracticeConfig(
      { ...f.settings.config, exercises: ['matching'], maxRetries: 1 },
      [],
    );
    const s = await startSession(config);
    const q = s.questions[0];
    expect(q.exercise).toBe('matching');
    const scored = scoredIds(q);
    expect(scored.length).toBeGreaterThanOrEqual(2);
    const planned = plannedCount(s.questions);
    for (const [i, id] of scored.slice(0, 2).entries()) {
      const current = (await db.sessions.get(s.id))!;
      const wrong = q.choices.find((choice) => choice.id !== id)!.id;
      await submitAnswer(s.id, id, wrong, {
        ...options,
        questionId: q.id,
        revision: current.revision ?? 0,
      });
      const boards = (await db.sessions.get(s.id))!.questions.filter((x) => x.retryOf === q.id);
      expect(boards).toHaveLength(1);
      expect(scoredIds(boards[0]).sort()).toEqual(scored.slice(0, i + 1).sort());
    }
    // Each failed pair still adds one planned target, as two boards did.
    expect(plannedCount((await db.sessions.get(s.id))!.questions)).toBe(planned + 2);
  });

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

  it('the pack card count uses the session pool: unique introduced difficult words of the pack (v0.14.5)', async () => {
    const f = await seed(15);
    const group = await introduceFirstGroup();
    const introduced = new Set(Object.keys(group.introduced));
    const future = f.words.filter((word) => !introduced.has(word.id));
    // Automatic difficulty for two words, a manual mark for a third, an archived difficult word
    // and a difficult word the pack has not introduced yet.
    for (const word of f.words.slice(0, 2)) await makeDifficult(word);
    // A mark cleared by correct answers; one kept until removed waits for the others (issue #24).
    await db.words.update(f.words[2].id, {
      manuallyDifficult: true,
      difficultyRecovery: { enabled: true, markedAt: '2026-01-01T00:00:00.000Z' },
    });
    await db.words.update(f.words[3].id, { manuallyDifficult: true, archived: true });
    await makeDifficult(future[0]);
    const count = async () => {
      const [words, attempts, learning] = await Promise.all([
        db.words.toArray(),
        db.attempts.toArray(),
        db.packLearning.get(packId),
      ]);
      const scope = difficultScope(learning, group.id);
      const config = packDifficultConfig(f.settings.config, packId, scope.groupId);
      return selectPool(
        sessionCandidates(words, config, scope.introduced).candidates,
        [],
        config,
        metricsByWord(attempts),
      ).map((word) => word.id);
    };
    const counted = await count();
    expect(new Set(counted)).toEqual(new Set(f.words.slice(0, 3).map((word) => word.id)));
    const session = await startSession(packDifficultConfig(f.settings.config, packId, group.id));
    expect(new Set(session.questions.flatMap((q) => scoredIds(q)))).toEqual(new Set(counted));
    // A word shared with another pack counts in each pack that introduced it.
    await db.words.update(f.words[0].id, { packIds: [...f.words[0].packIds, 'other-pack'] });
    expect(await count()).toHaveLength(3);
    // Clearing a manual mark and removing pack membership update the count.
    await db.words.update(f.words[2].id, { manuallyDifficult: false });
    await db.words.update(f.words[1].id, { packIds: ['other-pack'] });
    expect(await count()).toEqual([f.words[0].id]);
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

    // Practice the same difficult words several times, always correctly, until they recover.
    let sessionIds: string[] = [];
    for (let round = 0; round < 4; round++) {
      const current = await evidence(members);
      if (!members.some((word) => effectiveDifficulty(word, current.metrics.get(word.id)))) break;
      const session = await startSession(packDifficultConfig(f.settings.config, packId, group.id));
      sessionIds = [...sessionIds, session.id];
      await answerAll(session.id);
    }
    const after = await evidence(members);
    const isolated = after.attempts.filter((a) => sessionIds.includes(a.sessionId));
    expect(isolated.length).toBeGreaterThan(5);
    expect(isolated.every((a) => isolatedSessionId(a.sessionId))).toBe(true);
    // The session itself still has an accuracy for its results.
    const own = summarize(isolated.map(ownSessionView));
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
      expect(m?.objectives.balanced.label).toBe(b?.objectives.balanced.label);
      expect([...skillProgress(after.attempts.filter((a) => a.vocabularyId === word.id))]).toEqual([
        ...skillProgress(before.attempts.filter((a) => a.vocabularyId === word.id)),
      ]);
    }
    // Difficulty is the one measure difficult-word practice changes (v0.15.3): repeated
    // independent successes recover the automatic marks and the recoverable manual mark.
    for (const word of members.filter((member) => difficult.some((d) => d.id === member.id))) {
      expect(effectiveDifficulty(word, before.metrics.get(word.id))).toBe(true);
      expect(after.metrics.get(word.id)?.weak).toBe(false);
      expect(effectiveDifficulty(word, after.metrics.get(word.id))).toBe(false);
    }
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
    expect(
      later.attempts.filter((a) => a.sessionId === ordinaryId).every(progressionEvidence),
    ).toBe(true);
  });

  it('counts initial difficult-word answers as difficulty evidence in both directions', () => {
    const failures = [0, 1].map((i) =>
      attempt(i, { result: 'incorrect', automaticResult: 'incorrect', phase: 'initial' }),
    );
    const isolated = (i: number, overrides: Partial<Attempt> = {}) =>
      attempt(i, { phase: 'initial', sessionId: `isolated-${i}`, ...overrides });
    const streak = (history: Attempt[]) => {
      const m = wordMetrics(history);
      return m.weakSkills.meaning ? m.recoveryStreaks.meaning : 'clear';
    };
    let history: Attempt[] = [...failures];
    expect(streak(history)).toBe(0);
    history = [...history, isolated(2)];
    expect(streak(history)).toBe(1);
    history = [...history, isolated(3)];
    expect(streak(history)).toBe(2);
    // A failure resets the streak; a reveal does too.
    expect(
      streak([...history, isolated(4, { result: 'incorrect', automaticResult: 'incorrect' })]),
    ).toBe(0);
    history = [...history, isolated(4, { result: 'revealed', reveal: true })];
    expect(streak(history)).toBe(0);
    // Corrective retries and assisted successes never advance recovery.
    expect(streak([...history, isolated(5, { phase: 'corrective' })])).toBe(0);
    expect(streak([...history, isolated(5, { hint: true })])).toBe(0);
    history = [...history, isolated(5), isolated(6)];
    expect(streak(history)).toBe(2);
    history = [...history, isolated(7)];
    expect(streak(history)).toBe('clear');
    expect(wordMetrics(history).weak).toBe(false);
    // Isolated attempts never displace learning evidence from the recent window.
    expect(wordMetrics(history).bySkill.meaning).toHaveLength(2);
    expect(wordMetrics(history).accuracy).toBe(0);
    expect(wordMetrics(history).count).toBe(history.length);
  });

  it('Undo rolls the recovery streak back exactly (D31)', async () => {
    const f = await seed(15);
    await introduceFirstGroup();
    const word = f.words[0];
    await makeDifficult(word);
    const streak = async () =>
      wordMetrics(await db.attempts.where('vocabularyId').equals(word.id).toArray()).recoveryStreaks
        .meaning;
    expect(await streak()).toBe(0);
    const session = await startSession(packDifficultConfig(f.settings.config, packId));
    // Answer correctly until a checked answer advances the streak; Knew it ratings never do.
    for (let i = 0; i < 20 && (await streak()) === 0; i++) {
      const s = (await db.sessions.get(session.id))!;
      if (s.feedback) await advance(s.id, s.feedback.id);
      const current = (await db.sessions.get(session.id))!;
      const q = current.questions[current.index];
      expect(q.targets[0].id).toBe(word.id);
      if (q.exercise === 'mental') await db.sessions.update(s.id, { mentalRevealedIds: [q.id] });
      await submitAnswer(s.id, word.id, q.choices.length ? word.id : q.expected[0], {
        ...options,
        assessment: q.exercise === 'mental' ? 'knew' : undefined,
        questionId: q.id,
        revision: (await db.sessions.get(session.id))!.revision ?? 0,
      });
    }
    expect(await streak()).toBe(1);
    // The streak is derived from attempts alone: a reload derives the same value, and the
    // existing backup round-trip case keeps isolated attempts exactly.
    expect(await streak()).toBe(1);
    expect(await undoAnswer('practice')).toBe(true);
    expect(await streak()).toBe(0);
  });

  it('asks only what recovers: weak skills, the leading skill of a mark, never a self-rating', () => {
    const word = guidedFixture(2, false).words[0];
    const ids = ['ja-en-choice', 'ja-en-type', 'word-building', 'reading'] as const;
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
    expect(recoveryExercises(word, [...ids], weak)).toEqual(['reading']);
    expect(recoveryExercises(word, ['mental', 'ja-en-type'], weak)).toEqual([]);
    // A mark kept until it is removed has nothing a correct answer advances.
    const marked = { ...word, manuallyDifficult: true };
    expect(recoveryExercises(marked, [...ids], wordMetrics([]))).toEqual([]);
    const markedAt = '2019-01-01T00:00:00.000Z';
    const recoverable = { ...marked, difficultyRecovery: { enabled: true, markedAt } };
    expect(recoveryExercises(recoverable, [...ids], undefined)).toEqual(['ja-en-type']);
    const read = wordMetrics([
      attempt(1, { exercise: 'reading', variant: 'reading', skill: 'reading', phase: 'initial' }),
    ]);
    expect(recoveryExercises(recoverable, [...ids], read)).toEqual(['reading']);
    expect(recoveryExercises(recoverable, ['mental', 'word-building'], read)).toEqual([]);
    expect(registry.reading.skill).toBe('reading');
  });

  it('keeps the classification through backups; earlier sessions and attempts remain ordinary', async () => {
    const f = await seed(15);
    const group = await introduceFirstGroup();
    await db.words.update(f.words[0].id, { manuallyDifficult: true });
    const session = await startSession(packDifficultConfig(f.settings.config, packId, group.id));
    expect(isolatedSessionId(session.id)).toBe(true);
    await answerAll(session.id);
    const restored = validateBackup(JSON.parse(JSON.stringify(await createBackup())));
    const own = restored.attempts.filter((a) => a.sessionId === session.id);
    expect(own.length).toBeGreaterThan(0);
    expect(own.some(progressionEvidence)).toBe(false);
    // An attempt saved before v0.14.2 has an ordinary session ID and keeps counting as evidence.
    const legacy = attemptSchema.parse(
      attempt(1, { phase: 'initial', progressionPolicy: 'skills-v1' }),
    );
    expect(progressionEvidence(legacy)).toBe(true);
    expect(skillProgress([legacy]).has('ja-en-type')).toBe(true);
  });

  it('survives a v0.14.1 device restoring or synchronizing the library (mixed versions)', async () => {
    const f = await seed(15);
    const group = await introduceFirstGroup();
    const difficult = f.words.slice(0, 3);
    // Manual marks: synthetic failure histories have no sessions and would not pass validation.
    for (const word of difficult) await db.words.update(word.id, { manuallyDifficult: true });
    const members = (await db.words.bulkGet(f.words.map((w) => w.id))).filter(
      (word): word is Word => !!word,
    );
    const before = await evidence(members);
    const finished = await startSession(packDifficultConfig(f.settings.config, packId, group.id));
    await answerAll(finished.id);
    // A session still in progress when the old device takes over.
    const open = await startSession(packDifficultConfig(f.settings.config, packId, group.id));

    // A v0.14.1 device parses the library with schemas that drop every field it does not know.
    // It keeps IDs verbatim, and its full upload or restored backup is what this device receives.
    await restoreBackup(asOlderClient(await createBackup()));
    const reopened = (await db.sessions.get(open.id))!;
    expect(reopened.config.isolated).toBeUndefined();
    expect(isolatedSessionId(reopened.id)).toBe(true);
    await answerAll(open.id);

    const after = await evidence(members);
    const practiced = after.attempts.filter((a) => [finished.id, open.id].includes(a.sessionId));
    expect(practiced.length).toBeGreaterThan(5);
    expect(practiced.some(progressionEvidence)).toBe(false);
    expect(after.preparation.percent).toBe(before.preparation.percent);
    expect(after.stage.nextGroupUnlock?.percent).toBe(before.stage.nextGroupUnlock?.percent);
    expect(after.learning).toEqual(before.learning);
    expect(after.accuracy).toBe(before.accuracy);
    const none = wordMetrics([]);
    for (const word of members) {
      const [a, b] = [after.metrics.get(word.id) ?? none, before.metrics.get(word.id) ?? none];
      expect(a.status).toBe(b.status);
      expect(a.weakSkills).toEqual(b.weakSkills);
      expect(a.objectives.balanced.label).toBe(b.objectives.balanced.label);
    }
  });
});

describe('difficult-word launch paths respect pack introductions (D10)', () => {
  async function scenario() {
    const f = await seed(15);
    const group = await introduceFirstGroup();
    const introduced = new Set(Object.keys(group.introduced));
    const future = f.words.find((word) => !introduced.has(word.id))!;
    await makeDifficult(f.words[0]);
    await makeDifficult(future);
    // A second pack without a learning journey imposes no introduction order.
    const other = { ...f.packs[1], id: 'other-pack', name: 'Other pack' };
    const loose = { ...f.words[14], id: 'loose-word', packIds: [other.id] };
    await db.packs.put(other);
    await db.words.put(loose);
    await makeDifficult(loose);
    return { f, future, other, loose };
  }
  const targets = (s: Session) => new Set(s.questions.flatMap((q) => scoredIds(q)));
  const shown = (s: Session) =>
    new Set(s.questions.flatMap((q) => [...q.targets, ...q.choices].map((item) => item.id)));

  it('Practice setup with selected packs never shows words a selected pack has not introduced', async () => {
    const { f, future, other, loose } = await scenario();
    const session = await startSession(
      difficultPracticeConfig(f.settings.config, [packId, other.id]),
    );
    expect(isolatedSessionId(session.id)).toBe(true);
    expect(session.config.introducedOnly).toBe(true);
    expect(targets(session)).toEqual(new Set([f.words[0].id, loose.id]));
    expect(shown(session).has(future.id)).toBe(false);
  });

  it('the engine enforces the limit for any isolated launch over packs', async () => {
    const { f, future } = await scenario();
    // A launcher that forgets the restriction still cannot reach future vocabulary.
    const session = await startSession({
      ...quickPractice(f.settings.config),
      packIds: [packId],
      selection: 'weak',
      unlimited: false,
      isolated: true,
    });
    expect(targets(session)).toEqual(new Set([f.words[0].id]));
    expect(shown(session).has(future.id)).toBe(false);
  });

  it('library-wide difficult practice stays unrestricted', async () => {
    const { f, future, loose } = await scenario();
    const session = await startSession(difficultPracticeConfig(f.settings.config, []));
    expect(session.config.introducedOnly).toBeUndefined();
    expect(targets(session)).toEqual(new Set([f.words[0].id, future.id, loose.id]));
  });

  it('an edit during multi-pack practice keeps the questions of every selected pack', async () => {
    const { f, other, loose } = await scenario();
    const session = await startSession({
      ...difficultPracticeConfig(f.settings.config, [packId, other.id]),
      count: 6,
      exercises: ['ja-en-type'],
    });
    session.questions.sort(
      (a, b) => Number(scoredIds(a).includes(loose.id)) - Number(scoredIds(b).includes(loose.id)),
    );
    await db.sessions.put(session);
    const before = session.questions.slice(1).flatMap((q) => scoredIds(q));
    expect(before).toContain(loose.id);
    await refreshFutureQuestions();
    const after = (await db.sessions.get(session.id))!.questions.slice(1).flatMap(scoredIds);
    expect(after).toEqual(before);
  });

  it('availability uses the same rule', async () => {
    const { f, future, other, loose } = await scenario();
    const learning = await db.packLearning.get(packId);
    const allowed = introducedInPacks(
      await db.words.toArray(),
      [learning, undefined],
      [packId, other.id],
    );
    expect(allowed.has(f.words[0].id)).toBe(true);
    expect(allowed.has(loose.id)).toBe(true);
    expect(allowed.has(future.id)).toBe(false);
  });
});

function scoredIds(q: Session['questions'][number]) {
  return q.targets.filter((t) => !q.matchingSupportIds?.includes(t.id)).map((t) => t.id);
}

/** The library as a v0.14.1 client writes it: v0.14.2's only new field, `config.isolated`, is gone. */
function asOlderClient(backup: Backup) {
  const copy = JSON.parse(JSON.stringify(backup)) as Backup;
  for (const session of copy.sessions) delete session.config.isolated;
  return copy;
}

describe('format 14 writer barrier (D11)', () => {
  const stores = () =>
    Object.fromEntries(
      db.tables.map((table) => [
        table.name,
        [table.schema.primKey.src, ...table.schema.indexes.map((index) => index.src)].join(','),
      ]),
    );

  it('cannot stop an older build on the same device: Dexie opens a newer database (A51)', async () => {
    // Recorded behavior, not a requirement: Dexie 4 answers a VersionError by opening the installed
    // version, and closes and reopens older connections around an upgrade. A local schema version
    // is therefore no writer barrier; format 14 protects the server copy only (D11).
    const name = `barrier-${crypto.randomUUID()}`;
    const older = new Dexie(name);
    older.version(14).stores(stores());
    await older.open();
    const newer = new Dexie(name);
    newer.version(15).stores(stores());
    try {
      await newer.open();
      const earned = { packId: 'p', groups: [{ id: 'g', nextGroupUnlocked: true }] };
      await older.table('packLearning').put(earned);
      expect(await newer.table('packLearning').get('p')).toEqual(earned);
      const later = new Dexie(name);
      later.version(14).stores(stores());
      await later.open();
      expect(later.isOpen()).toBe(true);
      expect(await later.table('packLearning').count()).toBe(1);
      later.close();
    } finally {
      older.close();
      newer.close();
      await Dexie.delete(name);
    }
  });

  it('writes the current format and restores format-13 backups without changing earned unlocks or history', async () => {
    const f = await seed(15);
    const group = await introduceFirstGroup();
    await db.packLearning.update(packId, (learning) => {
      learning.groups = learning.groups.map((g) =>
        g.id === group.id ? { ...g, nextGroupUnlocked: true } : g,
      );
    });
    await db.words.update(f.words[0].id, { manuallyDifficult: true });
    const ordinary = await startSession({
      ...quickPractice(f.settings.config),
      packIds: [packId],
      count: 3,
    });
    await answerAll(ordinary.id);
    const before = await createBackup();
    expect(before.version).toBe(16);
    // A backup written by v0.14.1 differs only in its format number.
    const legacy = JSON.parse(JSON.stringify({ ...before, version: 13 }));
    await db.packLearning.clear();
    await restoreBackup(legacy);
    const after = await createBackup();
    expect(after.version).toBe(16);
    for (const table of ['packLearning', 'sessions', 'attempts', 'words', 'studyTime'] as const)
      expect(after[table]).toEqual(before[table]);
    expect(
      after.packLearning.find((l) => l.packId === packId)?.groups.find((g) => g.id === group.id)
        ?.nextGroupUnlocked,
    ).toBe(true);
    expect(after.attempts.every(progressionEvidence)).toBe(true);
  });

  it('refuses a library from a newer format without changing local data', async () => {
    await seed(15);
    const before = await createBackup();
    await expect(restoreBackup({ ...before, version: 17 })).rejects.toThrow(
      'Update Kotoba to open data saved by a newer version. Local data is preserved.',
    );
    expect({ ...(await createBackup()), exportedAt: '' }).toEqual({ ...before, exportedAt: '' });
  });
});
