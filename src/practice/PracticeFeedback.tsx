import type { ReactNode } from 'react';
import { mentalRatingLabels } from '../domain/labels';
import { manuallyAccepted, type Attempt, type Question, type Word } from '../domain/models';
import { VocabularyFeedback } from './VocabularyFeedback';

function feedbackOutcome(feedback: Attempt, target: Word) {
  if (feedback.equivalent)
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
  children,
}: {
  feedback: Attempt;
  question: Question;
  word: Word;
  target: Word;
  wordAudio?: ReactNode;
  sentenceAudio?: ReactNode;
  acceptance?: ReactNode;
  /** The retained question already shows the example sentence or its translation. */
  promptSentence?: boolean;
  promptTranslation?: boolean;
  children: ReactNode;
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
          otherMeanings={question.otherMeanings}
          contextual={['context-meaning', 'sentence-completion', 'sentence-choice'].includes(
            question.exercise,
          )}
          prompt={question.prompt}
          showSentence={!promptSentence}
          showTranslation={!promptTranslation}
          wordAudio={wordAudio}
          expected={feedback.expected}
          sentenceAudio={sentenceAudio}
        />
        {acceptance}
      </div>
      {children}
    </div>
  );
}
