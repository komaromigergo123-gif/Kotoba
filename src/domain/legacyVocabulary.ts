import type { Question, Session, Word } from './models';
import type { Correction, UndoCheckpoint } from '../practice/undoModels';

export function discardLegacyWordFields(word: Word) {
  const legacy = word as Word & { partOfSpeech?: unknown; jlpt?: unknown };
  if (!('partOfSpeech' in legacy || 'jlpt' in legacy)) return word;
  const { partOfSpeech: _pos, jlpt: _level, ...current } = legacy;
  return current;
}

function cleanQuestion(question: Question) {
  const targets = question.targets.map(discardLegacyWordFields);
  return targets.some((word, index) => word !== question.targets[index])
    ? { ...question, targets }
    : question;
}

export function cleanSession(session: Session) {
  const questions = session.questions.map(cleanQuestion);
  return questions.some((question, index) => question !== session.questions[index])
    ? { ...session, questions }
    : session;
}

export function cleanCheckpoint(checkpoint: UndoCheckpoint) {
  return {
    ...checkpoint,
    word: checkpoint.word && discardLegacyWordFields(checkpoint.word),
    expectedWord: checkpoint.expectedWord && discardLegacyWordFields(checkpoint.expectedWord),
    session: checkpoint.session && cleanSession(checkpoint.session),
    expectedSession: checkpoint.expectedSession && cleanSession(checkpoint.expectedSession),
    createdSessions: checkpoint.createdSessions.map(cleanSession),
  };
}

export function cleanCorrection(correction: Correction) {
  return { ...correction, question: correction.question && cleanQuestion(correction.question) };
}

// Undo comparisons can span a historical session snapshot and a restored snapshot.
export function ignoreLegacyWordFields(entry: unknown) {
  if (
    entry &&
    typeof entry === 'object' &&
    'japanese' in entry &&
    'reading' in entry &&
    'meanings' in entry
  )
    return discardLegacyWordFields(entry as Word);
  return entry;
}
