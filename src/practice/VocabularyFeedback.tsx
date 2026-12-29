import { legacyDefinitions, legacyNoteShown, shownNote } from '../domain/notes';
import { DifficultyButton } from '../components/DifficultyButton';
import { useMemo, type ReactNode } from 'react';
import type { Word, Example } from '../domain/models';
import { SentenceText } from '../furigana/SentenceText';

/**
 * The earlier automatic note filter (pre-v0.16.9), kept for notes saved without a Hide note
 * choice. Use `shownNote` for display.
 */
export const usefulExplanation = legacyNoteShown;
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
  exampleCaption,
}: {
  word: Word;
  example?: Example;
  otherMeanings?: string[];
  /** A sentence exercise: an older note without a choice is filtered as it was there. */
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
  /** Says which meaning the example shows when it is not the tested one (`exampleCaption`). */
  exampleCaption?: string;
}) {
  // The definition is always the word's own meanings, in order (v0.16.9, D44): never a
  // sentence's stored context meanings, a linked sense's answers or accepted-only answers.
  const meanings = [...new Set([...word.meanings, ...(otherMeanings ?? [])])];
  // Notes follow the learner's Hide note choice; older notes keep the earlier filter's outcome.
  const definitions = legacyDefinitions(word, contextual ? example : undefined);
  const explanation = shownNote(
    example?.explanation,
    example?.explanationHidden,
    word,
    definitions,
  );
  const note = notes ? shownNote(word.notes, word.notesHidden, word, definitions) : undefined;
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
          {exampleCaption && <p className="example-caption">{exampleCaption}</p>}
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
