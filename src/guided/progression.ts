import { independent, type Attempt, type Example, type Session, type Word } from '../domain/models';
import { currentGroup, recoverLearning } from './lifecycle';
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
  for (const word of allowed) forms.delete(word.japanese.normalize('NFKC'));
  return examples.filter(
    (example) =>
      !example.vocabularyIds.some((id) => futureIds.has(id)) &&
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
  if (group.nextGroupUnlocked || percent >= NEXT_GROUP_THRESHOLD || !entries.length) return true;
  const eligible = packExerciseEligibility(allowed, false);
  const introduced = new Set(allowed.map((word) => word.id));
  const byWord = examplesByTarget(examples);
  // A changed pool can leave only exercises whose partners or authored answers
  // are still in future groups. Keep the score honest and allow learning to proceed.
  return entries.every(
    ({ word, remaining }) =>
      !introduced.has(word.id) ||
      remaining.every((id) => !eligible(id, word, byWord.get(word.id) ?? [])),
  );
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
  const group = currentGroup(learning);
  const introduced = introducedIds(learning);
  const allowed = members.filter((word) => introduced.has(word.id));
  const pending = members.filter((word) => !introduced.has(word.id));
  const preparation = packPreparation(members, attempts, examples);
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
  const active = sessions.find(
    (session) => session.status === 'active' && packSessionId(session) === packId,
  );
  const availableExamples = availablePackExamples(examples, members, allowed);
  const groupNumber = group && learning ? learning.groups.indexOf(group) + 1 : 0;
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
  if (!allIntroduced) {
    if (canIntroduceNext(group, preparation, allowed, availableExamples))
      return stage(
        'introduce',
        `Group ${learning!.groups.length + 1} ready`,
        `Introduce group ${learning!.groups.length + 1}`,
      );
    return stage(
      'group-practice',
      `Group ${groupNumber} preparation`,
      'Continue practice',
      groupProgress?.percent,
      `Next group at ${NEXT_GROUP_THRESHOLD}%`,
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
  const group = currentGroup(learning);
  if (!group || group.phase !== 'complete' || group.nextGroupUnlocked) return;
  const introduced = introducedIds(learning);
  const allowed = members.filter((word) => introduced.has(word.id));
  if (allowed.length === members.length) return;
  const preparation = packPreparation(members, attempts, examples);
  if (
    canIntroduceNext(group, preparation, allowed, availablePackExamples(examples, members, allowed))
  ) {
    group.nextGroupUnlocked = true;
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
    const group = currentGroup(learning);
    if (
      !group ||
      group.phase !== 'complete' ||
      group.nextGroupUnlocked ||
      (practicedId && !group.wordIds.includes(practicedId))
    )
      continue;
    const members = (await db.words.where('packIds').equals(learning.packId).toArray()).filter(
      (word) => !word.archived,
    );
    if (practicedId && !members.some((word) => word.id === practicedId)) continue;
    const ids = members.map(({ id }) => id);
    const [examples, attempts] = await Promise.all([
      db.examples.where('vocabularyIds').anyOf(ids).distinct().toArray(),
      db.attempts.where('vocabularyId').anyOf(group.wordIds).toArray(),
    ]);
    await recordGroupUnlock(learning, members, examples, attempts);
  }
}
