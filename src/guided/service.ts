import {
  availablePackExamples,
  groupFrontier,
  groupPosition,
  introducedThrough,
  recordGroupUnlock,
} from './progression';
import { packPreparation } from '../progression/policy';
import { guidedQuestionsWithin, recoverLearning } from './lifecycle';
import { packSessionId, touchPackActivity } from './activity';
import { isActiveRecallCheck, reconcileHistoricalReviews } from './reconcile';
import { db } from '../db/database';
import { defaultPolicy, creditKey, readCredits } from '../progression/credit';
import { readDismissals } from '../progression/dismissals';
import { readUndoGuard, sealLearning } from '../practice/undo';
import { now, plannedCount, uid, type Session, type Word } from '../domain/models';
import { groupAttempts } from '../analytics/metrics';
import { emptyHistory, historyInTransaction } from '../analytics/attemptHistory';
import { allRows } from '../db/tableObserver';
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
  plannedGroups,
  planGuidedQuestions,
} from './policy';

// All mutations read fresh state inside a serialized transaction, including duplicate clicks/tabs.
const transaction = <T>(work: () => Promise<T>) => db.transaction('rw', db.library, work);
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
// recoverLearning only consults historical rows to restore saved pauses and retired checks.
// Never deserialize every completed session just to reveal or rate one word.
async function learningSessions(saved?: PackLearning) {
  const active = await db.sessions.where('status').equals('active').toArray();
  const ids = new Set(
    saved?.groups.flatMap((g) => [
      ...(g.finishedEarly ? g.sessionIds : []),
      ...(g.resumeSessionId ? [g.resumeSessionId] : []),
    ]),
  );
  for (const session of active) ids.delete(session.id);
  if (!ids.size) return active;
  const referenced = await db.sessions.bulkGet([...ids]);
  return [...active, ...referenced.filter((s): s is Session => !!s)];
}

