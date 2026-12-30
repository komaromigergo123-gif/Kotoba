import { promptHint } from '../domain/meanings';
import { english, type Config, type Question } from '../domain/models';
import { deferredExam } from './assessmentPolicy';

/**
 * Where an exercise is shown (v0.17.0, issue #22 77B). Every mode uses the same renderers
 * (`ExerciseView.tsx`, `RecallCard`, `WordBuilding`, `PracticeFeedback`); what differs is stated
 * here and nowhere else, so a mode never needs a renderer of its own.
 */
export type ExerciseMode =
  'introduction' | 'practice' | 'preview' | 'assessment' | 'exam' | 'final-exam';

export interface ModeRules {
  /** Shows whether an answer was right, with its feedback. Never in a deferred exam. */
  outcome: boolean;
  /** Offers Reveal answer. */
  reveal: boolean;
  /** Offers corrections and content edits: Accept once, Always accept, Edit word, Undo. */
  correct: boolean;
  /** One line under the prompt that says what to type. A sectioned Final exam names it above. */
  instruction: boolean;
  /** Shows the learner's own prompt hint (#26). Exams and checks wait for the owner's decision. */
  hint: boolean;
  /** Plays word and sentence audio. */
  audio: boolean;
  /** Saves attempts, progress or responses. A preview never does. */
  records: boolean;
}

export const modeRules: Record<ExerciseMode, ModeRules> = {
  introduction: {
    outcome: false,
    reveal: false,
    correct: true,
    instruction: false,
    hint: false,
    audio: true,
    records: true,
  },
  practice: {
    outcome: true,
    reveal: true,
    correct: true,
    instruction: true,
    hint: true,
    audio: true,
    records: true,
  },
  preview: {
    outcome: true,
    reveal: true,
    correct: false,
    instruction: true,
    hint: true,
    audio: false,
    records: false,
  },
  assessment: {
    outcome: true,
    reveal: false,
    correct: false,
    instruction: true,
    hint: false,
    audio: true,
    records: true,
  },
  // Deferred feedback, one answer at a time (assessments and earlier exams).
  exam: {
    outcome: false,
    reveal: false,
    correct: false,
    instruction: true,
    hint: false,
    audio: false,
    records: true,
  },
  // The sectioned Final exam: editable responses, scored on submission.
  'final-exam': {
    outcome: false,
    reveal: false,
    correct: false,
    instruction: false,
    hint: false,
    audio: false,
    records: true,
  },
};

/** The mode of a saved session, from its configuration. */
export const sessionMode = (config: Config): ExerciseMode =>
  deferredExam(config)
    ? 'exam'
    : config.mode === 'assessment' || config.guidedCheck
      ? 'assessment'
      : 'practice';

export const contextualQuestion = (q: Question) =>
  ['context-meaning', 'sentence-completion', 'sentence-choice'].includes(q.exercise);

/** The prompt is English: the learner produces or picks the Japanese. */
export const englishPrompt = (q: Question) =>
  q.exercise === 'word-building' ||
  q.exercise.startsWith('en-') ||
  (q.exercise === 'mental' && q.recallDirection === 'production');

/** The learner's clarification of the meaning that is the prompt, from the word it asks for. */
export function questionHint(q: Question, mode: ExerciseMode) {
  if (!modeRules[mode].hint || !englishPrompt(q)) return undefined;
  const word = q.targets[0];
  const detail = word.meaningDetails?.find((item) =>
    q.meaningId ? item.id === q.meaningId : english(item.meaning) === english(q.prompt),
  );
  return detail && promptHint(word, detail.meaning);
}

/** A sentence exercise shows its translation, except in a saved Japanese-only question. */
export const promptTranslation = (q: Question) =>
  ['sentence-completion', 'sentence-choice'].includes(q.exercise) &&
  q.contextualVariant !== 'japanese-only'
    ? q.example?.translation
    : undefined;
