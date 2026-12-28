import { Button } from '../components/ui';
import type { Question, Word } from '../domain/models';

/** The sentence with its blank marked, to say which blank an accepted answer belongs to. */
function BlankInSentence({ question: q }: { question: Question }) {
  return (
    <span className="accept-blank" lang="ja">
      {q.example?.segments.map((part, i) =>
        part.blank ? <mark key={i}>{part.text}</mark> : <span key={i}>{part.text}</span>,
      )}
    </span>
  );
}

const onBlank = (q: Question) =>
  q.exercise === 'sentence-completion' && !!q.example?.segments.some((part) => part.blank);

/** Exactly what Always accept changes (v0.17.0, issue #22 28A): one word, or one blank. */
export function AcceptScope({ question: q, word }: { question: Question; word: Word }) {
  if (q.exercise === 'word-building' || q.exercise === 'en-ja-type')
    return (
      <>
        Accept for <span lang="ja">{word.japanese}</span> when asked for “{q.prompt}”.
      </>
    );
  if (onBlank(q))
    return (
      <>
        Accepted from now on for this blank only: <BlankInSentence question={q} />
      </>
    );
  if (q.exercise === 'context-meaning')
    return (
      <>
        Accepted from now on for this sentence only: <span lang="ja">{q.example?.japanese}</span>
      </>
    );
  return (
    <>
      Accepted from now on when you{' '}
      {q.exercise === 'reading'
        ? 'type the reading'
        : q.exercise === 'ja-en-type'
          ? 'type the meaning'
          : 'type the Japanese'}{' '}
      of <strong lang="ja">{word.japanese}</strong>. It is never shown as a question or a choice.
    </>
  );
}

/**
 * The two corrections of a rejected typed answer (v0.17.0, issue #22 28A). Accept once changes
 * only this attempt; Always accept also stores the answer for the word or the blank named here.
 */
export function AcceptAnswer({
  question: q,
  answer,
  word = q.targets[0],
  disabled = false,
  onOnce,
  onAlways,
}: {
  question: Question;
  answer: string;
  word?: Word;
  disabled?: boolean;
  /** Absent in an editor preview, which has no attempt to correct. */
  onOnce?: () => void;
  onAlways: () => void;
}) {
  return (
    <div className="accept-answer">
      <div className="inline">
        {onOnce && (
          <Button type="button" variant="ghost" disabled={disabled} onClick={onOnce}>
            Accept once
          </Button>
        )}
        <Button type="button" variant="ghost" disabled={disabled} onClick={onAlways}>
          Always accept “{answer.trim()}”
        </Button>
      </div>
      <p className="muted accept-scope">
        {onBlank(q) ? (
          <>
            Always accept applies to this blank: <BlankInSentence question={q} />
          </>
        ) : q.exercise === 'context-meaning' ? (
          'Always accept applies to this sentence.'
        ) : (
          <>
            Always accept applies to <span lang="ja">{word.japanese}</span>
            {q.exercise === 'word-building' || q.exercise === 'en-ja-type'
              ? ' for “' + q.prompt + '”'
              : ''}
            .
          </>
        )}
      </p>
    </div>
  );
}
