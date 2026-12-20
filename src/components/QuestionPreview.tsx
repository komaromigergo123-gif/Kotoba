import { useId, useRef, useState, type KeyboardEvent } from 'react';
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
import { Button } from './ui';
import { JapaneseInput, finalizeKana } from './JapaneseInput';
import { useApp } from '../app/context';
import type { PreviewEntry, PreviewId } from './previews';

/**
 * The live preview beside an editor (v0.16.6): one tab per exercise, each showing the question
 * the real generator builds from the draft, answered with the real grading. Nothing it does is
 * saved, and it never plays or requests audio.
 */
export function QuestionPreview({
  entries,
  word,
  example,
  title = 'Preview',
}: {
  entries: PreviewEntry[];
  /** The word the previews practice. */
  word?: Word;
  /** The draft sentence, for the Example tab. */
  example?: Example;
  title?: string;
}) {
  const id = useId();
  const [chosen, setChosen] = useState<PreviewId>(entries[0]?.id ?? 'introduction');
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const index = Math.max(
    0,
    entries.findIndex((entry) => entry.id === chosen),
  );
  const entry = entries[index];
  const move = (event: KeyboardEvent, from: number) => {
    const last = entries.length - 1;
    const next =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? from === last
          ? 0
          : from + 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? from === 0
            ? last
            : from - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setChosen(entries[next].id);
    tabs.current[next]?.focus();
  };
  if (!entry) return null;
  return (
    <section className="editor-preview" aria-labelledby={`${id}-title`}>
      <div className="editor-preview-heading">
        <h3 id={`${id}-title`}>{title}</h3>
        <p className="muted field-hint">Updates as you type. Answers here are not saved.</p>
      </div>
      <div className="preview-tabs" role="tablist" aria-label="Exercise to preview">
        {entries.map((item, i) => (
          <button
            key={item.id}
            ref={(node) => {
              tabs.current[i] = node;
            }}
            type="button"
            role="tab"
            id={`${id}-tab-${item.id}`}
            aria-selected={i === index}
            aria-controls={`${id}-panel`}
            tabIndex={i === index ? 0 : -1}
            data-unavailable={(!item.question && item.id !== 'example') || undefined}
            className="preview-tab"
            onClick={() => setChosen(item.id)}
            onKeyDown={(event) => move(event, i)}
          >
            {item.label}
            {!item.question && item.id !== 'example' && (
              <span className="sr-only"> (unavailable)</span>
            )}
          </button>
        ))}
      </div>
      <div
        className="preview-panel"
        role="tabpanel"
        id={`${id}-panel`}
        aria-labelledby={`${id}-tab-${entry.id}`}
      >
        {/* Inline actions: no phone footer, no shortcut hints, no audio. */}
        <FooterContext.Provider value={null}>
          <ShortcutHints.Provider value={false}>
            {entry.reason ? (
              <p className="preview-unavailable" role="status">
                <strong>Not available.</strong> {entry.reason}
              </p>
            ) : entry.id === 'example' ? (
              word &&
              example && (
                <div className="preview-example">
                  <p className="muted field-hint">
                    Shown with the word in introductions, word details and answer feedback.
                  </p>
                  <VocabularyFeedback word={word} example={example} contextual readOnly />
                </div>
              )
            ) : (
              entry.question && (
                <PreviewQuestion key={questionKey(entry.question)} question={entry.question} />
              )
            )}
          </ShortcutHints.Provider>
        </FooterContext.Provider>
      </div>
    </section>
  );
}

const questionKey = ({ id: _id, ...question }: Question) => JSON.stringify(question);

type Result = { answer: string; correct: boolean; choiceId?: string };

function PreviewQuestion({ question: q }: { question: Question }) {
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
