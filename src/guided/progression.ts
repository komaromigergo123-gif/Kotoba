import {
  creditedAnswer,
  progressionEvidence,
  type Attempt,
  type Example,
  type Word,
} from '../domain/models';
import { guidedQuestionsWithin, recoverLearning } from './lifecycle';
import type { LearningGroup, PackLearning } from './models';
import { introducedIds } from './policy';
import { formatScore, packExamUnlocked, packPreparation } from '../progression/policy';
import { packExamHistory } from '../progression/examHistory';
import { groupAttempts, recentAccuracy } from '../analytics/metrics';
import { packSessionId, sessionProgress, sessionResumeAction } from './activity';
import { historyInTransaction, type Evidence } from '../analytics/attemptHistory';
import { allRows } from '../db/tableObserver';
import { activeSessions, questionCount, type SavedSession } from '../domain/savedSession';
import { packExerciseEligibility } from '../progression/skills';
import { db } from '../db/database';
import { noCredits, readCredits } from '../progression/credit';

export const NEXT_GROUP_THRESHOLD = 40;

type Preparation = ReturnType<typeof packPreparation>;

// Overview and unlock checks consult many groups against one immutable preparation result.
// Index once, retaining the original pack order even when a started group has since moved.
const preparationPositions = new WeakMap<Preparation['entries'], Map<string, number>>();
export function groupPreparation(group: Pick<LearningGroup, 'wordIds'>, preparation: Preparation) {
  const ids = new Set(group.wordIds);
  let positions = preparationPositions.get(preparation.entries);
  if (!positions) {
    positions = new Map(preparation.entries.map(({ word }, i) => [word.id, i]));
    preparationPositions.set(preparation.entries, positions);
  }
  const entries = Array.from(ids, (id) => positions.get(id))
    .filter((i): i is number => i !== undefined)
    .sort((a, b) => a - b)
    .map((i) => preparation.entries[i]);
  let sum = 0;
  let ready = 0;
  for (const entry of entries) {
    sum += entry.percent;
    if (!entry.remaining.length) ready++;
  }
  return { entries, percent: entries.length ? sum / entries.length : 0, ready };
}

/** The introduced scope of pack difficult-word practice (D10), the same scope the session uses. */
export function difficultScope(learning: PackLearning | undefined, groupId?: string) {
  const group = learning?.groups.find((item) => item.id === groupId);
  return {
    groupId: group?.id,
    introduced: learning && group ? introducedThrough(learning, group) : introducedIds(learning),
  };
}

/**
 * Words difficult-word practice over selected packs may show in any role (D10): a pack's
 * introduced words, or all its words when the pack has no learning journey. Shared by the
 * session engine and every launch surface, so availability matches what a session can use.
 */
export function introducedInPacks(
  words: Word[],
  learnings: (PackLearning | undefined)[],
  packIds: string[],
) {
  const allowed = new Set<string>();
  packIds.forEach((packId, index) => {
    const learning = learnings[index];
    const introduced = learning && introducedIds(learning);
    for (const word of words)
      if (word.packIds.includes(packId) && (!introduced || introduced.has(word.id)))
        allowed.add(word.id);
  });
  return allowed;
}

export function remainingWords({ entries, ready }: Pick<Preparation, 'entries' | 'ready'>) {
  const total = entries.length;
  if (!total) return '';
  return ready === total
    ? 'All words ready'
    : `${total - ready} of ${total} ${total === 1 ? 'word' : 'words'} remaining`;
}

export const preparationPercent = (percent: number) => `${Math.floor(percent)}%`;

export function availablePackExamples(examples: Example[], members: Word[], allowed: Word[]) {
  if (members.length === allowed.length) return examples;
  const ids = new Set(allowed.map((word) => word.id));
  const future = members.filter((word) => !ids.has(word.id));
  const futureIds = new Set(future.map((word) => word.id));
  const forms = new Set(
    future
      .flatMap((word) => [word.japanese, ...word.acceptedJapanese])
      .map((form) => form.normalize('NFKC')),
  );
  for (const word of allowed)
    for (const form of [word.japanese, ...word.acceptedJapanese])
      forms.delete(form.normalize('NFKC'));
  return examples.filter(
    (example) =>
      !example.vocabularyIds.some((id) => futureIds.has(id)) &&
      !futureIds.has(example.targetVocabularyId ?? '') &&
      ![
        ...(example.distractors ?? []),
        ...example.segments.flatMap((part) => part.acceptedAnswers),
      ].some((answer) => forms.has(answer.normalize('NFKC'))),
  );
}

