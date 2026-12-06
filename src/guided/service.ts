import {
  availablePackExamples,
  groupFrontier,
  introducedThrough,
  recordGroupUnlock,
} from './progression';
import { packPreparation } from '../progression/policy';
import { guidedQuestionsWithin, recoverLearning } from './lifecycle';
import { packSessionId, touchPackActivity } from './activity';
import { reconcileHistoricalReviews } from './reconcile';
import { db } from '../db/database';
import { readUndoGuard, sealLearning } from '../practice/undo';
import { now, uid, type Attempt, type Example, type Session, type Word } from '../domain/models';
import { groupAttempts } from '../analytics/metrics';
import { missedPractice, generateQuestions } from '../practice/engine';
import {
  guidedPreferencesSchema,
  type GuidedPreferences,
  type LearningGroup,
  type PackLearning,
} from './models';
import {
  completedIds,
  encountered,
  guidedConfig,
  introducedIds,
  orderedMembers,
  planGuidedQuestions,
} from './policy';

// All mutations read fresh state inside a serialized transaction, including duplicate clicks/tabs.
const transaction = <T>(work: () => Promise<T>) => db.transaction('rw', db.tables, work);
async function context(packId: string) {
  const pack = await db.packs.get(packId);
  if (!pack) throw new Error('This pack no longer exists.');
  const words = orderedMembers(
    await db.words.where('packIds').equals(packId).toArray(),
    packId,
    pack.wordOrder,
  );
  const learning = await db.packLearning.get(packId);
  return { pack, words, learning };
}
export async function saveGuidedPreferences(
  packId: string,
  preferences: Partial<GuidedPreferences>,
) {
  await transaction(async () => {
    const { learning } = await context(packId);
    await db.packLearning.put({
      version: 1,
      packId,
      groups: [],
      completedCollection: false,
      packDeleted: false,
      deletedVocabularyIds: [],
      ...learning,
      preferences: guidedPreferencesSchema.parse({ ...learning?.preferences, ...preferences }),
    });
  });
}
async function learningContext(packId: string, includeEvidence = true) {
  const { words, learning: saved } = await context(packId);
  const [sessions, attempts, examples] = await Promise.all([
    db.sessions.toArray(),
    includeEvidence ? db.attempts.toArray() : [],
    includeEvidence ? db.examples.toArray() : [],
  ]);
  const learning = recoverLearning(saved, words, sessions);
  const frontier = groupFrontier(learning, words, examples, () =>
    packPreparation(words, attempts, examples),
  );
  return { words, saved, learning, sessions, attempts, examples, frontier };
}

async function parkOtherGroups(
  learning: PackLearning,
  group: LearningGroup | undefined,
  sessions: Session[],
) {
  for (const other of sessions) {
    if (
      other.status !== 'active' ||
      other.guided?.packId !== learning.packId ||
      other.guided?.groupId === group?.id
    )
      continue;
    const owner = learning.groups.find((item) => item.id === other.guided?.groupId);
    if (owner?.phase !== 'complete' && owner && other.guided.phase !== 'difficult') {
      owner.resumeSessionId = other.id;
      owner.deferred = true;
    }
    await endInvalidSession(other);
  }
}

