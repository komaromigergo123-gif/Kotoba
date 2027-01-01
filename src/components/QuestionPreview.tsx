import { correction } from '../practice/conjugation';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, EyeOff, Pencil, Plus, RotateCcw } from 'lucide-react';
import { japanese, type Example, type Question, type Word } from '../domain/models';
import { registry } from '../practice/exercises';
import { FooterContext } from '../practice/ExerciseFooter';
import { ShortcutHints } from '../practice/ShortcutKey';
import { RecallCard } from '../practice/RecallCard';
import { exampleCaption } from '../practice/wordExample';
import { WordBuilding } from '../practice/WordBuilding';
import { VocabularyFeedback } from '../practice/VocabularyFeedback';
import { PracticeFeedback, type Observation } from '../practice/PracticeFeedback';
import { AcceptAnswer } from '../practice/AcceptAnswer';
import {
  answerCategory,
  ChoiceOptions,
  MatchingBoard,
  MatchingComplete,
  ExerciseInstruction,
  QuestionPrompt,
  RevealAnswer,
  TypedAnswer,
  WordPrompt,
} from '../practice/ExerciseView';
import { promptTranslation } from '../practice/exerciseMode';
import { Button, Field } from './ui';
import { finalizeKana } from './JapaneseInput';
import { useApp } from '../app/context';
import type { PreviewEntry, PreviewId, PreviewNeed } from './previews';
import { revealWithin, useEditHighlight, type EditField, type EditTarget } from './editHighlight';

/**
 * The one live preview of an editor (v0.16.7): a single exercise dropdown and the question the
 * real generator builds from the draft, shown by the practice renderers and answered with the
 * real grading (v0.17.0, 77B). Nothing it does is saved, and it never plays or requests audio.
 * Restart preview clears only the try. A rejected typed meaning offers Always accept, which only
 * adds the answer to the editor's draft. Guidance stays outside the simulated exercise.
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
  onGuide,
  sentenceOf,
  feedbackExample,
  hiddenNote,
  editingField,
  draftNote,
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
  /** Lead to the control that provides what an exercise needs (v0.16.9). */
  onGuide?: (need: PreviewNeed, sentenceId?: string) => void;
  /** Word previews: a sentence, to name the sentences a need applies to. */
  sentenceOf?: (id: string) => Example | undefined;
  /** After answering in a word preview: the sentence practice shows with the word. */
  feedbackExample?: Example;
  /** The edited note is hidden: After answering shows the cue, which leads to Hide note. */
  hiddenNote?: () => void;
  /** The field being edited, also while it is still empty. */
  editingField?: EditField;
  /** The hidden note being written, shown in After answering while it is edited. */
  draftNote?: DraftNote;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const [round, setRound] = useState(0);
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
        {entry.question && (
          <Button
            type="button"
            variant="secondary"
            className="preview-restart"
            onClick={() => setRound((n) => n + 1)}
          >
            <RotateCcw size={16} aria-hidden="true" /> Restart preview
          </Button>
        )}
      </div>
      {entries.length > 1 && (
        <Field label="Exercise">
          <select
            value={entry.id}
            onChange={(event) => onSelect(event.target.value as PreviewId)}
            className="preview-select"
          >
            {entries.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </Field>
      )}
      <div ref={panel} className="preview-content">
        <div className="preview-panel" role="region" aria-label={`${entry.label} preview`}>
          {/* Inline actions: no phone footer, no shortcut hints, no audio. */}
          <FooterContext.Provider value={null}>
            <ShortcutHints.Provider value={false}>
              {entry.needs ? (
                <PreviewGuide
                  need={entry.needs}
                  sentences={entry.sentences}
                  sentenceOf={sentenceOf}
                  onGuide={onGuide}
                />
              ) : entry.reason ? (
                <p className="preview-unavailable" role="status">
                  {entry.reason}
                </p>
              ) : entry.id === 'after-answering' ? (
                word && (
                  <AfterAnswering
                    word={word}
                    example={example ?? feedbackExample}
                    contextual={!!example?.segments.some((segment) => segment.blank)}
                    hiddenNote={hiddenNote}
                    draftNote={draftNote}
                  />
                )
              ) : entry.id === 'example' ? (
                word &&
                example && (
                  <div className="preview-example">
                    <VocabularyFeedback word={word} example={example} contextual readOnly />
                  </div>
                )
              ) : (
                entry.question && (
                  <>
                    <ExerciseInstruction question={entry.question} mode="preview" />
                    <PreviewQuestion
                      key={`${round}:${questionKey(entry.question)}`}
                      question={entry.question}
                      onAcceptAnswer={onAcceptAnswer}
                    />
                  </>
                )
              )}
            </ShortcutHints.Provider>
          </FooterContext.Provider>
        </div>
        {entry.question && editingField && answerFields.includes(editingField) && (
          <AcceptedAnswers question={entry.question} />
        )}
      </div>
    </section>
  );
}