export function canIntroduceNext(
  group: LearningGroup,
  preparation: Preparation,
  allowed: Word[],
  examples: Example[],
) {
  if (group.phase !== 'complete') return false;
  const { entries, percent } = groupPreparation(group, preparation);
  const introduced = new Set(allowed.map((word) => word.id));
  // An empty or incomplete scope cannot prove that the available work is exhausted.
  if (!entries.length || entries.some(({ word }) => !introduced.has(word.id))) return false;
  // Combining weighted fractions can put a mathematically exact 40% a few
  // floating-point units below 40. Compare at arithmetic precision.
  const arithmeticError = Number.EPSILON * NEXT_GROUP_THRESHOLD * entries.length;
  if (group.nextGroupUnlocked || percent >= NEXT_GROUP_THRESHOLD - arithmeticError) return true;
  const eligible = packExerciseEligibility(allowed);
  const byWord = examplesByTarget(examples);
  // A changed pool can leave only exercises whose partners or authored answers
  // are still in future groups. Keep the score honest and allow learning to proceed.
  return entries.every(({ word, remaining }) =>
    remaining.every((id) => !eligible(id, word, byWord.get(word.id) ?? [])),
  );
}

/**
 * The newest group's real preparation (v0.17.0, 21A), shown against the 40% unlock marker. Like
 * every displayed percentage it is rounded down, but a score at the gate within arithmetic error
 * reads as the gate it has reached.
 */
export const groupPreparationPercent = (preparation: number) =>
  Math.min(100, Math.max(0, Math.floor(preparation + 1e-9)));

/**
 * Learner-facing progress names. Preparation progress (v0.17.0, 15A; Exam readiness before) is
 * earned coverage and never falls; Recent accuracy is shown beside it.
 */
export const NEXT_GROUP_UNLOCK_LABEL = 'Next group';
export const EXAM_READINESS_LABEL = 'Preparation progress';
/** Marks the change from a group's practice to the whole pack's exam preparation (10A). */
export const MIXED_PREPARATION_LABEL = 'Mixed exam preparation';

export function introducedThrough(learning: PackLearning, group: LearningGroup) {
  return new Set(
    learning.groups
      .slice(0, learning.groups.indexOf(group) + 1)
      .flatMap((item) => Object.keys(item.introduced)),
  );
}

export function groupPosition(learning: PackLearning | undefined, members: Word[]) {
  const live = new Set(members.map((word) => word.id));
  const groups = learning?.groups.filter((group) => group.wordIds.some((id) => live.has(id))) ?? [];
  if (!learning || !groups.length) return undefined;
  const incomplete = groups.findIndex((group) => group.phase !== 'complete');
  const current = incomplete < 0 ? groups.at(-1)! : groups[incomplete];
  const previous = incomplete > 0 ? groups[incomplete - 1] : undefined;

  return {
    live,
    current,
    previous: previous && (!previous.nextGroupUnlocked || current.deferred) ? previous : undefined,
  };
}

function currentSession(
  packId: string,
  sessions: SavedSession[],
  group: LearningGroup | undefined,
  activeScope: Set<string>,
) {
  return activeSessions(sessions).find(
    (session) =>
      packSessionId(session) === packId &&
      (!session.guided ||
        (session.guided.phase !== 'check' &&
          session.guided.groupId === group?.id &&
          (group.phase !== 'complete' || session.guided.phase === 'difficult') &&
          guidedQuestionsWithin(session, activeScope))),
  );
}

/** A learner answering a question needs the live scope, never a full exam and readiness report.
 * Keep the same recovery, gate and question checks as packProgression. */