export async function startLearning(packId: string, next = false) {
  await transaction(async () => {
    const {
      words,
      saved,
      learning: repaired,
      sessions,
      attempts,
      frontier,
    } = await learningContext(packId);
    const learning: PackLearning = repaired ?? {
      version: 1,
      packId,
      preferences: guidedPreferencesSchema.parse({}),
      groups: [],
      completedCollection: false,
      packDeleted: false,
      deletedVocabularyIds: [],
    };
    const last = frontier?.group;
    const resume =
      last?.phase !== 'complete' ? last : next && frontier?.ready ? frontier.next : undefined;
    if (resume) {
      if (resume !== last && last) last.nextGroupUnlocked = true;
      await touchPackActivity([packId]);
      await parkOtherGroups(learning, resume, sessions);
      if (resume.resumeSessionId) {
        const session = sessions.find((row) => row.id === resume.resumeSessionId);
        if (session?.status === 'abandoned' && session.index < session.questions.length)
          await db.sessions.update(session.id, { status: 'active', endedAt: undefined });
      }
      if (resume.finishedEarly || resume.resumeSessionId || resume.deferred || repaired !== saved)
        await db.undoCheckpoints.delete('guided:' + packId);
      resume.resumeSessionId = undefined;
      resume.finishedEarly = false;
      delete resume.deferred;
      await db.packLearning.put(learning);
      return;
    }
    if (last && (!next || !frontier?.ready)) return;
    if (
      sessions.some(
        (session) =>
          session.status === 'active' && !session.guided && packSessionId(session) === packId,
      )
    )
      return;
    const assigned = new Set(learning.groups.flatMap((group) => group.wordIds));
    const candidates = words
      .filter((word) => !assigned.has(word.id))
      .slice(0, learning.preferences.groupSize);
    if (!candidates.length) return;
    if (last) last.nextGroupUnlocked = true;
    await touchPackActivity([packId]);
    // Moving on ends optional review of the previous completed group.
    for (const session of await db.sessions.bulkGet(last?.sessionIds ?? []))
      if (session?.status === 'active' && session.guided?.phase === 'difficult')
        await endInvalidSession(session);
    const shared = new Set((await db.packLearning.toArray()).flatMap((p) => [...introducedIds(p)]));
    const evidence = groupAttempts(attempts);
    const group: LearningGroup = {
      id: uid(),
      wordIds: candidates.map((w) => w.id),
      introduced: {},
      phase: 'discover',
      sessionIds: [],
      checkSkipped: false,
      finishedEarly: false,
    };
    for (const word of candidates)
      if (encountered(word, evidence.get(word.id) ?? [], shared))
        group.introduced[word.id] = { source: 'shared' };
    await db.undoCheckpoints.delete(`guided:${packId}`);
    learning.groups.push(group);
    await db.packLearning.put(learning);
  });
  await syncLearning(packId);
}
export async function revealIntroduction(packId: string, groupId: string, wordId: string) {
  await transaction(async () => {
    const { learning, words, frontier } = await learningContext(packId, false);
    const group = frontier?.group;
    if (
      !learning ||
      !group ||
      group.id !== groupId ||
      group.phase !== 'discover' ||
      group.finishedEarly
    )
      return;
    const next = group.wordIds.find(
      (id) => words.some((w) => w.id === id) && !group.introduced[id],
    );
    if (next !== wordId) return;
    await touchPackActivity([packId]);
    group.revealedWordId = wordId;
    await db.packLearning.put(learning);
  });
}
export async function rateIntroduction(
  packId: string,
  groupId: string,
  wordId: string,
  familiarity: Word['familiarity'],
) {
  if (!familiarity) return;
  const finishedDiscovery = await transaction(async () => {
    const { learning, words, frontier } = await learningContext(packId, false);
    const group = frontier?.group;
    if (
      !learning ||
      !group ||
      group.id !== groupId ||
      group.phase !== 'discover' ||
      group.finishedEarly ||
      group.revealedWordId !== wordId ||
      group.introduced[wordId] ||
      !words.some((w) => w.id === wordId)
    )
      return;
    await touchPackActivity([packId]);
    // Post-answer familiarity is deliberately not a retrieval attempt.
    const before = structuredClone(learning);
    const word = await db.words.get(wordId);
    group.introduced[wordId] = { source: 'discovered', familiarity };
    group.revealedWordId = undefined;
    await db.words.update(wordId, { familiarity, updatedAt: now() });
    await db.packLearning.put(learning);
    await db.undoCheckpoints.put({
      scope: `guided:${packId}`,
      learning: before,
      expectedLearning: learning,
      word,
      expectedWord: await db.words.get(wordId),
      guard: await readUndoGuard(),
      createdSessions: [],
    });
    return words.every((word) => !group.wordIds.includes(word.id) || group.introduced[word.id]);
  });
  if (finishedDiscovery) await syncLearning(packId);
}
function makeSession(
  learning: PackLearning,
  group: LearningGroup,
  questions: Session['questions'],
  config: Session['config'],
  phase: NonNullable<Session['guided']>['phase'],
): Session {
  return {
    id: uid(),
    config,
    seed: Math.floor(Math.random() * 2 ** 31),
    startedAt: now(),
    status: 'active',
    questions,
    index: 0,
    resolved: [],
    hintedQuestionIds: [],
    planned: questions.reduce((n, q) => n + q.targets.length, 0),
    guided: { packId: learning.packId, groupId: group.id, phase },
  };
}
async function endInvalidSession(session: Session) {
  await db.sessions.update(session.id, {
    status: 'abandoned',
    endedAt: now(),
    revision: (session.revision ?? 0) + 1,
  });
}
async function sync(
  learning: PackLearning,
  words: Word[],
  group: LearningGroup,
  attempts: Attempt[],
  allExamples: Example[],
) {
  if (group.finishedEarly || group.resumeSessionId) return;
  const liveIds = new Set(words.map((w) => w.id));
  const current = group.wordIds.flatMap((id) => words.find((word) => word.id === id) ?? []);
  const introduced = introducedThrough(learning, group);
  const allowed = new Set(words.filter((w) => introduced.has(w.id)).map((w) => w.id));
  const sessions = await db.sessions.bulkGet(group.sessionIds);
  const active = sessions.find((s) => s?.status === 'active');
  if (active) {
    if (guidedQuestionsWithin(active, allowed)) return;
    await endInvalidSession(active);
  }
  if (group.phase === 'complete') {
    const completed = completedIds(learning, attempts);
    if (words.every((w) => completed.has(w.id))) learning.completedCollection = true;
    await recordGroupUnlock(learning, words, allExamples, attempts);
    await db.packLearning.put(learning);
    return;
  }
  if (!current.length) {
    group.phase = 'complete';
    await db.packLearning.put(learning);
    return;
  }
  if (current.some((word) => !group.introduced[word.id])) group.phase = 'discover';
  if (group.phase === 'discover') {
    const next = group.wordIds.find((id) => liveIds.has(id) && !group.introduced[id]);
    if (next) {
      if (group.revealedWordId !== next) group.revealedWordId = undefined;
      await db.packLearning.put(learning);
      return;
    }
    group.phase = 'practice';
  }
  const examples = availablePackExamples(
    allExamples,
    words,
    words.filter((word) => allowed.has(word.id)),
  );
  const previous = words.filter((w) => allowed.has(w.id) && !group.wordIds.includes(w.id));
  for (const phase of ['practice', 'check'] as const) {
    if (group.phase !== phase) continue;
    const phaseSessions = sessions.filter((s) => s?.guided?.phase === phase);
    // An explicitly finished phase is allowed to be incomplete. Report actual attempts only.
    if (phaseSessions.some((s) => s?.status === 'completed')) {
      group.phase = phase === 'practice' ? 'check' : 'complete';
      continue;
    }
    const phaseIds = new Set(phaseSessions.flatMap((s) => (s ? [s.id] : [])));
    const covered = new Set(
      attempts.filter((a) => phaseIds.has(a.sessionId)).map((a) => a.vocabularyId),
    );
    const remaining = current.filter((w) => !covered.has(w.id));
    if (!remaining.length) {
      group.phase = phase === 'practice' ? 'check' : 'complete';
      continue;
    }
    const config = guidedConfig(
      learning.preferences,
      learning.packId,
      [...allowed],
      phase === 'check',
    );
    const reviewCounts = new Map<string, number>();
    const sessionGroups = new Map(
      learning.groups.flatMap((g) => g.sessionIds.map((id) => [id, new Set(g.wordIds)] as const)),
    );
    for (const a of attempts) {
      const ownGroup = sessionGroups.get(a.sessionId);
      if (ownGroup && !ownGroup.has(a.vocabularyId))
        reviewCounts.set(a.vocabularyId, (reviewCounts.get(a.vocabularyId) ?? 0) + 1);
    }
    const questions = planGuidedQuestions(
      remaining,
      previous,
      attempts,
      examples,
      learning.preferences,
      config,
      Math.floor(Math.random() * 2 ** 31),
      phase === 'check',
      reviewCounts,
    );
    if (!questions.length) {
      group.phase = phase === 'practice' ? 'check' : 'complete';
      continue;
    }
    const session = makeSession(learning, group, questions, config, phase);
    await db.sessions.add(session);
    group.sessionIds.push(session.id);
    break;
  }
  const completed = completedIds(learning, attempts);
  if (group.phase === 'complete' && words.every((w) => completed.has(w.id)))
    learning.completedCollection = true;
  await recordGroupUnlock(learning, words, allExamples, attempts);
  await db.packLearning.put(learning);
}
export async function syncLearning(packId: string) {
  await transaction(async () => {
    const { saved, learning, words, frontier, sessions, attempts, examples } =
      await learningContext(packId);
    if (!learning || !frontier) return;
    const group = frontier.group;
    const before = structuredClone(saved);
    const repaired = reconcileHistoricalReviews(sessions, [learning]);
    const changed = repaired.filter((s, i) => s !== sessions[i]);
    if (changed.length) await db.sessions.bulkPut(changed);
    await parkOtherGroups(learning, group, repaired);
    let deferred = false;
    if (group.phase !== 'complete') {
      for (const later of learning.groups.slice(learning.groups.indexOf(group) + 1)) {
        if (later.phase === 'complete' || later.deferred) continue;
        later.deferred = true;
        deferred = true;
      }
    }
    if (
      deferred ||
      learning !== saved ||
      sessions.some(
        (session) =>
          session.status === 'active' &&
          session.guided?.packId === packId &&
          session.guided.groupId !== group.id,
      )
    )
      await db.packLearning.put(learning);
    await sync(learning, words, group, attempts, examples);
    await sealLearning(packId, before);
  });
}

