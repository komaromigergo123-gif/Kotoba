import { independent, type Attempt, type Example, type Session, type Word } from '../domain/models';
import { guidedQuestionsWithin, recoverLearning } from './lifecycle';
import type { LearningGroup, PackLearning } from './models';
import { introducedIds } from './policy';
import { packExamUnlocked, packPreparation } from '../progression/policy';
import { packExamHistory } from '../progression/examHistory';
import { groupAttempts } from '../analytics/metrics';
import { packSessionId } from './activity';
import { packExerciseEligibility } from '../progression/skills';
import { db } from '../db/database';

export const NEXT_GROUP_THRESHOLD = 40;

type Preparation = ReturnType<typeof packPreparation>;

export function groupPreparation(group: LearningGroup, preparation: Preparation) {
  const ids = new Set(group.wordIds);
  const entries = preparation.entries.filter(({ word }) => ids.has(word.id));
  const percent = entries.length
    ? entries.reduce((sum, entry) => sum + entry.percent, 0) / entries.length
    : 0;
  return { entries, percent };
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
  const eligible = packExerciseEligibility(allowed, false);
  const byWord = examplesByTarget(examples);
  // A changed pool can leave only exercises whose partners or authored answers
  // are still in future groups. Keep the score honest and allow learning to proceed.
  return entries.every(({ word, remaining }) =>
    remaining.every((id) => !eligible(id, word, byWord.get(word.id) ?? [])),
  );
}

export function nextGroupUnlockPercent(preparation: number, unlocked: boolean) {
  return unlocked
    ? 100
    : Math.min(99, Math.max(0, Math.round((preparation * 100) / NEXT_GROUP_THRESHOLD)));
}

export const NEXT_GROUP_UNLOCK_LABEL = 'Next group unlock';

export function introducedThrough(learning: PackLearning, group: LearningGroup) {
  return new Set(
    learning.groups
      .slice(0, learning.groups.indexOf(group) + 1)
      .flatMap((item) => Object.keys(item.introduced)),
  );
}