export function guidedActivity(
  packId: string,
  members: Word[],
  saved: PackLearning | undefined,
  sessions: SavedSession[],
) {
  const learning = recoverLearning(saved, members, sessions);
  const position = groupPosition(learning, members);
  if (!learning || !position) return;
  const group = position.previous ?? position.current;
  const scope = introducedThrough(learning, group);
  const active = currentSession(
    packId,
    sessions,
    group,
    new Set([...scope].filter((id) => position.live.has(id))),
  );
  const discovering = group.phase === 'discover' && !group.finishedEarly && !group.resumeSessionId;
  if (!active?.guided && !discovering) return;
  const introduced = introducedIds(learning);
  return {
    active: active?.guided ? active : undefined,
    group,
    groupNumber: learning.groups.indexOf(group) + 1,
    coverage: members.reduce((n, w) => n + Number(introduced.has(w.id)), 0),
  };
}

/** Choose the first incomplete activity or unmet gate in saved group order. */
export function groupFrontier(
  learning: PackLearning | undefined,
  members: Word[],
  examples: Example[],
  /** The preparation of at least this group's words. */
  preparation: (group: LearningGroup) => Preparation,
) {
  const position = groupPosition(learning, members);
  if (!learning || !position) return;
  const { live, current, previous } = position;

  function scope(group: LearningGroup) {
    const introduced = introducedThrough(learning!, group);
    const allowed = members.filter((word) => introduced.has(word.id));
    return { group, allowed, availableExamples: availablePackExamples(examples, members, allowed) };
  }

  if (previous) {
    const frontier = scope(previous);
    return {
      ...frontier,
      next: current,
      count: current.wordIds.filter((id) => live.has(id) && !current.introduced[id]).length,
      ready: canIntroduceNext(
        previous,
        preparation(previous),
        frontier.allowed,
        frontier.availableExamples,
      ),
    };
  }
  const frontier = scope(current);
  const assigned = new Set(learning.groups.flatMap((group) => group.wordIds));
  const count =
    current.phase === 'complete'
      ? Math.min(
          learning.preferences.groupSize,
          members.filter((word) => !assigned.has(word.id)).length,
        )
      : 0;
  return {
    ...frontier,
    next: undefined,
    count,
    ready:
      count > 0 &&
      canIntroduceNext(current, preparation(current), frontier.allowed, frontier.availableExamples),
  };
}

function examplesByTarget(examples: Example[]) {
  const byWord = new Map<string, Example[]>();
  for (const example of examples) {
    if (!example.targetVocabularyId) continue;
    const items = byWord.get(example.targetVocabularyId) ?? [];
    items.push(example);
    byWord.set(example.targetVocabularyId, items);
  }
  return byWord;
}

export type PackNext =
  | 'empty'
  | 'resume'
  | 'finish-intro'
  | 'introduce'
  | 'group-practice'
  | 'prepare'
  | 'exam'
  | 'exam-review'
  | 'learned';

/** The pack's own status shown beneath an ongoing session on the pack card. */
export interface PackStatus {
  label: string;
  percent?: number;
  detail?: string;
}

