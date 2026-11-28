import { useState } from 'react';
import { useApp } from '../app/context';
import type { Attempt, Session } from '../domain/models';
import { compareAssessments } from '../analytics/assessments';
import { percent, rate } from '../analytics/metrics';

export function AssessmentComparison({
  session,
  attempts,
}: {
  session: Session;
  attempts: Attempt[];
}) {
  const { sessions, attemptsBySession, packs } = useApp();
  const candidates = sessions
    .filter(
      (s) =>
        s.id !== session.id &&
        s.status === 'completed' &&
        s.config.mode === 'assessment' &&
        s.startedAt < session.startedAt,
    )
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const [id, setId] = useState('');
  const previous = candidates.find((s) => s.id === id);
  const comparison = previous
    ? compareAssessments(previous, session, attemptsBySession.get(previous.id) ?? [], attempts)
    : undefined;
  const wordPacks = new Map(
    session.questions.flatMap((q) => q.targets.map((w) => [w.id, w.packIds] as const)),
  );
  return (
    <section className="panel stack">
      <h2>Assessment evidence</h2>
      <p>
        {session.config.assessmentKind === 'self-assessed'
          ? 'Self-assessed recall; no objectively checked score.'
          : 'Objectively checked answers; recognition and retrieval remain separate.'}
      </p>
      <p>
        Pool:{' '}
        {session.config.wordIds
          ? `${session.config.wordIds.length} explicitly selected words`
          : session.config.packIds.length
            ? session.config.packIds
                .map((id) => packs.find((p) => p.id === id)?.name ?? 'Removed pack')
                .join(', ')
            : 'All active vocabulary'}{' '}
        · {new Set(session.questions.flatMap((q) => q.targets.map((w) => w.id))).size} distinct
        sampled words.
      </p>
      {packs
        .filter((p) => [...wordPacks.values()].some((ids) => ids.includes(p.id)))
        .map((p) => {
          const sample = attempts.filter((a) => wordPacks.get(a.vocabularyId)?.includes(p.id));
          return (
            <p key={p.id}>
              {p.name}: {percent(rate(sample))} · {sample.length} observations (shared words may
              belong to several packs)
            </p>
          );
        })}
      {candidates.length > 0 && (
        <label>
          Compare with a completed assessment
          <select
            aria-label="Compare assessment"
            value={id}
            onChange={(e) => setId(e.target.value)}
          >
            <option value="">Choose an earlier assessment</option>
            {candidates.map((s) => (
              <option key={s.id} value={s.id}>
                {new Date(s.startedAt).toLocaleString()} · {s.planned} questions
              </option>
            ))}
          </select>
        </label>
      )}
      {comparison && (
        <p role="status">
          {comparison.matched
            ? `${comparison.matched} matched word/skill prompts: ${comparison.previousCorrect} previously correct → ${comparison.currentCorrect} now correct; ${comparison.improved} newly correct, ${comparison.regressed} now incorrect.`
            : 'No comparable independently checked word/skill prompts. Different interactions, answer policies and edited context are excluded.'}
        </p>
      )}
      <small>
        Matched samples describe recorded performance, not a controlled retention experiment.
        Overall scores with different exercise distributions are not compared.
      </small>
    </section>
  );
}