const questionKey = ({ id: _id, ...question }: Question) => JSON.stringify(question);

const guideText: Record<PreviewNeed, string> = {
  sentence: 'This exercise needs a sentence.',
  blank: 'This exercise needs Fill in the blank.',
  picker: 'This exercise needs a blank.',
  choices: 'Your vocabulary has no clearly different word to offer as a wrong choice yet.',
};
// Named apart from the editor controls they lead to.
const guideAction: Record<PreviewNeed, string> = {
  sentence: 'Add a sentence',
  blank: 'Turn on Fill in the blank',
  picker: 'Choose the blank',
  choices: 'Add a wrong choice',
};

/**
 * What an exercise still needs, under its normal name (v0.16.9): one short sentence and the action
 * that leads to the control. A word with several candidate sentences lists each as an editable row
 * (v0.17.0): its Japanese, translation and a pencil.
 */
function PreviewGuide({
  need,
  sentences,
  sentenceOf,
  onGuide,
}: {
  need: PreviewNeed;
  sentences?: string[];
  sentenceOf?: (id: string) => Example | undefined;
  onGuide?: (need: PreviewNeed, sentenceId?: string) => void;
}) {
  const named = (sentences ?? []).flatMap((id) => sentenceOf?.(id) ?? []);
  return (
    <div className="preview-guide" role="status">
      <p>
        {named.length > 1
          ? need === 'choices'
            ? 'Choose a sentence to add a wrong choice to.'
            : 'Choose a sentence to turn on Fill in the blank.'
          : guideText[need]}
      </p>
      {onGuide &&
        (named.length > 1 ? (
          <div className="preview-guide-actions">
            {named.map((sentence) => (
              <button
                key={sentence.id}
                type="button"
                className="sentence-row-main preview-guide-sentence"
                aria-label={`Edit sentence ${sentence.japanese}`}
                onClick={() => onGuide(need, sentence.id)}
              >
                <span className="sentence-row-text">
                  <span lang="ja" className="sentence-row-japanese">
                    {sentence.japanese}
                  </span>
                  <span className="sentence-row-translation">{sentence.translation}</span>
                </span>
                <Pencil size={16} aria-hidden className="sentence-row-pencil" />
              </button>
            ))}
          </div>
        ) : (
          <Button type="button" variant="secondary" onClick={() => onGuide(need, named[0]?.id)}>
            {need === 'choices' || need === 'sentence' ? <Plus size={16} /> : null}
            {guideAction[need]}
          </Button>
        ))}
    </div>
  );
}

/** A hidden note while it is being written: shown here only, marked as hidden in practice. */
export type DraftNote = { field: 'note' | 'word-note'; text: string };

/**
 * After answering (v0.16.8; a preview mode since v0.16.9): the real feedback of a correct answer
 * built from the draft, as practice shows it. A hidden note shows a quiet cue outside the
 * simulated answer, in the editor only; while it is written, the note itself shows too (v0.17.0),
 * in a dashed outline that sets it apart from what practice shows.
 */
function AfterAnswering({
  word,
  example,
  contextual,
  hiddenNote,
  draftNote,
}: {
  word: Word;
  example?: Example;
  contextual: boolean;
  hiddenNote?: () => void;
  draftNote?: DraftNote;
}) {
  const cue = useRef<HTMLButtonElement>(null);
  // In the compact phone preview the cue stays in sight while the note is edited.
  const hidden = !!hiddenNote;
  useLayoutEffect(() => {
    const panel = cue.current?.closest('.preview-panel');
    if (panel && cue.current) revealWithin(panel, cue.current.getBoundingClientRect());
  }, [hidden, draftNote?.text]);
  return (
    <div className="after-answering">
      <div className="feedback feedback-correct">
        <div>
          <strong>Correct</strong>
          <VocabularyFeedback word={word} example={example} contextual={contextual} readOnly />
          {draftNote && (
            <p
              className={`draft-note ${draftNote.field === 'note' ? 'learning-note' : 'learning-word-note'}`}
            >
              {draftNote.text}
            </p>
          )}
        </div>
      </div>
      {hiddenNote && (
        <button
          ref={cue}
          type="button"
          className="note-hidden-cue"
          onPointerDown={(event) => event.preventDefault()}
          onClick={hiddenNote}
        >
          <EyeOff size={15} aria-hidden /> Note hidden in practice
        </button>
      )}
    </div>
  );
}