async function learningContext(packId: string, includeEvidence = true) {
  const { words, learning: saved } = await context(packId);
  const [sessions, attempts, examples, credits] = await Promise.all([
    learningSessions(saved),
    includeEvidence ? historyInTransaction(db) : emptyHistory,
    includeEvidence ? allRows(db.examples) : [],
    readCredits(db.metadata),
  ]);
  const learning = recoverLearning(saved, words, sessions);
  const frontier = groupFrontier(learning, words, examples, (group) =>
    packPreparation(words, attempts, examples, undefined, credits, new Set(group.wordIds)),
  );
  return { words, saved, learning, sessions, attempts, examples, credits, frontier };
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
    if (owner?.phase !== 'complete' && owner && other.guided.phase === 'practice') {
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
    const candidates =
      plannedGroups(words, learning.groups, learning.preferences.groupSize)[0] ?? [];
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
/** Revealing and rating only consult started groups. Unassigned words cannot change
 * which of these groups is live, or which introduction is next. Recheck membership in
 * the write transaction, falling back to the pack index for long completed journeys. */
async function introductionContext(packId: string) {
  const [pack, saved] = await Promise.all([db.packs.get(packId), db.packLearning.get(packId)]);
  if (!pack) throw new Error('This pack no longer exists.');
  const ids = [...new Set(saved?.groups.flatMap((g) => g.wordIds))];
  const [rows, sessions] = await Promise.all([
    ids.length <= 128 ? db.words.bulkGet(ids) : db.words.where('packIds').equals(packId).toArray(),
    learningSessions(saved),
  ]);
  const words = rows.filter((w): w is Word => !!w && !w.archived && w.packIds.includes(packId));
  const learning = recoverLearning(saved, words, sessions);
  const position = groupPosition(learning, words);
  return { learning, words, group: position?.previous ?? position?.current };
}

export async function revealIntroduction(packId: string, groupId: string, wordId: string) {
  await transaction(async () => {
    const { learning, words, group } = await introductionContext(packId);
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
    const { learning, words, group } = await introductionContext(packId);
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
    const word = words.find((w) => w.id === wordId)!;
    group.introduced[wordId] = { source: 'discovered', familiarity };
    group.revealedWordId = undefined;
    await db.words.update(wordId, { familiarity, updatedAt: now() });
    // Already familiar grants the recognition preparation credit (D39); Undo removes it.
    if (familiarity === 'familiar') {
      const policy = (await db.settings.get('user'))?.familiarityPolicy ?? defaultPolicy;
      const at = now();
      await db.metadata.put({
        key: creditKey(wordId, packId),
        value: JSON.stringify({ ...policy, at }),
      });
    } else await db.metadata.delete(creditKey(wordId, packId));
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
    planned: plannedCount(questions),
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
async function sync(learning: PackLearning, words: Word[], group: LearningGroup) {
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
  if (group.phase !== 'complete') {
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
  }
  // Existing practice and intermediate reveals need no history or example scans.
  const [attempts, allExamples, credits] = await Promise.all([
    historyInTransaction(db),
    allRows(db.examples),
    readCredits(db.metadata),
  ]);
  if (group.phase === 'complete') {
    const completed = completedIds(learning, attempts);
    if (words.every((w) => completed.has(w.id))) learning.completedCollection = true;
    await recordGroupUnlock(learning, words, allExamples, attempts);
    await db.packLearning.put(learning);
    return;
  }
  const examples = availablePackExamples(
    allExamples,
    words,
    words.filter((word) => allowed.has(word.id)),
  );
  const previous = words.filter((w) => allowed.has(w.id) && !group.wordIds.includes(w.id));
  const practice = sessions.filter((session) => session?.guided?.phase === 'practice');
  const practiceIds = new Set(practice.flatMap((session) => session?.id ?? []));
  const bySession = groupAttempts(attempts, 'sessionId');
  const covered = new Set(
    [...practiceIds].flatMap((id) => (bySession.get(id) ?? []).map((a) => a.vocabularyId)),
  );
  const remaining = current.filter((word) => !covered.has(word.id));
  if (remaining.length && !practice.some((session) => session?.status === 'completed')) {
    const config = guidedConfig(learning.preferences, learning.packId, [...allowed]);
    const reviewCounts = new Map<string, number>();
    const sessionGroups = new Map(
      learning.groups.flatMap((g) => g.sessionIds.map((id) => [id, new Set(g.wordIds)] as const)),
    );
    for (const [id, ownGroup] of sessionGroups)
      for (const { vocabularyId } of bySession.get(id) ?? [])
        if (!ownGroup.has(vocabularyId))
          reviewCounts.set(vocabularyId, (reviewCounts.get(vocabularyId) ?? 0) + 1);
    const questions = planGuidedQuestions(
      remaining,
      previous,
      attempts,
      examples,
      learning.preferences,
      config,
      Math.floor(Math.random() * 2 ** 31),
      false,
      reviewCounts,
      credits,
      Object.entries(group.introduced)
        .filter(([, entry]) => entry.source === 'discovered')
        .at(-1)?.[0],
      await readDismissals(db.metadata),
    );
    if (questions.length) {
      const session = makeSession(learning, group, questions, config, 'practice');
      await db.sessions.add(session);
      group.sessionIds.push(session.id);
      await db.packLearning.put(learning);
      return;
    }
  }
  group.phase = 'complete';
  const completed = completedIds(learning, attempts);
  if (words.every((w) => completed.has(w.id))) learning.completedCollection = true;
  await recordGroupUnlock(learning, words, allExamples, attempts);
  await db.packLearning.put(learning);
}
export async function syncLearning(packId: string) {
  await transaction(async () => {
    const { saved, learning, words, frontier, sessions } = await learningContext(packId, false);
    if (!learning) return;
    const before = structuredClone(saved);
    const retired = sessions.map((session): Session =>
      isActiveRecallCheck(session, packId)
        ? { ...session, status: 'abandoned', revision: (session.revision ?? 0) + 1 }
        : session,
    );
    const repaired = reconcileHistoricalReviews(retired, [learning]);
    const changed = repaired.filter((session, index) => session !== sessions[index]);
    if (changed.length) await db.sessions.bulkPut(changed);
    if (!frontier) {
      if (learning !== saved) await db.packLearning.put(learning);
      return;
    }
    const group = frontier.group;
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
    await sync(learning, words, group);
    await sealLearning(packId, before);
  });
}

export async function finishGroup(
  packId: string,
  groupId?: string,
  phase?: LearningGroup['phase'],
) {
  await transaction(async () => {
    const { learning, words, frontier } = await learningContext(packId, false);
    const group = frontier?.group;
    if (!learning || !group || group.phase === 'complete') return;
    if ((groupId && groupId !== group.id) || (phase && phase !== group.phase)) return;
    const phaseSessions = await db.sessions.bulkGet(group.sessionIds);
    if (
      phaseSessions.some(
        (session) => session?.guided?.phase === group.phase && session?.status === 'completed',
      )
    ) {
      await sync(learning, words, group);
      return;
    }
    for (const session of phaseSessions)
      if (session?.status === 'active') {
        group.resumeSessionId = session.id;
        await endInvalidSession(session);
      }
    await touchPackActivity([packId]);
    await db.undoCheckpoints.delete('guided:' + packId);
    group.finishedEarly = true;
    await db.packLearning.put(learning);
  });
}