export async function finishGroup(
  packId: string,
  skipCheckOnly = false,
  groupId?: string,
  phase?: LearningGroup['phase'],
) {
  await transaction(async () => {
    const { learning, words, frontier, attempts, examples } = await learningContext(packId);
    const group = frontier?.group;
    if (!learning || !group || group.phase === 'complete') return;
    if ((groupId && groupId !== group.id) || (phase && phase !== group.phase)) return;
    if (skipCheckOnly && group.phase !== 'check') return;
    const phaseSessions = await db.sessions.bulkGet(group.sessionIds);
    if (
      phaseSessions.some(
        (session) => session?.guided?.phase === group.phase && session?.status === 'completed',
      )
    ) {
      await sync(learning, words, group, attempts, examples);
      return;
    }
    for (const session of phaseSessions)
      if (session?.status === 'active') {
        if (!skipCheckOnly) group.resumeSessionId = session.id;
        await endInvalidSession(session);
      }
    await touchPackActivity([packId]);
    await db.undoCheckpoints.delete('guided:' + packId);
    group.checkSkipped = skipCheckOnly;
    group.finishedEarly = !skipCheckOnly;
    if (skipCheckOnly) group.phase = 'complete';
    await db.packLearning.put(learning);
    if (skipCheckOnly) await sync(learning, words, group, attempts, examples);
  });
}
export async function practiceDifficult(packId: string, ids: string[], evidence: Attempt[]) {
  await transaction(async () => {
    const { learning, frontier, attempts } = await learningContext(packId);
    const group = frontier?.group;
    if (!learning || !group || group.phase !== 'complete') return;
    if ((await db.sessions.bulkGet(group.sessionIds)).some((s) => s?.status === 'active')) return;
    const allowed = frontier.allowed;
    const targets = allowed.filter((w) => ids.includes(w.id));
    if (!targets.length) return;
    const base = guidedConfig(
      learning.preferences,
      packId,
      targets.map((w) => w.id),
    );
    const failed = missedPractice(
      evidence.filter((a) => ids.includes(a.vocabularyId)),
      base,
    );
    // Untested words use objective-appropriate recall, never an unrelated saved preset.
    const questions = planGuidedQuestions(
      targets,
      [],
      attempts,
      frontier.availableExamples,
      learning.preferences,
      { ...base, maxRetries: 0 },
      73,
      true,
    );
    for (let i = 0; i < questions.length; i++) {
      const target = questions[i].targets[0];
      if (failed.preferredExercises?.[target.id]) {
        questions[i] = generateQuestions(
          allowed,
          {
            ...failed,
            packIds: [packId],
            count: 1,
            wordIds: targets.map((w) => w.id),
            maxRetries: 0,
          },
          i + 13,
          undefined,
          { targetIds: [target.id], examples: frontier.availableExamples, answerWords: allowed },
        )[0];
      }
    }
    const session = makeSession(
      learning,
      group,
      questions,
      { ...base, maxRetries: 0 },
      'difficult',
    );
    await db.sessions.add(session);
    group.sessionIds.push(session.id);
    await db.packLearning.put(learning);
  });
}
export function learningProgress(
  learning: PackLearning | undefined,
  words: Word[],
  attempts: Attempt[],
  sessionAttempts?: Map<string, Attempt[]>,
) {
  const introduced = introducedIds(learning);
  const practiced = completedIds(learning, attempts, sessionAttempts);
  return {
    introduced: words.filter((w) => introduced.has(w.id)).length,
    completed: words.filter((w) => practiced.has(w.id)).length,
    remaining: words.filter((w) => !introduced.has(w.id)).length,
  };
}
