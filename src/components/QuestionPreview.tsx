import { useId, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { Example, Question, Word } from '../domain/models';
import { registry } from '../practice/exercises';
import { FooterContext } from '../practice/ExerciseFooter';
import { ShortcutHints } from '../practice/ShortcutKey';
import { PromptWord } from '../practice/PromptWord';
import { RecallCard } from '../practice/RecallCard';
import { WordBuilding } from '../practice/WordBuilding';
import { VocabularyFeedback } from '../practice/VocabularyFeedback';
import { SentenceText } from '../furigana/SentenceText';
import {
  familiarities,
  familiarityLabels,
  mentalRatingLabels,
  mentalRatings,
} from '../domain/labels';
import { Button, Field } from './ui';
import { JapaneseInput, finalizeKana } from './JapaneseInput';
import { useApp } from '../app/context';
import type { PreviewEntry, PreviewId } from './previews';
import { useEditHighlight, type EditTarget } from './editHighlight';

/**
 * The one live preview of an editor (v0.16.7, superseding the v0.16.6 tabs): a single exercise
 * dropdown and the question the real generator builds from the draft, answered with the real
 * grading. Nothing it does is saved, and it never plays or requests audio. A rejected typed
 * meaning offers “Also accept …”, which only adds the answer to the editor's draft.
 */
export function QuestionPreview({
  entries,
  word,
  example,
  selected,
  onSelect,
  onAcceptAnswer,
  onReturn,
  highlight,
  onMissing,
}: {
  entries: PreviewEntry[];
  /** The word the previews practice. */
  word?: Word;
  /** The draft sentence, for the Example entry. */
  example?: Example;
  selected: PreviewId;
  onSelect: (id: PreviewId) => void;
  /** Add a rejected typed meaning to the draft's accepted answers. */
  onAcceptAnswer?: (answer: string) => void;
  /** Phones: the visible way back to the editor. */
  onReturn?: () => void;
  /** The content of the field being edited, highlighted in the preview (v0.16.8). */
  highlight?: EditTarget;
  /** The shown exercise cannot show `highlight`. */
  onMissing?: () => void;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const entry = entries.find((item) => item.id === selected) ?? entries[0];
  useEditHighlight(panel, highlight, entry?.id ?? '', onMissing);
  if (!entry) return null;
  return (
    <section className="editor-preview" aria-labelledby={`${id}-title`}>
      {onReturn && (
        <Button type="button" variant="ghost" className="preview-return" onClick={onReturn}>
          <ArrowLeft size={16} /> Back to editing
        </Button>
      )}
      <div className="editor-preview-heading">
        <h3 id={`${id}-title`}>Preview</h3>
        <p className="muted field-hint">Answers here are not saved.</p>
      </div>
      <Field label="Exercise">
        <select
          value={entry.id}
          onChange={(event) => onSelect(event.target.value as PreviewId)}
          className="preview-select"
        >
          {entries.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
              {!item.question && !item.needs && item.id !== 'example' ? ' (unavailable)' : ''}
            </option>
          ))}
        </select>
      </Field>
      <div
        ref={panel}
        className="preview-panel"
        role="region"
        aria-label={`${entry.label} preview`}
      >
        {/* Inline actions: no phone footer, no shortcut hints, no audio. */}
        <FooterContext.Provider value={null}>
          <ShortcutHints.Provider value={false}>
            {entry.needs ? (
              <p className="muted preview-waiting" role="status">
                Add a wrong choice to see this exercise.
              </p>
            ) : entry.reason ? (
              <p className="preview-unavailable" role="status">
                <strong>Not available.</strong> {entry.reason}
              </p>
            ) : entry.id === 'example' ? (
              word &&
              example && (
                <div className="preview-example">
                  <VocabularyFeedback word={word} example={example} contextual readOnly />
                </div>
              )
            ) : (
              entry.question && (
                <PreviewQuestion
                  key={questionKey(entry.question)}
                  question={entry.question}
                  onAcceptAnswer={onAcceptAnswer}
                />
              )
            )}
          </ShortcutHints.Provider>
        </FooterContext.Provider>
      </div>
    </section>
  );
}

const questionKey = ({ id: _id, ...question }: Question) => JSON.stringify(question);

/**
 * After answering's own preview (v0.16.8): the real feedback of a correct answer, built from the
 * draft sentence and word, as practice shows it after the learner answers. Nothing is submitted
 * or saved.
 */
