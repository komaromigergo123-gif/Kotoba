import { remaining } from './examTiming';
import { readExamDrafts, draftOutcome, responseContent } from './examDrafts';
import { db } from '../db/database';
import {
  japanese,
  now,
  uid,
  type Attempt,
  type ExamResponse,
  type Question,
  type Session,
} from '../domain/models';
import { recordPackUnlocks } from '../guided/progression';
import { touchPackActivity } from '../guided/activity';
import { contextKey, contextualExercise } from './contextRotation';
import { registry } from './exercises';
import { undoScope } from './undo';

export { responseContent } from './examDrafts';

/**
 * Sectioned official exams (D14, format 15). Responses are drafts in the session's `exam` field
 * until Submit exam; then each planned question is scored exactly once, from its final response,
 * in the same transaction that completes the session. Drafts never create attempts, so they
 * cannot affect preparation, difficulty, accuracy or any other learning measure.
 */
export const sectionedExam = (s: Session): s is Session & { exam: NonNullable<Session['exam']> } =>
  !!s.exam && !!s.officialExam;

/** The section that holds a question index, and the index of its first question. */
export function examSectionAt(s: Session & { exam: NonNullable<Session['exam']> }, index: number) {
  let start = 0;
  for (const [section, entry] of s.exam.sections.entries()) {
    if (index < start + entry.count) return { section, start, ...entry };
    start += entry.count;
  }
  throw new Error('This question is outside the exam plan.');
}

async function activeExam(sessionId: string, revision?: number) {
  const s = await db.sessions.get(sessionId);
  if (!s || s.status !== 'active' || !sectionedExam(s)) return undefined;
  if (revision !== undefined && revision !== (s.revision ?? 0)) return undefined;
  return s;
}

type ActiveExam = Session & { exam: NonNullable<Session['exam']> };

/**
 * A pause or resume is one revision-checked write. A stale tab cannot restart a paused clock.
 * `at` is when the learner left: a browser can freeze a page in the background before the write
 * runs, and that time is not the exam's.
 */
export function setExamPaused(id: string, revision: number, pause: boolean, at = Date.now()) {
  return db.transaction('rw', db.sessions, async () => {
    const s = await activeExam(id, revision);
    const t = s?.exam.timing;
    if (!s || !t || t.state === 'finished' || pause !== (t.state === 'running')) return false;
    const left = remaining(t, at);
    if (!left) return false;
    if (t.state === 'running') s.exam.responses = recoverDrafts(s);
    const { policy, limitMs } = t;
    s.exam.timing = pause
      ? { policy, limitMs, state: 'paused', remainingMs: left }
      : { policy, limitMs, state: 'running', deadline: at + left };
    await db.sessions.put({ ...s, revision: revision + 1 });
    return true;
  });
}

function editable(s: ActiveExam) {
  const t = s.exam.timing;
  return !t || (t.state === 'running' && remaining(t) > 0);
}

export type ExamResponseChange = {
  /** Time of the input event, independent of the autosave delay. */
  enteredAt?: number;
  deadline?: number;
  questionId: string;
  /** Undefined clears the response, leaving the question unanswered. */
  response?: Omit<ExamResponse, 'updatedAt'>;
  /**
   * The saved response this change replaces (null: none). When given, the save is refused with
   * `ExamChangedError` if another tab or a synchronized copy has since changed that response, so
   * an outdated editor can never silently overwrite a newer answer.
   */
  expected?: ExamResponse | null;
};

/** The response changed elsewhere after this tab read it; nothing was saved. */
export class ExamChangedError extends Error {
  constructor() {
    super('This answer changed in another tab or on another device.');
    this.name = 'ExamChangedError';
  }
}

