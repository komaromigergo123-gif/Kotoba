import { useState } from 'react';
import { outcomeLabel } from '../analytics/metrics';
import { Button } from '../components/ui';
import type { Attempt, Question, Session } from '../domain/models';
import { PronunciationButton } from '../pronunciation/Pronunciation';
import {
  examResult,
  examSectionNames,
  formatScore,
  OFFICIAL_EXAM_MIX,
} from '../progression/policy';
import { examMistake } from './examMistakes';
import { registry } from './exercises';
import { SentenceText } from '../furigana/SentenceText';

/**
 * Exam answers as recorded: each planned target with the question snapshot and its saved attempt.
 * Results and history read only these snapshots, never current vocabulary, so a later edit
 * cannot change what an earlier exam asked or accepted.
 */
export type AnswerRow = {
  question: Question;
  word: Question['targets'][number];
  attempt?: Attempt;
};
const pageSize = 8;

export function answerRows(session: Session, attempts: Attempt[]): AnswerRow[] {
  const byTarget = new Map(
    attempts.map((attempt) => [
      JSON.stringify([attempt.questionId, attempt.vocabularyId]),
      attempt,
    ]),
  );
  return session.questions.flatMap((question) =>
    question.targets.map((word) => ({
      question,
      word,
      attempt: byTarget.get(JSON.stringify([question.id, word.id])),
    })),
  );
}

export const mistakeRows = (rows: AnswerRow[]) =>
  rows.filter(({ attempt }) => attempt && examMistake(attempt));

/**
 * Results by section for a sectioned exam (D14), or by exercise for an earlier exam, each scored
 * with the official rules over its own questions.
 */
export function examBreakdown(session: Session, attempts: Attempt[]) {
  const groups: { key: string; name: string; questions: Question[] }[] = [];
  if (session.exam) {
    let start = 0;
    for (const section of session.exam.sections) {
      groups.push({
        key: section.exercise,
        name: examSectionNames[section.exercise] ?? registry[section.exercise].name,
        questions: session.questions.slice(start, start + section.count),
      });
      start += section.count;
    }
  } else {
    const order = OFFICIAL_EXAM_MIX.map(([exercise]) => exercise as string);
    const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
    for (const id of [...new Set(session.questions.map((q) => q.exercise))]
      .filter((id) => id !== 'mental' && id !== 'introduction')
      .sort((a, b) => rank(a) - rank(b)))
      groups.push({
        key: id,
        name: registry[id].name,
        questions: session.questions.filter((q) => q.exercise === id),
      });
  }
  return groups.map(({ key, name, questions }) => {
    const result = examResult({ ...session, questions }, attempts);
    const total = result.correct + result.incorrect + result.skipped + result.unanswered;
    return { key, name, total, ...result };
  });
}

