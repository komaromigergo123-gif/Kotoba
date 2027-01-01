import {
  Fragment,
  useId,
  type ComponentProps,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { AnswerLookup } from '../dictionary/AnswerLookup';
import { Eye, Info } from 'lucide-react';
import { Button } from '../components/ui';
import { JapaneseInput } from '../components/JapaneseInput';
import { SentenceText } from '../furigana/SentenceText';
import type { Attempt, Question, Word } from '../domain/models';
import { registry } from './exercises';
import { FooterSlot } from './ExerciseFooter';
import { PromptWord } from './PromptWord';
import {
  contextualQuestion,
  englishPrompt,
  modeRules,
  promptTranslation,
  questionHint,
  type ExerciseMode,
} from './exerciseMode';

/**
 * The exercise renderers shared by introductions, practice, editor previews, assessments and
 * exams (v0.17.0, issue #22 77B). They only show a question and report what the learner does:
 * grading, saving and navigation belong to the caller, so a preview cannot change anything.
 */

/** A reading or a note that tells words written alike apart (v0.17.0, issue #22 29A). */
export function Disambiguation({ question: q }: { question: Question }) {
  const hint = q.disambiguation;
  if (hint?.notWords?.length)
    return (
      <p className="prompt-disambiguation prompt-conflicts">
        <Info size={15} aria-hidden="true" /> Not <span lang="ja">{hint.notWords.join('、')}</span>
      </p>
    );
  if (hint?.reading)
    return (
      <p className="prompt-disambiguation" lang="ja">
        <span className="sr-only" lang="en">
          Read as{' '}
        </span>
        {hint.reading}
      </p>
    );
  if (hint?.notReadings?.length)
    return (
      <p className="prompt-disambiguation">
        Not the word read <span lang="ja">{hint.notReadings.join('、')}</span>
      </p>
    );
  return null;
}

/** Help that is over once the question is answered: out of sight, its room kept. */
function Held({ answered, children }: { answered: boolean; children: ReactNode }) {
  return (
    <div className={answered ? 'prompt-held' : undefined} aria-hidden={answered || undefined}>
      {children}
    </div>
  );
}

/** Task directions stay above the stage, including while feedback is open. */
export function ExerciseInstruction({
  question: q,
  mode,
  acceptKana,
}: {
  question: Question;
  mode: ExerciseMode;
  acceptKana?: boolean;
}) {
  if (!modeRules[mode].instruction) return null;
  let text: ReactNode;
  switch (q.exercise) {
    case 'matching':
      text = 'Match each Japanese word to its meaning.';
      break;
    case 'mental':
      text =
        q.recallDirection === 'production'
          ? 'Recall the Japanese word.'
          : q.recallDirection === 'reading'
            ? 'Recall the reading.'
            : q.recallDirection === 'meaning'
              ? 'Recall the meaning.'
              : 'Recall the meaning and reading.';
      break;
    case 'en-ja-type':
      text = acceptKana ? 'Type the Japanese word (kana accepted).' : 'Type the written form.';
      break;
    case 'sentence-completion':
      text = 'Complete the sentence using the correct form.';
      break;
    case 'context-meaning': {
      const target = q.example?.targetSurface;
      text =
        target && q.prompt.includes(target) ? (
          <>
            Type the highlighted expression’s meaning.
            <span className="sr-only">
              {' '}
              Answer for <span lang="ja">{target}</span>.
            </span>
          </>
        ) : (
          'Type the meaning in this sentence.'
        );
      break;
    }
  }
  if (!text && mode === 'preview') return null;
  return (
    <p
      className="exercise-instruction"
      id={q.exercise === 'context-meaning' ? `context-${q.id}` : undefined}
    >
      {text}
    </p>
  );
}

/** The prompt with everything that belongs to it: speaker, reading, translation and hints. */
export function QuestionPrompt({
  question: q,
  audio,
  readingVisible = false,
  answered = false,
  children,
}: {
  question: Question;
  mode: ExerciseMode;
  audio?: ReactNode;
  /** The word's reading is shown over the prompt (automatic or Show reading). */
  readingVisible?: boolean;
  /** After submission hold space for help that is no longer needed. */
  answered?: boolean;
  /** Between the prompt and its translation: the reading control. */
  children?: ReactNode;
}) {
  const target = q.targets[0];
  const contextual = contextualQuestion(q);
  const english = englishPrompt(q);
  const contextTarget = q.exercise === 'context-meaning' ? q.example?.targetSurface : undefined;
  const parts = contextTarget ? q.prompt.split(contextTarget) : [];
  const highlighted = parts.length > 1;
  const ruby = readingVisible && !q.example?.targetVocabularyId && q.exercise !== 'reading';
  const read = (
    <ruby>
      {q.prompt}
      <rt>{target.reading}</rt>
    </ruby>
  );
  const translation = promptTranslation(q);
  const hint = questionHint(q);
  return (
    <div className="prompt-block">
      <div
        className={`question-prompt ${english ? 'english-prompt' : ''} ${contextual ? 'contextual-prompt' : ''}`}
        lang={english ? 'en' : 'ja'}
      >
        {ruby && contextual && !q.exercise.startsWith('en-') ? (
          read
        ) : highlighted ? (
          parts.map((part, i) => (
            <Fragment key={i}>
              {i > 0 && <mark>{contextTarget}</mark>}
              <SentenceText text={part} referenced={q.example?.vocabularyIds} />
            </Fragment>
          ))
        ) : contextual ? (
          // Sentence furigana (D22) never reads the tested word or the blank.
          <SentenceText
            text={q.prompt}
            referenced={q.example?.vocabularyIds}
            conceal={q.example?.targetSurface || target.japanese}
          />
        ) : (
          // A word prompt is centered on its own; its speaker hangs beside it (v0.14.12).
          <PromptWord audio={audio}>
            {ruby && !q.exercise.startsWith('en-') ? read : q.prompt}
          </PromptWord>
        )}
        {contextual && audio}
      </div>
      {/* Everything between the prompt and the answer shares one line's room, so the answer starts
          at the same place in every exercise (#26). What only helps before answering keeps its
          room afterwards (`Held`), and the stage takes it back when feedback needs it. */}
      <div className="prompt-support">
        {hint && (
          <Held answered={answered}>
            <p className="prompt-hint">{hint}</p>
          </Held>
        )}
        {(!readingVisible || !!q.disambiguation?.notWords?.length) && q.disambiguation && (
          <Held answered={answered}>
            <Disambiguation question={q} />
          </Held>
        )}
        {children}
        {readingVisible && q.example?.targetVocabularyId && (
          <p className="muted revealed-reading" lang="ja">
            {target.reading}
          </p>
        )}
        {translation && (
          <p className="context-translation" lang="en">
            {translation}
          </p>
        )}
        {q.exercise === 'context-meaning' && !highlighted && (
          <p className="muted">
            Meaning of <strong lang="ja">{contextTarget || target.japanese}</strong>
          </p>
        )}
      </div>
    </div>
  );
}

/** A word shown before its answer: introductions, Familiarize and their previews. */
export function WordPrompt({ word, audio }: { word: Word; audio?: ReactNode }) {
  return (
    <div className="prompt-block">
      <div className="question-prompt ja-with-audio" lang="ja">
        <PromptWord audio={audio}>
          <h2>{word.japanese}</h2>
        </PromptWord>
      </div>
      <div className="prompt-support" />
    </div>
  );
}

export function RevealAnswer({
  disabled,
  onReveal,
  shortcut,
}: {
  disabled: boolean;
  onReveal: () => void;
  shortcut?: ReactNode;
}) {
  // On phones Reveal answer sits in the action footer below the primary action (v0.14.11).
  return (
    <FooterSlot slot="secondary">
      <div className="reveal-action">
        <Button type="button" variant="ghost" disabled={disabled} onClick={onReveal}>
          <Eye size={16} />
          Reveal answer {shortcut}
        </Button>
      </div>
    </FooterSlot>
  );
}

export function ChoiceOptions({
  question: q,
  mode,
  answered,
  chosen,
  pressed,
  disabled,
  onChoose,
  shortcut,
  audio,
}: {
  question: Question;
  mode: ExerciseMode;
  answered: boolean;
  /** The wrong option the learner chose, after answering. */
  chosen?: string;
  /** The option pressed a moment ago, until its result is known. */
  pressed?: string;
  disabled: boolean;
  onChoose: (id: string) => void;
  shortcut?: (index: number) => ReactNode;
  audio?: (choice: Question['choices'][number]) => ReactNode;
}) {
  const { outcome } = modeRules[mode];
  const target = q.targets[0];
  const japanese = q.exercise === 'en-ja-choice' || q.exercise === 'sentence-choice';
  return (
    <div className="answer-options" data-pressed={pressed ? '' : undefined}>
      {q.choices.map((choice, index) => (
        <div className="choice-item" key={choice.id}>
          <button
            type="button"
            className={`answer-card ${outcome && answered && choice.id === target.id ? 'correct-choice' : ''} ${outcome && answered && chosen === choice.id ? 'incorrect-choice' : ''} ${pressed === choice.id ? 'pressed-choice' : ''}`}
            disabled={disabled}
            onClick={() => onChoose(choice.id)}
          >
            <span lang={japanese ? 'ja' : 'en'}>{choice.label}</span>
            {shortcut?.(index)}
          </button>
          {audio?.(choice)}
        </div>
      ))}
    </div>
  );
}

export type PairResult = 'correct' | 'incorrect' | 'skipped' | 'revealed' | undefined;
const pairStyle = (resolved: boolean, outcome: boolean, result: PairResult) =>
  !resolved
    ? ''
    : !outcome
      ? 'submitted'
      : result === 'correct'
        ? 'matched'
        : result === 'incorrect'
          ? 'incorrect-choice'
          : 'submitted';
const pairLabel = (outcome: boolean, result: PairResult) =>
  !outcome
    ? 'Saved'
    : result === 'incorrect'
      ? 'Incorrect'
      : result === 'skipped'
        ? 'Skipped'
        : result === 'revealed'
          ? 'Answer revealed'
          : 'Saved';

function PairMark({ outcome, result }: { outcome: boolean; result: PairResult }) {
  return outcome && result === 'correct' ? (
    <small className="sr-only">Correct pair</small>
  ) : (
    <small>{pairLabel(outcome, result)}</small>
  );
}

export function MatchingBoard({
  question: q,
  mode,
  once = false,
  selected,
  leftResolved,
  rightResolved,
  missed,
  disabled,
  onSelect,
  onMatch,
  shortcut,
  audio,
  reveal,
  children,
}: {
  question: Question;
  mode: ExerciseMode;
  /** Exams save the first pairing; otherwise a wrong pair can be tried again. */
  once?: boolean;
  selected: string;
  leftResolved: (id: string) => { result: PairResult } | undefined;
  rightResolved: (id: string) => { result: PairResult } | undefined;
  /** The wrong pair just tried. */
  missed?: { left: string; right?: string };
  disabled: boolean;
  onSelect: (id: string) => void;
  onMatch: (choiceId: string) => void;
  shortcut?: (action: string, active: boolean) => ReactNode;
  audio?: (word: Word) => ReactNode;
  reveal?: ReactNode;
  children?: ReactNode;
}) {
  const { outcome } = modeRules[mode];
  const wrong = outcome ? missed : undefined;
  return (
    <>
      <div className="matching-board">
        <div>
          {q.targets.map((word, index) => {
            const resolved = leftResolved(word.id);
            return (
              <div className="match-item" key={word.id}>
                <button
                  type="button"
                  className={`match-card japanese-card ${selected === word.id ? 'selected' : ''} ${pairStyle(!!resolved, outcome, resolved?.result)} ${wrong?.left === word.id ? 'incorrect-choice' : ''}`}
                  disabled={disabled || !!resolved}
                  onClick={() => onSelect(selected === word.id ? '' : word.id)}
                >
                  <span lang="ja">{word.japanese}</span>
                  {shortcut?.(`left${index + 1}`, !resolved)}
                  {resolved && <PairMark outcome={outcome} result={resolved.result} />}
                  {!once && wrong?.left === word.id && <small>Try again</small>}
                </button>
                {audio && <div className="match-audio">{audio(word)}</div>}
              </div>
            );
          })}
        </div>
        <div>
          {q.choices.map((choice, index) => {
            const resolved = rightResolved(choice.id);
            return (
              <button
                type="button"
                key={choice.id}
                className={`match-card ${pairStyle(!!resolved, outcome, resolved?.result)} ${wrong?.right === choice.id ? 'incorrect-choice' : ''}`}
                disabled={disabled || !selected || !!resolved}
                onClick={() => onMatch(choice.id)}
              >
                <span className="match-meaning">{choice.label}</span>
                {shortcut?.(`right${index + 1}`, !!selected && !resolved)}
                {resolved && <PairMark outcome={outcome} result={resolved.result} />}
                {!once && wrong?.right === choice.id && <small>Try again</small>}
              </button>
            );
          })}
        </div>
      </div>
      {reveal}
      {children}
      <p role="status" className="muted">
        {wrong
          ? once
            ? 'Incorrect pair saved. Continue with another word.'
            : 'Incorrect pair. Try another pairing.'
          : ''}
      </p>
    </>
  );
}

export function MatchingComplete({
  allMatched,
  children,
}: {
  allMatched: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      className={`feedback matching-complete ${allMatched ? 'feedback-correct' : ''}`}
      role="status"
    >
      <strong>{allMatched ? 'All pairs matched' : 'All pairs completed'}</strong>
      {children}
    </div>
  );
}

/** Which kana preference applies to a typed answer; none for an English one. */
export const answerCategory = (q: Question) =>
  q.exercise === 'en-ja-type'
    ? ('production' as const)
    : q.exercise === 'reading'
      ? ('reading' as const)
      : q.exercise === 'sentence-completion'
        ? ('completion' as const)
        : undefined;

/**
 * The language a typed answer is accepted in (#26): stated beside the field, before and while
 * typing, because the same Japanese prompt asks for its meaning or its reading.
 */
export const answerLanguage = (q: Question) =>
  q.exercise === 'reading' ? 'kana' : answerCategory(q) ? 'Japanese' : 'English';

/** A sample of the script to type, so the three languages differ in more than words and color. */
const answerScripts = { English: 'Aa', kana: 'かな', Japanese: '漢字' } as const;

/** A typed answer: the field and, on its right, the caller's Check answer. */
export function TypedAnswer({
  question: q,
  mode,
  id,
  inputRef,
  value,
  submitted,
  result,
  disabled,
  kana,
  onKanaToggle,
  onSubmit,
  children,
  ...input
}: {
  question: Question;
  mode: ExerciseMode;
  id?: string;
  inputRef: RefObject<HTMLInputElement | null>;
  value: string;
  /** Submitted: the answer is locked in place. */
  submitted: boolean;
  result?: string;
  disabled: boolean;
  kana: boolean;
  /** Changes the saved kana preference; without it no toggle shows. */
  onKanaToggle?: () => void;
  onSubmit: () => void;
  children?: ReactNode;
} & Pick<
  ComponentProps<typeof JapaneseInput>,
  'onValueChange' | 'onCompositionStart' | 'onCompositionEnd' | 'onBlur' | 'aria-describedby'
>) {
  const category = answerCategory(q);
  const language = answerLanguage(q);
  const cue = useId();
  return (
    <form
      id={id}
      className="answer-form"
      data-language={language.toLowerCase()}
      autoComplete="off"
      data-answered={submitted || undefined}
      data-result={submitted && modeRules[mode].outcome ? result : undefined}
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        event.stopPropagation();
        onSubmit();
      }}
    >
      <span className="answer-language">
        <span
          className="answer-script"
          aria-hidden="true"
          lang={language === 'English' ? 'en' : 'ja'}
        >
          {answerScripts[language]}
        </span>
        <span id={cue}>Answer in {language}</span>
      </span>
      <JapaneseInput
        {...input}
        aria-describedby={[cue, input['aria-describedby']].filter(Boolean).join(' ')}
        inputRef={inputRef}
        enabled={kana}
        showToggle={!!category && !submitted && !!onKanaToggle}
        onToggle={onKanaToggle ?? (() => {})}
        aria-label="Your answer"
        {...(mode === 'preview' ? {} : { 'data-practice-answer': true })}
        type="text"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        lang={category ? 'ja' : 'en'}
        placeholder={category ? 'ここに入力…' : 'Type the meaning…'}
        value={value}
        disabled={disabled}
      >
        {modeRules[mode].lookup && submitted && result === 'incorrect' && !!value.trim() && (
          <AnswerLookup field answer={value} isEnglish={language === 'English'} />
        )}
      </JapaneseInput>
      {children}
    </form>
  );
}

/** Only saved, incorrect text is eligible in history and submitted exam review. */
export function ReviewedAnswer({ question, attempt }: { question: Question; attempt?: Attempt }) {
  if (
    attempt?.result === 'incorrect' &&
    attempt.answer.trim() &&
    registry[question.exercise].render === 'typing'
  )
    return (
      <AnswerLookup answer={attempt.answer} isEnglish={answerLanguage(question) === 'English'} />
    );
  return attempt?.answer || (attempt?.result === 'skipped' ? 'Skipped' : '—');
}