function withResponse(
  s: Session & { exam: NonNullable<Session['exam']> },
  change: ExamResponseChange,
) {
  const t = s.exam.timing;
  if (
    t &&
    (t.state !== 'running' ||
      (change.deadline !== undefined && change.deadline !== t.deadline) ||
      (change.enteredAt ?? Date.now()) >= t.deadline)
  )
    throw new ExamChangedError();
  if (!s.questions.some((q) => q.id === change.questionId)) return s.exam.responses;
  if (
    change.expected !== undefined &&
    responseContent(s.exam.responses[change.questionId]) !== responseContent(change.expected)
  )
    throw new ExamChangedError();
  const responses = { ...s.exam.responses };
  if (change.response) responses[change.questionId] = { ...change.response, updatedAt: now() };
  else delete responses[change.questionId];
  return responses;
}

/**
 * Save the current question's response and optionally move to another question. The legacy
 * section-entry record stays readable for exams saved with earlier clients.
 */
export function saveExamResponse(
  sessionId: string,
  change: ExamResponseChange | undefined,
  index?: number,
) {
  return db.transaction('rw', db.sessions, db.packs, async () => {
    const s = await activeExam(sessionId);
    if (!s) return undefined;
    const responses = change ? withResponse(s, change) : s.exam.responses;
    const canMove = editable(s);
    if (!canMove && !change) return undefined;
    const target = canMove ? (index ?? s.index) : s.index;
    if (target < 0 || target >= s.questions.length) return undefined;
    const next: Session = {
      ...s,
      index: target,
      exam: { ...s.exam, responses },
      revision: (s.revision ?? 0) + 1,
    };
    await db.sessions.put(next);
    if (target !== s.index) await touchPackActivity([s.officialExam!.packId]);
    return next;
  });
}

/** Record a section transition for the earlier-client synchronization verification. */
export function enterExamSection(sessionId: string, section: number) {
  return db.transaction('rw', db.sessions, async () => {
    const s = await activeExam(sessionId);
    if (!s || !editable(s) || s.exam.entered.includes(section) || section >= s.exam.sections.length)
      return;
    await db.sessions.put({
      ...s,
      exam: { ...s.exam, entered: [...s.exam.entered, section].sort((a, b) => a - b) },
      revision: (s.revision ?? 0) + 1,
    });
  });
}

/** The attempt a final response scores as: exams are protected, so no assistance is possible. */
function finalAttempt(s: Session, q: Question, response: ExamResponse): Attempt {
  const target = q.targets[0];
  const skipped = response.kind === 'skip';
  const correct = !skipped && registry[q.exercise].evaluate(q, response.answer, target);
  return {
    id: uid(),
    sessionId: s.id,
    vocabularyId: target.id,
    questionId: q.id,
    contextKey: q.example && contextualExercise(q.exercise) ? contextKey(q.example) : undefined,
    exercise: q.exercise,
    progressionPolicy: 'skills-v1',
    variant: q.exercise,
    skill: q.skill,
    prompt: q.prompt,
    expected: q.expected,
    answer: skipped ? '' : response.answer,
    targetReading: target.reading,
    result: skipped ? 'skipped' : correct ? 'correct' : 'incorrect',
    automaticResult: skipped ? undefined : correct ? 'correct' : 'incorrect',
    hint: false,
    reveal: false,
    durationMs: response.durationMs,
    timestamp: response.updatedAt,
    phase: 'initial',
    readingAssisted: false,
    audioAssisted: false,
    contextualVariant: q.exercise === 'sentence-completion' ? 'translation' : undefined,
    equivalent:
      correct &&
      !!q.equivalents?.some(
        (e) => japanese(e, q.acceptKana) === japanese(response.answer, q.acceptKana),
      ),
  };
}

/**
 * Submit the exam: optionally save the current response, then score every planned question from
 * its final response and complete the session, all in one transaction. A second call (another
 * click, key press, tab or a synchronized copy that is already complete) changes nothing.
 * Questions without a response stay unanswered, so the exam is incomplete and cannot pass.
 */
