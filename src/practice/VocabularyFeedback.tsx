import { contextualAnswers } from '../domain/meanings';
import { DifficultyButton } from '../components/DifficultyButton';
import type { ReactNode } from 'react';
import type { Word, Example } from '../domain/models';

const normalized = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{Z}\p{S}\s]/gu, '');
/** Hide known content boilerplate and exact restatements; retain authored linguistic notes. */
export function usefulExplanation(text: string | undefined, word: Word, meanings: string[]) {
  if (!text?.trim()) return undefined;
  text = text.replace(/Game-context vocabulary; original practice sentence\./gi, '').trim();
  if (!text) return undefined;
  const value = normalized(text);
  const forms = [word.japanese, `${word.japanese}${word.reading}`];
  const definitions = [...meanings, ...word.meanings, meanings.join(''), word.meanings.join('')];
  return forms.some((form) =>
    definitions.some((definition) => normalized(`${form}${definition}`) === value),
  )
    ? undefined
    : text;
}
export function VocabularyFeedback({
  word,
  example,
  otherMeanings,
  contextual = false,
  sentenceAudio,
  wordAudio,
  submitted,
  expected,
  notes = true,
  showReading = true,
  showWritten = true,
}: {
  word: Word;
  example?: Example;
  otherMeanings?: string[];
  contextual?: boolean;
  sentenceAudio?: ReactNode;
  wordAudio?: ReactNode;
  submitted?: string;
  expected?: string[];
  notes?: boolean;
  showReading?: boolean;
  showWritten?: boolean;
}) {
  const context = contextual && example ? contextualAnswers(word, example) : [];
  const meanings = context.length ? context : [...word.meanings, ...(otherMeanings ?? [])];
  const explanation = usefulExplanation(example?.explanation, word, meanings);
  const note = notes ? usefulExplanation(word.notes, word, meanings) : undefined;
  const readings = showReading
    ? [...new Set([word.reading, ...word.readings])].filter((r) => r !== word.japanese)
    : [];
  const extraAnswers = expected?.filter(
    (a) => ![word.japanese, ...readings, ...meanings].includes(a),
  );
  return (
    <div className="vocabulary-feedback">
      <p className="learning-meaning">{meanings.join(' / ')}</p>
      <p className="learning-reading" lang="ja">
        {showWritten && word.japanese}
        {readings.length > 0 && `${showWritten ? ' · ' : ''}${readings.join(' / ')}`}
        <span className="learning-reading-actions">
          {wordAudio}
          <DifficultyButton wordId={word.id} />
        </span>
      </p>
      {!!submitted && <p>Your answer: {submitted}</p>}
      {!!extraAnswers?.length && <p>Accepted answers: {extraAnswers.join(' / ')}</p>}
      {example && (
        <blockquote>
          <p className="learning-sentence" lang="ja">
            {example.japanese}
            {sentenceAudio}
          </p>
          <p className="sentence-translation">{example.translation}</p>
        </blockquote>
      )}
      {explanation && <p>{explanation}</p>}
      {note && note !== explanation && <p>{note}</p>}
    </div>
  );
}
