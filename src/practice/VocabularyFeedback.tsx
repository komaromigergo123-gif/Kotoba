import { contextualAnswers } from '../domain/meanings';
import { DifficultyButton } from '../components/DifficultyButton';
import { useMemo, type ReactNode } from 'react';
import type { Word, Example } from '../domain/models';
import { SentenceText } from '../furigana/SentenceText';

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
  expected,
  notes = true,
  showReading = true,
  showWritten = true,
  prompt,
  showSentence = true,
  showTranslation = true,
  readOnly = false,
}: {
  word: Word;
  example?: Example;
  otherMeanings?: string[];
  contextual?: boolean;
  sentenceAudio?: ReactNode;
  wordAudio?: ReactNode;
  expected?: string[];
  notes?: boolean;
  showReading?: boolean;
  showWritten?: boolean;
  /** The retained question's text; feedback omits an exact repetition of it. */
  prompt?: string;
  showSentence?: boolean;
  showTranslation?: boolean;
  /** Read-only views (Session history) omit the difficulty control. */
  readOnly?: boolean;
}) {
  const context = contextual && example ? contextualAnswers(word, example) : [];
  const meanings = context.length ? context : [...word.meanings, ...(otherMeanings ?? [])];
  const explanation = usefulExplanation(example?.explanation, word, meanings);
  const note = notes ? usefulExplanation(word.notes, word, meanings) : undefined;
  const readings = showReading
    ? [...new Set([word.reading, ...word.readings])].filter((r) => r !== word.japanese)
    : [];
  // The written form stays when it is the only Japanese shown beside its audio.
  const written = showWritten && !(prompt === word.japanese && readings.length);
  const meaning = meanings.join(' / ');
  const shownWord = useMemo(() => [word], [word]);
  const extraAnswers = expected?.filter(
    (a) => ![word.japanese, ...readings, ...meanings].includes(a),
  );
  return (
    <div className="vocabulary-feedback">
      {meaning !== prompt && <p className="learning-meaning">{meaning}</p>}
      <p className="learning-reading" lang="ja">
        {written && word.japanese}
        {readings.length > 0 && `${written ? ' · ' : ''}${readings.join(' / ')}`}
        <span className="learning-reading-actions">
          {wordAudio}
          {!readOnly && <DifficultyButton wordId={word.id} />}
        </span>
      </p>
      {!!extraAnswers?.length && <p>Accepted answers: {extraAnswers.join(' / ')}</p>}
      {example && (showSentence || showTranslation) && (
        <blockquote>
          {showSentence && (
            <p className="learning-sentence" lang="ja">
              {/* The word's reading is shown above, so its sentence never repeats it; without
                  the reading it is not read at all. */}
              <SentenceText
                text={example.japanese}
                referenced={example.vocabularyIds}
                conceal={showReading ? undefined : example.targetSurface || word.japanese}
                readingShown={readings.length ? shownWord : undefined}
              />
              {sentenceAudio}
            </p>
          )}
          {showTranslation && <p className="sentence-translation">{example.translation}</p>}
        </blockquote>
      )}
      {explanation && <p className="learning-note">{explanation}</p>}
      {note && note !== explanation && <p className="learning-word-note">{note}</p>}
    </div>
  );
}