/**
 * After answering shown on its own while a note is edited (v0.16.9): beside the editor on wide
 * screens, pinned above the fields on phones, even when the preview was closed.
 */
export function FeedbackPreview({
  word,
  example,
  contextual,
  reason,
  highlight,
  hiddenNote,
  draftNote,
}: {
  word?: Word;
  example?: Example;
  contextual?: boolean;
  /** Why no feedback can be built yet. */
  reason?: string;
  highlight?: EditTarget;
  hiddenNote?: () => void;
  draftNote?: DraftNote;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  useEditHighlight(panel, highlight, 'feedback');
  return (
    <section className="editor-preview feedback-preview" aria-labelledby={`${id}-title`}>
      <div className="editor-preview-heading">
        <h3 id={`${id}-title`}>After answering</h3>
      </div>
      <div ref={panel} className="preview-panel" role="region" aria-label="After answering preview">
        {word && !reason ? (
          <AfterAnswering
            word={word}
            example={example}
            contextual={contextual ?? !!example?.segments?.some((segment) => segment.blank)}
            hiddenNote={hiddenNote}
            draftNote={draftNote}
          />
        ) : (
          <p className="muted preview-waiting">
            {reason ?? 'Choose the word this sentence practices.'}
          </p>
        )}
      </div>
    </section>
  );
}

/**
 * What an editor preview has recorded of the learner's try: nothing outside this component, so
 * Restart preview (a new key) is the only state there is to reset.
 */
type Outcome = Observation & { targetId: string; answer: string; choiceId?: string };

/** One question answered with the practice renderers and the real grading (77B). */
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
  const [outcome, setOutcome] = useState<Outcome>();
  const [revealed, setRevealed] = useState(false);
  const [rated, setRated] = useState<0 | 1 | 2>();
  const [tiles, setTiles] = useState<number[]>([]);
  const [left, setLeft] = useState('');
  const [pairs, setPairs] = useState<Record<string, 'correct' | 'revealed'>>({});
  const [missed, setMissed] = useState<{ left: string; right: string }>();
  const input = useRef<HTMLInputElement>(null);
  const { settings } = useApp();
  // The answer field converts romaji as in practice, by the same setting.
  const category = answerCategory(q);
  const kana = !!category && (settings.kanaInput?.[category] ?? true);
  const mode = exercise.render === 'introduction' ? 'introduction' : 'preview';
  const [guidance, setGuidance] = useState<string>();
  const check = (value: string, choiceId?: string) => {
    const message = correction(q, value);
    if (message && !guidance) {
      setGuidance(message);
      return;
    }
    const correct = exercise.evaluate(q, choiceId ?? value);
    setOutcome({
      targetId: target.id,
      answer: value,
      choiceId,
      result: correct ? 'correct' : 'incorrect',
      expected: q.expected,
      equivalent:
        correct &&
        !!q.equivalents?.some((e) => japanese(e, q.acceptKana) === japanese(value, q.acceptKana)),
    });
  };
  const next = q.targets.find((word) => !pairs[word.id]);
  const reveal = () => {
    if (!next) return;
    if (exercise.render === 'matching') setPairs({ ...pairs, [next.id]: 'revealed' });
    setMissed(undefined);
    setOutcome({
      targetId: next.id,
      answer: '',
      result: 'revealed',
      expected: exercise.render === 'matching' ? next.meanings : q.expected,
    });
  };
  const answered = !!outcome;
  const shown = answered && outcome.result !== 'revealed';
  const word = q.targets.find((item) => item.id === outcome?.targetId) ?? target;
  const revealAction = !answered && <RevealAnswer disabled={!next} onReveal={reveal} />;
  if (exercise.render === 'introduction' || exercise.render === 'mental')
    return (
      <div className="question-area" data-renderer={exercise.render} data-exercise={q.exercise}>
        {exercise.render === 'introduction' ? (
          <WordPrompt word={target} />
        ) : (
          <QuestionPrompt question={q} mode={mode} answered={revealed} />
        )}
        <RecallCard
          discovery={exercise.render === 'introduction'}
          word={target}
          example={q.example}
          exampleCaption={exampleCaption(q, target, q.example)}
          direction={q.recallDirection}
          expected={q.expected}
          equivalents={q.equivalents}
          otherMeanings={q.otherMeanings}
          revealed={revealed}
          onReveal={() => setRevealed(true)}
          rated={rated}
          onRate={setRated}
          readOnly
        />
      </div>
    );
  const complete = exercise.render === 'matching' && !outcome && !next;
  return (
    <div className="question-area" data-renderer={exercise.render} data-exercise={q.exercise}>
      {exercise.render === 'matching' ? (
        <MatchingBoard
          question={q}
          mode={mode}
          selected={left}
          leftResolved={(id) => (pairs[id] ? { result: pairs[id] } : undefined)}
          rightResolved={(id) => (pairs[id] ? { result: pairs[id] } : undefined)}
          missed={missed}
          disabled={answered}
          onSelect={setLeft}
          onMatch={(choiceId) => {
            const pair = q.targets.find((item) => item.id === left);
            if (exercise.evaluate(q, choiceId, pair)) {
              setPairs({ ...pairs, [left]: 'correct' });
              setMissed(undefined);
            } else setMissed({ left, right: choiceId });
            setLeft('');
          }}
          reveal={!complete && revealAction}
        />
      ) : (
        <>
          <QuestionPrompt question={q} mode={mode} answered={answered} />
          {exercise.render === 'choice' ? (
            <ChoiceOptions
              question={q}
              mode={mode}
              answered={answered}
              chosen={outcome?.result === 'incorrect' ? outcome.choiceId : undefined}
              disabled={answered}
              onChoose={(id) =>
                check(q.choices.find((choice) => choice.id === id)?.label ?? id, id)
              }
            />
          ) : exercise.render === 'word-building' ? (
            (!answered || shown) && (
              <WordBuilding
                tiles={q.tiles ?? []}
                selected={tiles}
                submitted={shown ? tiles.map((i) => q.tiles![i]) : undefined}
                result={outcome?.result}
                disabled={answered}
                onSelect={(i) => !tiles.includes(i) && setTiles([...tiles, i])}
                onRemove={(i) => setTiles(tiles.filter((value) => value !== i))}
                onClear={() => setTiles([])}
                onCheck={() => check(tiles.map((i) => q.tiles![i]).join(''))}
                submitLabel="Check answer"
              />
            )
          ) : (
            (!answered || shown) && (
              <TypedAnswer
                question={q}
                mode={mode}
                inputRef={input}
                value={outcome ? outcome.answer : answer}
                submitted={answered}
                result={outcome?.result}
                disabled={answered}
                kana={kana}
                onValueChange={setAnswer}
                onSubmit={() => {
                  if (!answer.trim() || answered) return;
                  check(finalizeKana(input.current?.value ?? answer, kana));
                }}
              >
                <Button type="submit" disabled={answered || !answer.trim()}>
                  Check answer
                </Button>
              </TypedAnswer>
            )
          )}
          {!answered && guidance && <p role="status">{guidance}</p>}
          {revealAction}
        </>
      )}
      {complete && (
        <MatchingComplete allMatched={q.targets.every((item) => pairs[item.id] === 'correct')} />
      )}
      {outcome && (
        <PracticeFeedback
          feedback={outcome}
          question={q}
          word={word}
          target={target}
          promptTranslation={!!promptTranslation(q)}
          readOnly
          acceptance={
            outcome.result === 'incorrect' &&
            q.exercise === 'ja-en-type' &&
            onAcceptAnswer && (
              <AcceptAnswer
                question={q}
                answer={outcome.answer}
                onAlways={() => onAcceptAnswer(outcome.answer.trim())}
              />
            )
          }
        >
          {/* A revealed pair continues with the rest of its board, as in practice. */}
          {exercise.render === 'matching' && next && (
            <Button type="button" onClick={() => setOutcome(undefined)}>
              Continue
            </Button>
          )}
        </PracticeFeedback>
      )}
    </div>
  );
}

/** The fields that change what an exercise accepts; only while one is edited are answers listed. */
const answerFields: EditField[] = ['meaning', 'answer', 'typed', 'variant', 'reading'];

/**
 * What the shown exercise accepts, outside the simulated exercise and only while the answers are
 * being edited (v0.17.0, issue #22 38A). Practice itself never lists them before an answer.
 */
function AcceptedAnswers({ question: q }: { question: Question }) {
  const typed =
    registry[q.exercise].render === 'typing' || registry[q.exercise].render === 'word-building';
  if (!typed) return null;
  const accepted = [...new Set(q.expected)];
  return (
    <dl className="preview-summary">
      <dt>{q.exercise === 'ja-en-type' ? 'Accepted meanings' : 'Accepted answers'}</dt>
      <dd lang={q.exercise === 'ja-en-type' ? undefined : 'ja'}>{accepted.join(' / ')}</dd>
    </dl>
  );
}