export function submitExam(
  sessionId: string,
  change?: ExamResponseChange,
  revision?: number,
  expiredDeadline?: number,
) {
  return db.transaction('rw', db.library, async () => {
    const s = await activeExam(sessionId, revision);
    if (!s) return false;
    const t = s.exam.timing;
    if (t?.state === 'paused') return false;
    if (
      expiredDeadline !== undefined &&
      (t?.state !== 'running' || t.deadline !== expiredDeadline || remaining(t) > 0)
    )
      return false;
    await finalizeSectionedExam(s, change ? withResponse(s, change) : s.exam.responses);
    return true;
  });
}

/**
 * Apply this device's eligible draft journals (A52) to the responses being scored, newest
 * first, inside the scoring transaction. The rules are those of saving a response: a journal
 * applies only over the response it was based on (`draftOutcome`), and in a timed exam only if it
 * was entered strictly before the running deadline it was written under. A conflicting or late
 * journal is left out and stays on the device, where the results report it. An inactive tab can
 * win the expiry race, and an exam submitted from the pack card (A65) never reopens its editor, so
 * both include journals from every tab, even before their 700 ms autosaves have fired.
 */
function recoverDrafts(s: ActiveExam, responses = s.exam.responses) {
  const t = s.exam.timing;
  if (t && t.state !== 'running') return responses;
  for (const draft of readExamDrafts(s.id).sort(
    (a, b) => (b.enteredAt ?? b.at) - (a.enteredAt ?? a.at),
  )) {
    const enteredAt = draft.enteredAt ?? draft.at;
    if (
      (t &&
        (enteredAt >= t.deadline ||
          (draft.deadline !== undefined && draft.deadline !== t.deadline))) ||
      draftOutcome(draft, responses[draft.questionId]) !== 'apply'
    )
      continue;
    responses = withResponse(
      { ...s, exam: { ...s.exam, responses } },
      {
        questionId: draft.questionId,
        enteredAt,
        response: draft.response ? { ...draft.response, durationMs: draft.durationMs } : undefined,
      },
    );
  }

  return responses;
}

/** Score and complete an active sectioned exam; call inside a transaction over every table. */
export async function finalizeSectionedExam(
  s: Session & { exam: NonNullable<Session['exam']> },
  responses = s.exam.responses,
) {
  responses = recoverDrafts(s, responses);
  const timing = s.exam.timing;
  if (timing) {
    const left = remaining(timing);
    s.exam.timing = {
      policy: timing.policy,
      limitMs: timing.limitMs,
      state: 'finished',
      elapsedMs: timing.limitMs - left,
      expired: !left,
    };
  }
  // An outdated client on the same device (D16) can score a question the answer-at-a-time way
  // while the exam is active. That attempt is already final: the question keeps it and is not
  // scored again, so every planned question is still scored exactly once.
  const scored = new Set(
    (await db.attempts.where('sessionId').equals(s.id).toArray()).map((a) => a.questionId),
  );
  const attempts = s.questions.flatMap((q) =>
    responses[q.id] && !scored.has(q.id) ? [finalAttempt(s, q, responses[q.id])] : [],
  );
  await db.attempts.bulkAdd(attempts);
  await db.sessions.put({
    ...s,
    exam: { ...s.exam, responses },
    // `resolved` tracks multi-target questions of the answer-at-a-time flow; drafts need none.
    resolved: [],
    feedback: undefined,
    status: 'completed',
    endedAt: now(),
    revision: (s.revision ?? 0) + 1,
  });
  await db.undoCheckpoints.delete(undoScope(s));
  const tested = await db.words.bulkGet(
    (await db.attempts.where('sessionId').equals(s.id).toArray()).map((a) => a.vocabularyId),
  );
  await recordPackUnlocks([
    ...new Set([s.officialExam!.packId, ...tested.flatMap((word) => word?.packIds ?? [])]),
  ]);
  await touchPackActivity([s.officialExam!.packId]);
}