export function packProgression(
  packId: string,
  members: Word[],
  saved: PackLearning | undefined,
  sessions: SavedSession[],
  attempts: Evidence,
  examples: Example[],
  attemptsBySession?: Map<string, Attempt[]>,
  credits: ReadonlySet<string> = noCredits,
) {
  const learning = recoverLearning(saved, members, sessions);
  const introduced = introducedIds(learning);
  const allowed = members.filter((word) => introduced.has(word.id));
  const pending = members.filter((word) => !introduced.has(word.id));
  const preparation = packPreparation(members, attempts, examples, undefined, credits);
  const frontier = groupFrontier(learning, members, examples, () => preparation);
  const group = frontier?.group;
  const groupProgress = group && groupPreparation(group, preparation);
  const allIntroduced = !pending.length;
  const exams = packExamHistory(
    packId,
    members,
    examples,
    sessions,
    attemptsBySession ?? groupAttempts(attempts, 'sessionId'),
  );
  const unlocked = packExamUnlocked(
    packId,
    members,
    attempts,
    sessions,
    allIntroduced,
    preparation.ready,
  );
  const active = currentSession(
    packId,
    sessions,
    group,
    new Set(frontier?.allowed.map((w) => w.id)),
  );
  const availableExamples = frontier?.availableExamples ?? examples;
  const groupNumber = group && learning ? learning.groups.indexOf(group) + 1 : 0;
  const nextNumber =
    frontier?.next && learning
      ? learning.groups.indexOf(frontier.next) + 1
      : (learning?.groups.length ?? 0) + 1;
  const nextCount = frontier?.count ?? 0;
  const nextGroup = frontier?.next;
  function groupAction(candidate: LearningGroup) {
    if (candidate.phase === 'discover') return 'Resume introduction';
    const savedPractice = sessions.some(
      (session) =>
        session.guided?.phase === 'practice' &&
        session.guided.groupId === candidate.id &&
        session.index < questionCount(session) &&
        (session.status === 'active' ||
          (session.status === 'abandoned' && session.id === candidate.resumeSessionId)),
    );
    return savedPractice ? 'Resume practice' : 'Practice';
  }
  const interrupted =
    nextGroup &&
    (nextGroup.finishedEarly ||
      nextGroup.revealedWordId ||
      nextGroup.resumeSessionId ||
      Object.keys(nextGroup.introduced).length > 0);
  const nextGroupUnlock =
    groupProgress && frontier?.group.phase === 'complete' && (frontier.next || nextCount > 0)
      ? {
          percent: groupPreparationPercent(groupProgress.percent),
          ready: frontier.ready,
          detail: frontier.ready
            ? `Group ${nextNumber} is ready to ${interrupted ? 'resume' : 'introduce'}`
            : nextCount
              ? `Group ${nextNumber} · ${nextCount} new ${nextCount === 1 ? 'word' : 'words'}`
              : `Group ${nextNumber} · Introduction paused`,
        }
      : undefined;
  const learned = exams.learned && unlocked;
  // A failed retake never replaces the pass it follows (23A).
  const latest = learned ? exams.learnedResult : exams.completed[0];
  const examDetail =
    latest && `Exam · ${formatScore(latest.result.score)}% · Grade ${latest.result.grade}`;
  const info = {
    learning,
    group,
    groupNumber,
    groupProgress,
    allowed,
    pending,
    preparation,
    exams,
    unlocked,
    active,
    availableExamples,
    practiceWords: frontier?.allowed ?? allowed,
    nextGroupUnlock,
    /** The pack's latest checked answers, beside its earned preparation (15A). */
    recent: recentAccuracy(
      attempts,
      members.map((word) => word.id),
    ),
    // Shown whatever else is active; the card asks how to switch (v0.14.5).
    canRetake: unlocked && exams.history.length > 0,
  };
  function stage(next: PackNext, label: string, action: string, percent?: number, detail?: string) {
    return {
      ...info,
      next,
      label,
      action,
      percent,
      detail,
      session: undefined as ReturnType<typeof sessionProgress> | undefined,
      status: undefined as PackStatus | undefined,
    };
  }
  if (active) {
    const action = sessionResumeAction(active);
    // An ongoing card shows the session's real progress and the pack's own status beneath it
    // (v0.16.6, issue #18 §5), never an empty block or an invented percentage.
    const settled = settledStage();
    const status: PackStatus | undefined =
      settled.percent !== undefined && !nextGroupUnlock
        ? { label: settled.label, percent: settled.percent, detail: settled.detail }
        : settled.next === 'exam' || settled.next === 'exam-review' || settled.next === 'learned'
          ? { label: settled.label }
          : nextGroupUnlock || !members.length
            ? undefined
            : {
                label: EXAM_READINESS_LABEL,
                percent: preparation.percent,
                detail: remainingWords(preparation),
              };
    return {
      ...stage(
        'resume',
        action === 'Resume exam' ? 'Exam in progress' : 'Practice in progress',
        action,
        undefined,
        learned ? examDetail : undefined,
      ),
      session: sessionProgress(active),
      status,
    };
  }
  return settledStage();

  /** The stage without an ongoing session. */
  function settledStage() {
    if (!members.length) return stage('empty', 'Not started', 'Add word');
    if (group && group.phase !== 'complete') {
      if (group.phase !== 'discover')
        return stage('finish-intro', `Practicing group ${groupNumber}`, groupAction(group));
      // The introduction's percentage is the group's own, never the pack's (PA-05).
      const live = new Set(members.map((word) => word.id));
      const groupWords = group.wordIds.filter((id) => live.has(id));
      const groupIntroduced = groupWords.filter((id) => group.introduced[id]).length;
      return stage(
        'finish-intro',
        `Introducing group ${groupNumber}`,
        groupAction(group),
        groupWords.length ? (100 * groupIntroduced) / groupWords.length : 0,
        `${groupIntroduced} of ${groupWords.length} words introduced`,
      );
    }
    if (!group) return stage('introduce', 'Not started', 'Start learning');
    if (frontier?.ready || nextGroupUnlock) {
      return stage(
        frontier?.ready ? 'introduce' : 'group-practice',
        frontier?.ready ? `Group ${nextNumber} ready` : `Practicing group ${groupNumber}`,
        frontier?.ready ? (interrupted ? groupAction(nextGroup) : 'Learn new words') : 'Practice',
        nextGroupUnlock?.percent,
        nextGroupUnlock?.detail,
      );
    }
    if (learned) return stage('learned', 'Learned', 'Practice', undefined, examDetail);
    if (unlocked)
      return exams.history.length
        ? stage('exam-review', 'Ready for exam', 'Practice', undefined, examDetail)
        : stage('exam', 'Ready for exam', 'Take exam');
    return stage(
      'prepare',
      EXAM_READINESS_LABEL,
      'Practice',
      preparation.percent,
      remainingWords(preparation),
    );
  }
}