/** Choose the first incomplete activity or unmet gate in saved group order. */
export function groupFrontier(
  learning: PackLearning | undefined,
  members: Word[],
  examples: Example[],
  preparation: () => Preparation,
) {
  const live = new Set(members.map((word) => word.id));
  const groups = learning?.groups.filter((group) => group.wordIds.some((id) => live.has(id))) ?? [];
  if (!learning || !groups.length) return undefined;
  const incomplete = groups.findIndex((group) => group.phase !== 'complete');
  const current = incomplete < 0 ? groups.at(-1)! : groups[incomplete];
  const previous = incomplete > 0 ? groups[incomplete - 1] : undefined;

  function scope(group: LearningGroup) {
    const introduced = introducedThrough(learning!, group);
    const allowed = members.filter((word) => introduced.has(word.id));
    return { group, allowed, availableExamples: availablePackExamples(examples, members, allowed) };
  }

  if (previous && (!previous.nextGroupUnlocked || current.deferred)) {
    const frontier = scope(previous);
    return {
      ...frontier,
      next: current,
      count: current.wordIds.filter((id) => live.has(id) && !current.introduced[id]).length,
      ready: canIntroduceNext(
        previous,
        preparation(),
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
      canIntroduceNext(current, preparation(), frontier.allowed, frontier.availableExamples),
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
  | 'learned';

export function packProgression(
  packId: string,
  members: Word[],
  saved: PackLearning | undefined,
  sessions: Session[],
  attempts: Attempt[],
  examples: Example[],
  attemptsBySession?: Map<string, Attempt[]>,
) {
  const learning = recoverLearning(saved, members, sessions);
  const introduced = introducedIds(learning);
  const allowed = members.filter((word) => introduced.has(word.id));
  const pending = members.filter((word) => !introduced.has(word.id));
  const preparation = packPreparation(members, attempts, examples);
  const frontier = groupFrontier(learning, members, examples, () => preparation);
  const group = frontier?.group;
  const groupProgress = group && groupPreparation(group, preparation);
  const allIntroduced = !pending.length;
  const exams = packExamHistory(
    packId,
    members,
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
  const activeScope = new Set(frontier?.allowed.map((word) => word.id));
  const active = sessions.find(
    (session) =>
      session.status === 'active' &&
      packSessionId(session) === packId &&
      (!session.guided ||
        (session.guided.phase !== 'check' &&
          session.guided.groupId === group?.id &&
          (group.phase !== 'complete' || session.guided.phase === 'difficult') &&
          guidedQuestionsWithin(session, activeScope))),
  );
  const availableExamples = frontier?.availableExamples ?? examples;
  const groupNumber = group && learning ? learning.groups.indexOf(group) + 1 : 0;
  const nextNumber =
    frontier?.next && learning
      ? learning.groups.indexOf(frontier.next) + 1
      : (learning?.groups.length ?? 0) + 1;
  const nextCount = frontier?.count ?? 0;
  const nextGroup = frontier?.next;
  const interrupted =
    nextGroup &&
    (nextGroup.finishedEarly ||
      nextGroup.revealedWordId ||
      nextGroup.resumeSessionId ||
      Object.keys(nextGroup.introduced).length > 0);
  const nextGroupUnlock =
    groupProgress && frontier?.group.phase === 'complete' && (frontier.next || nextCount > 0)
      ? {
          percent: nextGroupUnlockPercent(groupProgress.percent, frontier.ready),
          detail: frontier.ready
            ? `Group ${nextNumber} is ready to ${interrupted ? 'resume' : 'introduce'}`
            : nextCount
              ? `Group ${nextNumber} · ${nextCount} new ${nextCount === 1 ? 'word' : 'words'}`
              : `Group ${nextNumber} · Introduction paused`,
        }
      : undefined;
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
  };
  function stage(next: PackNext, label: string, action: string, percent?: number, detail?: string) {
    return { ...info, next, label, action, percent, detail };
  }
  if (active) {
    if (active.guided) return stage('resume', 'Introduction in progress', 'Resume learning');
    const exam = active.config.mode && active.config.mode !== 'practice';
    return stage(
      'resume',
      exam ? 'Exam in progress' : 'Practice in progress',
      exam ? 'Resume exam' : 'Resume practice',
    );
  }
  if (!members.length) return stage('empty', 'Not started', 'Add word');
  if (group && group.phase !== 'complete')
    return stage(
      'finish-intro',
      `Group ${groupNumber} introduction`,
      'Resume learning',
      (100 * allowed.length) / members.length,
      `${allowed.length} of ${members.length} words introduced`,
    );
  if (!group) return stage('introduce', 'Not started', 'Start learning');
  if (frontier?.ready || nextGroupUnlock) {
    return stage(
      frontier?.ready ? 'introduce' : 'group-practice',
      frontier?.ready ? `Group ${nextNumber} ready` : `Group ${groupNumber} preparation`,
      frontier?.ready
        ? frontier.next?.finishedEarly ||
          frontier.next?.resumeSessionId ||
          Object.keys(frontier.next?.introduced ?? {}).length
          ? 'Resume learning'
          : `Introduce group ${nextNumber}`
        : 'Continue practice',
      nextGroupUnlock?.percent,
      nextGroupUnlock?.detail,
    );
  }
  if (exams.learned && unlocked) {
    const best = exams.learnedResult;
    return stage(
      'learned',
      'Learned',
      'Continue practice',
      undefined,
      best && `Exam · ${best.result.score.toFixed(1)}% · Grade ${best.result.grade}`,
    );
  }
  if (unlocked)
    return stage('exam', 'Ready for exam', exams.completed.length ? 'Retake exam' : 'Take exam');
  return stage(
    'prepare',
    'Exam preparation',
    'Continue practice',
    preparation.percent,
    `${preparation.ready} of ${members.length} words ready`,
  );
}

export async function recordGroupUnlock(
  learning: PackLearning,
  members: Word[],
  examples: Example[],
  attempts: Attempt[],
) {
  const frontier = groupFrontier(learning, members, examples, () =>
    packPreparation(members, attempts, examples),
  );
  if (frontier?.ready && !frontier.group.nextGroupUnlocked) {
    if (frontier.next) frontier.next.deferred = true;
    frontier.group.nextGroupUnlocked = true;
    await db.packLearning.put(learning);
  }
}

export async function recordUnlocksForAttempt(attempt: Attempt, packIds: string[]) {
  if (
    !independent(attempt) &&
    !(
      attempt.exercise === 'mental' &&
      attempt.assessment === 'knew' &&
      !attempt.readingAssisted &&
      !attempt.audioAssisted
    )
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
    const ids = members.map(({ id }) => id);
    const [examples, attempts, sessions] = await Promise.all([
      db.examples.toArray(),
      db.attempts.where('vocabularyId').anyOf(ids).toArray(),
      db.sessions.toArray(),
    ]);
    // Do not turn a temporary recovery projection into a persisted phase transition.
    if (recoverLearning(learning, members, sessions) !== learning) continue;
    await recordGroupUnlock(learning, members, examples, attempts);
  }
}
