import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { scoredTargets, type Question, type Session } from '../domain/models';
import { sessionHistory } from '../practice/sessionHistory';

/** Beyond this many questions only the latest answers are read, whatever a session's length. */
const LATEST = 60;
function useLatestAttempts({ id, index }: Session) {
  const long = index > LATEST;
  return useLiveQuery(
    async () =>
      long
        ? (await db.attempts.orderBy('timestamp').reverse().limit(LATEST).toArray()).filter(
            (attempt) => attempt.sessionId === id,
          )
        : db.attempts.where('sessionId').equals(id).toArray(),
    [id, long],
  );
}

/** Entries kept in the log beside an exercise; the complete list is Session history. */
const SHOWN = 12;

/**
 * Playback's session log (v0.18.0): the last answers with their sentences, beside the exercise on
 * wide screens. It reads saved answers only, never upcoming questions, and leaves out every entry
 * about a word the unanswered question asks for or offers.
 */
export function SessionLog({ session, answered }: { session: Session; answered: boolean }) {
  const question = session.questions[session.index] as Question | undefined;
  const attempts = useLatestAttempts(session);
  const hidden = new Set(
    answered || !question
      ? []
      : [
          ...question.targets.map(({ id }) => id),
          ...question.choices.map(({ id }) => id.replace(/^word:/, '')),
          ...(question.example?.vocabularyIds ?? []),
        ],
  );
  const texts = new Set(answered || !question ? [] : question.choices.map(({ label }) => label));
  const all = sessionHistory(session, attempts ?? []);
  const entries = all
    .filter(({ words }) => !words.some((word) => hidden.has(word.id) || texts.has(word.japanese)))
    .slice(-SHOWN)
    .reverse();
  return (
    <aside className="session-log" aria-label="Session log">
      <h2>Session log</h2>
      {entries.length ? (
        <ol>
          {entries.map((entry) => {
            const example = entry.question.example;
            return (
              <li key={entry.key}>
                <div>
                  <span lang="ja">{entry.words.map((word) => word.japanese).join('・')}</span>
                  <span className={`session-history-outcome tone-${entry.outcome.tone}`}>
                    {entry.outcome.label}
                  </span>
                </div>
                {example && entry.words.length === 1 ? (
                  <p lang="ja">{example.japanese}</p>
                ) : (
                  <p>{entry.words.map((word) => word.meanings[0]).join(' · ')}</p>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="muted">
          {all.length
            ? 'Earlier answers with these words appear again after you answer.'
            : 'Your answers appear here.'}
        </p>
      )}
    </aside>
  );
}

/** More questions than this are one bar: segments would be too thin to read. */
const SEGMENTS = 40;
/** Playback's timeline: one segment per question with its result. The progress bar stays for
 *  assistive technology and for long or unlimited sessions. */
export function SessionTape({ session }: { session: Session }) {
  const attempts = useLatestAttempts(session);
  const { questions, index, config } = session;
  if (config.unlimited || questions.length > SEGMENTS) return null;
  const missed = new Set(
    (attempts ?? []).flatMap((a) =>
      a.result === 'incorrect' || a.result === 'revealed' || a.assessment === 'did-not-know'
        ? [a.questionId]
        : [],
    ),
  );
  return (
    <div className="session-tape" aria-hidden="true">
      {questions.map((question, i) => (
        <i
          key={question.id}
          style={{ flexGrow: scoredTargets(question).length || 1 }}
          data-state={
            i === index
              ? 'current'
              : i > index
                ? undefined
                : missed.has(question.id)
                  ? 'missed'
                  : 'done'
          }
        />
      ))}
    </div>
  );
}