export function startsOrdinaryPackSession(next: PackNext) {
  return (
    next === 'group-practice' ||
    next === 'prepare' ||
    next === 'exam' ||
    next === 'exam-review' ||
    next === 'learned'
  );
}

export async function recordGroupUnlock(
  learning: PackLearning,
  members: Word[],
  examples: Example[],
  attempts: Evidence,
) {
  const credits = await readCredits(db.metadata);
  const frontier = groupFrontier(learning, members, examples, (group) =>
    packPreparation(members, attempts, examples, undefined, credits, new Set(group.wordIds)),
  );
  if (frontier?.ready && !frontier.group.nextGroupUnlocked) {
    if (frontier.next) frontier.next.deferred = true;
    frontier.group.nextGroupUnlocked = true;
    await db.packLearning.put(learning);
  }
}

export async function recordUnlocksForAttempt(attempt: Attempt, packIds: string[]) {
  if (
    !progressionEvidence(attempt) ||
    (!creditedAnswer(attempt) &&
      !(
        attempt.exercise === 'mental' &&
        attempt.assessment === 'knew' &&
        !attempt.readingAssisted &&
        !attempt.audioAssisted
      ))
  )
    return;
  await recordPackUnlocks(packIds, attempt.vocabularyId);
}

export async function recordPackUnlocks(packIds: string[], practicedId?: string) {
  if (!packIds.length) return;
  for (const learning of await db.packLearning.where('packId').anyOf(packIds).toArray()) {
    const possibleGate = learning.groups.findIndex((group) => group.phase !== 'complete');
    const candidate = possibleGate < 0 ? learning.groups.at(-1) : learning.groups[possibleGate - 1];
    if (
      !candidate ||
      candidate.nextGroupUnlocked ||
      (practicedId && !candidate.wordIds.includes(practicedId))
    )
      continue;
    const members = (await db.words.where('packIds').equals(learning.packId).toArray()).filter(
      (word) => !word.archived,
    );
    if (!members.length || (practicedId && !members.some((word) => word.id === practicedId)))
      continue;
    const [examples, attempts, sessions] = await Promise.all([
      allRows(db.examples),
      historyInTransaction(db),
      // recoverLearning looks up only the sessions referenced by this journey.
      db.sessions.bulkGet([
        ...new Set(
          learning.groups.flatMap((g) =>
            g.resumeSessionId ? [...g.sessionIds, g.resumeSessionId] : g.sessionIds,
          ),
        ),
      ]),
    ]);
    // Do not turn a temporary recovery projection into a persisted phase transition.
    if (
      recoverLearning(
        learning,
        members,
        sessions.filter((s) => s !== undefined),
      ) !== learning
    )
      continue;
    await recordGroupUnlock(learning, members, examples, attempts);
  }
}
