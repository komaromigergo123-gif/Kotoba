import type { ReactNode } from 'react';
import { mentalRatingLabels } from '../domain/labels';
import { manuallyAccepted, type Attempt, type Question, type Word } from '../domain/models';
import { contextualQuestion } from './exerciseMode';
import { exampleCaption } from './wordExample';
import { VocabularyFeedback } from './VocabularyFeedback';

/** What feedback shows of an answer: a saved attempt, or a preview's unsaved result (77B). */
export type Observation = Pick<Attempt, 'result' | 'expected'> &
  Partial<
    Pick<
      Attempt,
      | 'automaticResult'
      | 'equivalent'
      | 'creditedEquivalent'
      | 'assessment'
      | 'known'
      | 'hint'
      | 'readingAssisted'
      | 'audioAssisted'
    >
  >;

function feedbackOutcome(feedback: Observation, target: Word) {
  if (feedback.equivalent && !feedback.creditedEquivalent)
    return (
      <>
        Valid answer, but this question was testing{' '}
        <span className="feedback-target" lang="ja">
          {target.japanese}
        </span>
        . No progress added.
      </>
    );
  if (feedback.assessment) return mentalRatingLabels[feedback.assessment];
  if (feedback.known !== undefined) return 'Word studied';
  if (feedback.result === 'correct') {
    if (manuallyAccepted(feedback))
      return feedback.hint || feedback.readingAssisted || feedback.audioAssisted
        ? 'Accepted manually with assistance'
        : 'Accepted manually';
    if (feedback.readingAssisted) return 'Correct with reading assistance';
    if (feedback.audioAssisted) return 'Correct with audio assistance';
    return 'Correct';
  }
  if (feedback.result === 'incorrect') return 'Incorrect';
  if (feedback.result === 'manual') return 'Accepted by you';
  if (feedback.result === 'skipped') return 'Skipped';
  return 'Answer revealed';
}

export function PracticeFeedback({
  feedback,
  question,
  word,
  target,
  wordAudio,
  sentenceAudio,
  acceptance,
  promptSentence = false,
  promptTranslation = false,
  readOnly = false,
  children,
}: {
  feedback: Observation;
  question: Question;
  word: Word;
  target: Word;
  wordAudio?: ReactNode;
  sentenceAudio?: ReactNode;
  acceptance?: ReactNode;
  /** The retained question already shows the example sentence or its translation. */
  promptSentence?: boolean;
  promptTranslation?: boolean;
  /** An editor preview: no difficulty control. */
  readOnly?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      className={'feedback feedback-' + (feedback.assessment ? 'self-assessed' : feedback.result)}
      role="status"
    >
      <div>
        <strong>{feedbackOutcome(feedback, target)}</strong>
        <VocabularyFeedback
          word={word}
          example={question.example}
          exampleCaption={exampleCaption(question, word, question.example)}
          otherMeanings={question.otherMeanings}
          contextual={contextualQuestion(question)}
          prompt={question.prompt}
          showSentence={!promptSentence}
          showTranslation={!promptTranslation}
          wordAudio={wordAudio}
          expected={feedback.expected}
          sentenceAudio={sentenceAudio}
          readOnly={readOnly}
        />
        {acceptance}
      </div>
      {children}
    </div>
  );
}