export function FeedbackPreview({
  word,
  example,
  reason,
  highlight,
}: {
  word?: Word;
  example?: Example;
  /** Why no feedback can be built yet. */
  reason?: string;
  highlight?: EditTarget;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  useEditHighlight(panel, highlight, 'feedback');
  const contextual = !!example?.segments?.some((segment) => segment.blank);
  return (
    <section className="editor-preview feedback-preview" aria-labelledby={`${id}-title`}>
      <div className="editor-preview-heading">
        <h3 id={`${id}-title`}>Preview</h3>
        <p className="muted field-hint">Feedback after a correct answer.</p>
      </div>
      <div ref={panel} className="preview-panel" role="region" aria-label="Feedback preview">
        {word && example && !reason ? (
          <div className="feedback feedback-correct">
            <div>
              <strong>Correct</strong>
              <VocabularyFeedback word={word} example={example} contextual={contextual} readOnly />
            </div>
          </div>
        ) : (
          <p className="muted preview-waiting">
            {reason ?? 'Choose the word this sentence practices.'}
          </p>
        )}
      </div>
    </section>
  );
}

type Result = { answer: string; correct: boolean; choiceId?: string };

function PreviewQuestion({
  question: q,
  onAcceptAnswer,
}: {
  question: Question;
  onAcceptAnswer?: (answer: string) => void;
}) {
  const exercise = registry[q.exercise];
  const target = q.targets[0];
  const [answer, setAnswer] = useState('');
  const [result, setResult] = useState<Result>();
  const [revealed, setRevealed] = useState(false);
  const [rating, setRating] = useState<string>();
  const [tiles, setTiles] = useState<number[]>([]);
  const [left, setLeft] = useState('');
  const [pairs, setPairs] = useState<Record<string, boolean>>({});
  const [missed, setMissed] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const { settings } = useApp();
  // The answer field converts romaji as in practice, by the same setting.
  const category =
    q.exercise === 'reading'
      ? 'reading'
      : q.exercise === 'sentence-completion'
        ? 'completion'
        : q.exercise === 'en-ja-type'
          ? 'production'
          : undefined;
  const kana = !!category && (settings.kanaInput?.[category] ?? true);
  const check = (value: string, choiceId?: string) =>
    setResult({
      answer: value,
      choiceId,
      correct: exercise.evaluate(q, choiceId ?? value),
    });
  const contextual = q.exercise === 'sentence-completion' || q.exercise === 'sentence-choice';
  const english = q.exercise.startsWith('en-') || q.exercise === 'word-building';
  const accepted = q.expected.filter((value, i, all) => all.indexOf(value) === i);
  const summary = (
    <dl className="preview-summary">
      {q.exercise === 'ja-en-type' && (
        <>
          <dt>Accepted meanings</dt>
          <dd>{accepted.join(' / ')}</dd>
        </>
      )}
      {(q.exercise === 'en-ja-choice' || q.exercise === 'word-building') && (
        <>
          <dt>English prompt</dt>
          <dd>{q.prompt}</dd>
        </>
      )}
      {(q.exercise === 'reading' ||
        q.exercise === 'word-building' ||
        q.exercise === 'sentence-completion') && (
        <>
          <dt>Accepted answers</dt>
          <dd lang="ja">{accepted.join(' / ')}</dd>
        </>
      )}
      {q.exercise === 'sentence-choice' && (
        <>
          <dt>Correct choice</dt>
          <dd lang="ja">{q.choices.find((choice) => choice.id === target.id)?.label}</dd>
        </>
      )}
      {(q.exercise === 'ja-en-choice' || q.exercise === 'matching') && (
        <>
          <dt>Meaning shown</dt>
          <dd>{target.meanings[0]}</dd>
        </>
      )}
    </dl>
  );
  const feedback = result && (
    <div className={`feedback feedback-${result.correct ? 'correct' : 'incorrect'}`} role="status">
      <div>
        <strong>{result.correct ? 'Correct' : 'Incorrect'}</strong>
        <VocabularyFeedback
          word={target}
          example={q.example}
          otherMeanings={q.otherMeanings}
          contextual={contextual}
          prompt={q.prompt}
          showSentence={!contextual}
          showTranslation={!contextual}
          expected={q.expected}
          readOnly
        />
      </div>
      <div className="inline preview-feedback-actions">
        {!result.correct && q.exercise === 'ja-en-type' && onAcceptAnswer && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => onAcceptAnswer(result.answer.trim())}
          >
            Also accept “{result.answer.trim()}”
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setResult(undefined);
            setAnswer('');
            setTiles([]);
          }}
        >
          Try again
        </Button>
      </div>
    </div>
  );
  if (exercise.render === 'introduction' || exercise.render === 'mental')
    return (
      <div className="question-area" data-renderer={exercise.render}>
        <div className="question-prompt ja-with-audio" lang="ja">
          <PromptWord>
            <h2>{target.japanese}</h2>
          </PromptWord>
        </div>
        <RecallCard
          discovery={exercise.render === 'introduction'}
          word={target}
          example={q.example}
          direction={q.recallDirection}
          expected={q.expected}
          equivalents={q.equivalents}
          otherMeanings={q.otherMeanings}
          revealed={revealed}
          onReveal={() => setRevealed(true)}
          onRate={(i) =>
            setRating(
              exercise.render === 'introduction'
                ? familiarityLabels[familiarities[i]]
                : mentalRatingLabels[mentalRatings[i]],
            )
          }
          readOnly
        />
        {revealed && (
          <p className="muted preview-note" role="status">
            {rating ? `${rating} chosen. ` : ''}In practice this choice is saved; here it is not.{' '}
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setRevealed(false);
                setRating(undefined);
              }}
            >
              Start again
            </Button>
          </p>
        )}
      </div>
    );
  if (exercise.render === 'matching')
    return (
      <div className="question-area" data-renderer="matching">
        <p className="muted">Select a Japanese word, then its English meaning.</p>
        <div className="matching-board">
          <div>
            {q.targets.map((w) => (
              <div className="match-item" key={w.id}>
                <button
                  type="button"
                  className={`match-card japanese-card ${left === w.id ? 'selected' : ''} ${pairs[w.id] ? 'matched' : ''} ${missed === w.id ? 'incorrect-choice' : ''}`}
                  disabled={!!pairs[w.id]}
                  onClick={() => setLeft(left === w.id ? '' : w.id)}
                >
                  <span lang="ja">{w.japanese}</span>
                </button>
              </div>
            ))}
          </div>
          <div>
            {q.choices.map((choice) => (
              <button
                type="button"
                key={choice.id}
                className={`match-card ${pairs[choice.id] ? 'matched' : ''}`}
                disabled={!left || !!pairs[choice.id]}
                onClick={() => {
                  const pair = q.targets.find((w) => w.id === left);
                  if (exercise.evaluate(q, choice.id, pair)) {
                    setPairs({ ...pairs, [left]: true });
                    setMissed(undefined);
                  } else setMissed(left);
                  setLeft('');
                }}
              >
                <span className="match-meaning">{choice.label}</span>
              </button>
            ))}
          </div>
        </div>
        <p role="status" className="muted">
          {missed ? 'Incorrect pair. Try another pairing.' : ''}
        </p>
        {summary}
        <p className="muted field-hint">The other pairs come from your library and vary.</p>
      </div>
    );
  return (
    <div className="question-area" data-renderer={exercise.render} data-exercise={q.exercise}>
      <div
        className={`question-prompt ${english ? 'english-prompt' : ''} ${contextual ? 'contextual-prompt' : ''}`}
        lang={english ? 'en' : 'ja'}
      >
        {contextual ? (
          <SentenceText
            text={q.prompt}
            referenced={q.example?.vocabularyIds}
            conceal={q.example?.targetSurface || target.japanese}
          />
        ) : (
          <PromptWord>{q.prompt}</PromptWord>
        )}
      </div>
      {contextual && q.example?.translation && (
        <p className="context-translation" lang="en">
          {q.example.translation}
        </p>
      )}
      {q.exercise === 'sentence-completion' && !result && (
        <p className="muted">Type the missing expression.</p>
      )}
      {q.exercise === 'reading' && !result && <p className="muted">Type the kana reading.</p>}
      {exercise.render === 'choice' ? (
        <div className="answer-options">
          {q.choices.map((choice) => (
            <div className="choice-item" key={choice.id}>
              <button
                type="button"
                className={`answer-card ${result && choice.id === target.id ? 'correct-choice' : ''} ${result?.choiceId === choice.id && !result.correct ? 'incorrect-choice' : ''}`}
                disabled={!!result}
                onClick={() => check(choice.label, choice.id)}
              >
                <span lang={q.exercise === 'en-ja-choice' || contextual ? 'ja' : 'en'}>
                  {choice.label}
                </span>
              </button>
            </div>
          ))}
        </div>
      ) : exercise.render === 'word-building' ? (
        <WordBuilding
          tiles={q.tiles ?? []}
          selected={tiles}
          submitted={result ? tiles.map((i) => q.tiles![i]) : undefined}
          result={result ? (result.correct ? 'correct' : 'incorrect') : undefined}
          disabled={!!result}
          onSelect={(i) => !tiles.includes(i) && setTiles([...tiles, i])}
          onRemove={(i) => setTiles(tiles.filter((value) => value !== i))}
          onClear={() => setTiles([])}
          onCheck={() => check(tiles.map((i) => q.tiles![i]).join(''))}
          submitLabel="Check answer"
        />
      ) : (
        <form
          className="answer-form"
          autoComplete="off"
          data-answered={!!result || undefined}
          data-result={result ? (result.correct ? 'correct' : 'incorrect') : undefined}
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!answer.trim()) return;
            const finalized = finalizeKana(input.current?.value ?? answer, kana);
            setAnswer(finalized);
            check(finalized);
          }}
        >
          <JapaneseInput
            inputRef={input}
            enabled={kana}
            showToggle={false}
            onToggle={() => {}}
            aria-label="Your answer"
            type="text"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            lang={category ? 'ja' : 'en'}
            placeholder={category ? 'ここに入力…' : 'Type the English meaning…'}
            value={result ? result.answer : answer}
            disabled={!!result}
            onValueChange={setAnswer}
          />
          <Button type="submit" disabled={!!result || !answer.trim()}>
            Check answer
          </Button>
        </form>
      )}
      {feedback}
      {!result && summary}
    </div>
  );
}