export function AnswerCards({ rows }: { rows: AnswerRow[] }) {
  const [page, setPage] = useState(0);
  const pages = Math.ceil(rows.length / pageSize);
  const current = Math.min(page, Math.max(0, pages - 1));
  if (!rows.length) return <p>No answers recorded.</p>;
  return (
    <div className="stack exam-answers">
      {rows
        .slice(current * pageSize, (current + 1) * pageSize)
        .map(({ question, word, attempt }) => {
          const type = question.exercise;
          const contextual = ['context-meaning', 'sentence-completion', 'sentence-choice'].includes(
            type,
          );
          const example = question.example;
          const outcome = attempt ? outcomeLabel(attempt) : 'Unanswered';
          // The reading recorded with the answer, else the question's snapshot of the word.
          const reading = attempt?.targetReading || word.reading;
          // The heading shows the word's reading, so its sentences do not repeat it (v0.14.11).
          const readWord =
            reading && reading !== word.japanese ? [{ ...word, reading, readings: [] }] : undefined;
          const expected =
            attempt?.expected ?? (type === 'matching' ? word.meanings : question.expected);
          return (
            <article className="panel exam-answer" key={JSON.stringify([question.id, word.id])}>
              <div className="exam-answer-heading">
                <div className="inline">
                  <strong lang="ja">{word.japanese}</strong>
                  {reading && reading !== word.japanese && (
                    <span className="exam-answer-reading" lang="ja">
                      {reading}
                    </span>
                  )}
                  <PronunciationButton
                    text={reading || word.japanese}
                    source={{ text: word.japanese, reading }}
                  />
                </div>
                <div className="exam-answer-type">
                  <span>{registry[type].name}</span>
                  <span className={attempt ? `result-${attempt.result}` : 'muted'}>
                    {outcome.charAt(0).toUpperCase() + outcome.slice(1)}
                  </span>
                </div>
              </div>
              <p>{word.meanings.join(' / ')}</p>
              {contextual && (
                <div className="exam-answer-context">
                  {(!example || question.prompt !== example.japanese) && (
                    <p lang="ja">
                      <SentenceText
                        text={question.prompt}
                        referenced={example?.vocabularyIds}
                        readingShown={readWord}
                      />
                    </p>
                  )}
                  {example && (
                    <>
                      <div className="inline">
                        <span lang="ja">
                          <SentenceText
                            text={example.japanese}
                            referenced={example.vocabularyIds}
                            readingShown={readWord}
                          />
                        </span>
                        <PronunciationButton text={example.japanese} label="Pronounce sentence" />
                      </div>
                      <p>{example.translation}</p>
                    </>
                  )}
                </div>
              )}
              {type !== 'mental' && type !== 'introduction' && (
                <dl className="exam-answer-details">
                  <div>
                    <dt>Your answer</dt>
                    <dd>{attempt?.answer || (attempt?.result === 'skipped' ? 'Skipped' : '—')}</dd>
                  </div>
                  <div>
                    <dt>Correct answer</dt>
                    <dd>{expected.join(' / ')}</dd>
                  </div>
                </dl>
              )}
            </article>
          );
        })}
      {pages > 1 && (
        <nav className="pagination" aria-label="Answer pages">
          <Button variant="secondary" disabled={!current} onClick={() => setPage(current - 1)}>
            Previous
          </Button>
          <span>
            {current + 1} / {pages}
          </span>
          <Button
            variant="secondary"
            disabled={current + 1 >= pages}
            onClick={() => setPage(current + 1)}
          >
            Next
          </Button>
        </nav>
      )}
    </div>
  );
}

/** One bar per section (or exercise, for earlier exams): correct of total with its percentage. */
export function ExamBreakdown({
  rows,
  title,
  official,
  compact,
}: {
  rows: ReturnType<typeof examBreakdown>;
  title: string;
  /** Custom exams leave a group with no checked answer unassessed, as their score does. */
  official: boolean;
  /** Inside a dialog (exam history): a subsection heading. */
  compact?: boolean;
}) {
  const Heading = compact ? 'h3' : 'h2';
  return (
    <section className="panel exam-performance stack" data-compact={compact || undefined}>
      <Heading>{title}</Heading>
      {rows.map((row) => {
        const assessed = official || row.correct + row.incorrect > 0;
        return (
          <div className="exam-performance-row" key={row.key}>
            <div className="exam-performance-label">
              <strong>{row.name}</strong>
              <span className="exam-performance-metric">
                {assessed && (
                  <small>
                    {row.correct}/{row.total} correct
                  </small>
                )}{' '}
                <b>{assessed ? `${formatScore(row.score)}%` : 'Not assessed'}</b>
              </span>
            </div>
            {assessed && <progress aria-label={row.name} value={row.correct} max={row.total} />}
            {(row.skipped > 0 || row.unanswered > 0) && (
              <small className="muted">
                {[
                  row.skipped > 0 && `${row.skipped} skipped`,
                  row.unanswered > 0 && `${row.unanswered} unanswered`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            )}
          </div>
        );
      })}
    </section>
  );
}
