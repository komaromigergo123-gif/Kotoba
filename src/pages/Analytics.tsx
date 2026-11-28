import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  LineChart,
  Line,
} from 'recharts';
import { useApp } from '../app/context';
import { Button, Empty, Dialog } from '../components/ui';
import {
  percent,
  rate,
  wordMetrics,
  summarize,
  dimension,
  confusions,
  objectiveEvidence,
  difficulty,
} from '../analytics/metrics';
import { SelfAssessmentSummary, ObjectiveBreakdown } from '../components/PracticeMetrics';
import { exercises } from '../practice/exercises';
import { AttemptReview } from './Practice';
import {
  defaultConfig,
  dimensions,
  independent,
  skillLabels,
  type Session,
} from '../domain/models';
import { startSession, missedPractice } from '../practice/engine';
import { KnowledgeOverview } from '../components/KnowledgeOverview';
export function StatisticsPage() {
  const { words, attempts, sessions, metrics, attemptsBySession, run } = useApp();
  const navigate = useNavigate();
  const active = words.filter((w) => !w.archived);
  const practiced = active.filter((w) => metrics.has(w.id)).length;
  const summary = summarize(attempts);
  const ranking = active
    .map((w) => ({ w, m: metrics.get(w.id) ?? wordMetrics([]) }))
    .filter((v) => v.m.count > 0)
    .sort((a, b) => (a.m.accuracy ?? 0) - (b.m.accuracy ?? 0));
  const history = [...sessions]
    .filter((s) => s.status === 'completed')
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .slice(-30)
    .map((s, i) => {
      const m = summarize(attemptsBySession.get(s.id) ?? []);
      return {
        name: String(i + 1),
        accuracy: m.accuracy === null ? null : Math.round(m.accuracy * 100),
        selfAssessed: m.self.fullRate === null ? null : Math.round(m.self.fullRate * 100),
        date: new Date(s.startedAt).toLocaleString(),
      };
    });
  const chart = exercises
    .map((e) => {
      const m = summarize(attempts.filter((a) => a.exercise === e.id));
      return {
        name: e.name,
        accuracy: m.accuracy === null ? null : Math.round(m.accuracy * 100),
        selfAssessed: m.self.fullRate === null ? null : Math.round(m.self.fullRate * 100),
        attempts: m.total,
      };
    })
    .filter((e) => e.attempts);
  return (
    <>
      <div className="page-heading">
        <h1>Statistics</h1>
      </div>
      <div className="metrics-grid">
        <div>
          <span>Vocabulary</span>
          <strong>{active.length}</strong>
          <small>
            {practiced} practiced · {active.length - practiced} unpracticed
          </small>
        </div>
        <div>
          <span>Correct answers</span>
          <strong>{attempts.filter((attempt) => attempt.result === 'correct').length}</strong>
          <small>
            {summary.incorrect} incorrect · {summary.total} total attempts
          </small>
        </div>
        <div>
          <span>Independent accuracy</span>
          <strong>{percent(summary.accuracy)}</strong>
          <small>
            {summary.correct} correct / {summary.objectiveTotal} independent checks
          </small>
        </div>
      </div>
      <SelfAssessmentSummary attempts={attempts} />
      <details>
        <summary>Vocabulary knowledge</summary>
        <KnowledgeOverview />
      </details>
      <details>
        <summary>Historical vocabulary</summary>
        <p>
          Attempt statistics include retained history for archived and permanently deleted
          vocabulary. Vocabulary counts and practice use the current active library.
        </p>
      </details>
      <ObjectiveBreakdown attempts={attempts} />
      <div className="skill-grid">
        {dimensions
          .filter((skill) => attempts.some((a) => dimension(a) === skill))
          .map((skill) => {
            const a = attempts.filter((a) => dimension(a) === skill && a.phase !== 'introduction');
            return (
              <div className="panel" key={skill}>
                <span className="eyebrow">{skillLabels[skill].toUpperCase()}</span>
                <h2 className="skill-score">{percent(rate(objectiveEvidence(a)))}</h2>
                <p>
                  {objectiveEvidence(a).length} checked attempts ·{' '}
                  {a.filter((x) => x.assessment).length} self-assessed ·{' '}
                  {new Set(a.filter(independent).map((x) => x.sessionId)).size} successful sessions
                </p>
                <Button
                  variant="ghost"
                  onClick={() =>
                    run(async () => {
                      await startSession({
                        ...defaultConfig,
                        weakSkill: skill,
                        selection: 'mixed',
                        adaptive: false,
                        exercises:
                          skill === 'recognition'
                            ? ['ja-en-choice']
                            : skill === 'meaning'
                              ? ['ja-en-type']
                              : skill === 'production'
                                ? ['en-ja-type']
                                : skill === 'reading'
                                  ? ['reading']
                                  : skill === 'understanding'
                                    ? ['context-meaning']
                                    : ['sentence-completion'],
                      });
                      navigate('/practice');
                    })
                  }
                >
                  Practice this skill
                </Button>
              </div>
            );
          })}
      </div>
      <details>
        <summary>Attempt details</summary>
        <p>
          {summary.initial} initial attempts · {summary.corrective} corrective retries ·{' '}
          {summary.selfAssessed} self-assessments · {summary.overrides} manual overrides. Untested
          dimensions are unknown.
        </p>
      </details>
      {!!confusions(attempts).length && (
        <section className="panel">
          <h2>Repeated confusions</h2>
          {confusions(attempts)
            .slice(0, 10)
            .map((p) => (
              <p key={`${p.vocabularyId}:${p.distractorId}`}>
                {words.find((w) => w.id === p.vocabularyId)?.japanese ?? p.vocabularyId} →{' '}
                {words.find((w) => w.id === p.distractorId)?.japanese ?? p.distractorId} · {p.count}{' '}
                incorrect selections
              </p>
            ))}
        </section>
      )}
      {attempts.length ? (
        <>
          <div className="chart-grid">
            <section className="panel">
              <h2>Accuracy by exercise</h2>
              <p className="muted">
                Independent successes / eligible initial answers. Self-assessment shown separately;
                missing bars mean Not assessed.
              </p>
              <div className="chart">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chart} layout="vertical" margin={{ left: 10, right: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                    <XAxis type="number" domain={[0, 100]} tickFormatter={(v) => `${v}%`} />
                    <YAxis type="category" dataKey="name" width={140} tick={{ fontSize: 12 }} />
                    <Tooltip
                      contentStyle={{
                        background: 'var(--panel)',
                        border: '1px solid var(--border)',
                        color: 'var(--text)',
                      }}
                    />
                    <Bar
                      isAnimationActive={false}
                      dataKey="accuracy"
                      name="Independent accuracy"
                      fill="#9480ee"
                      radius={[0, 5, 5, 0]}
                    />
                    <Bar
                      isAnimationActive={false}
                      dataKey="selfAssessed"
                      name="Self-assessed full recall"
                      fill="#6fae9b"
                      radius={[0, 5, 5, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
            <section className="panel">
              <h2>Practice over time</h2>
              <p className="muted">Your last 30 completed sessions, in order</p>
              {history.length ? (
                <div className="chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={history} margin={{ left: -20, right: 12, top: 10 }}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="name" />
                      <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} />
                      <Tooltip
                        labelFormatter={(_, payload) => payload[0]?.payload.date ?? ''}
                        contentStyle={{
                          background: 'var(--panel)',
                          border: '1px solid var(--border)',
                          color: 'var(--text)',
                        }}
                      />
                      <Line
                        isAnimationActive={false}
                        dataKey="accuracy"
                        name="Independent accuracy"
                        stroke="#a28df5"
                        strokeWidth={2}
                        dot={{ r: 4 }}
                      />
                      <Line
                        isAnimationActive={false}
                        dataKey="selfAssessed"
                        name="Self-assessed full recall"
                        stroke="#6fae9b"
                        strokeWidth={2}
                        dot={{ r: 4 }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <Empty title="No completed sessions" />
              )}
            </section>
          </div>
          <div className="bottom-grid">
            {[
              ['Difficult words', ranking.slice(0, 8)],
              [
                'Familiar words',
                [...ranking]
                  .reverse()
                  .filter(({ m }) => m.status === 'Familiar' || m.status === 'Strong')
                  .slice(0, 8),
              ],
            ].map(([title, rows]) => (
              <section className="panel" key={String(title)}>
                <h2>{String(title)}</h2>
                {!(rows as typeof ranking).length && (
                  <p className="muted">No words have enough supporting evidence yet.</p>
                )}
                {(rows as typeof ranking).map(({ w, m }) => (
                  <div className="review-row" key={w.id}>
                    <span lang="ja">
                      {w.japanese}
                      <small>{w.meanings[0]}</small>
                    </span>
                    <span>
                      {m.status}
                      <small>{m.count} attempts</small>
                    </span>
                    <strong>{percent(m.accuracy)}</strong>
                  </div>
                ))}
              </section>
            ))}
          </div>
        </>
      ) : (
        <Empty title="No practice history">
          <p>Try a practice session. Your real answers will appear here.</p>
          <Link to="/practice">Start practice</Link>
        </Empty>
      )}
      <details className="panel methodology">
        <summary>How learning statuses work</summary>
        <p>
          Each skill uses its most recent 20 attempts per word, regardless of age. Untested skills
          are unknown. Only unassisted initial checked answers enter independent accuracy, including
          incorrect answers. Skips, reveals and assistance remain difficulty evidence for status and
          weak-word selection.
        </p>
        <p>
          Unpracticed: no attempts. Struggling: at least two difficulties and over 50% difficulty
          evidence. Familiar: at least 5 eligible initial checked answers and 75% accuracy, with at
          most 25% difficulty evidence. Strong: at least 6 independent word/skill/session
          observations, 85% accuracy, evidence from at least two skills, and at least 4
          independently correct recall answers with 85% recall accuracy across at least three
          sessions. Corrective retries, equivalents and self-assessments never qualify. All other
          practiced words are Learning.
        </p>
        <p>
          Weak Words selects words with at least two difficulties and over 25% difficulty evidence,
          including unknown/partial self-assessments. Strong additionally requires at most 15%
          difficulty evidence. These are descriptive performance categories, not probabilities of
          remembering a word.
        </p>
      </details>
    </>
  );
}
export function HistoryPage() {
  const { sessions, attempts, attemptsBySession, settings, run } = useApp();
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Session | null>(null);
  const navigate = useNavigate();
  const finished = sessions
    .filter((s) => s.status !== 'active')
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return (
    <>
      <div className="page-heading">
        <h1>Practice history</h1>
      </div>
      {finished.length ? (
        <div className="panel table-scroll">
          <table>
            <thead>
              <tr>
                <th>Session</th>
                <th>Configuration</th>
                <th>Duration</th>
                <th>Performance</th>
                <th>Review</th>
              </tr>
            </thead>
            <tbody>
              {finished.slice(page * 50, (page + 1) * 50).map((s) => {
                const a = attemptsBySession.get(s.id) ?? [];
                const m = summarize(a);
                const duration = Math.round(
                  (Date.parse(s.endedAt ?? s.startedAt) - Date.parse(s.startedAt)) / 1000,
                );
                return (
                  <tr key={s.id}>
                    <td>
                      {new Date(s.startedAt).toLocaleString()}
                      <small>{s.status}</small>
                    </td>
                    <td>
                      {s.config.exercises
                        .map((id) => exercises.find((e) => e.id === id)?.name)
                        .join(', ')}
                      <small>
                        {s.config.selection} ·{' '}
                        {s.config.unlimited ? 'unlimited' : `${s.config.count} questions`} ·{' '}
                        {s.config.packIds.length
                          ? `${s.config.packIds.length} selected packs`
                          : 'all packs'}
                      </small>
                    </td>
                    <td>
                      {Math.floor(duration / 60)}m {duration % 60}s
                    </td>
                    <td>
                      {percent(m.accuracy)} independent
                      {!!m.self.total && (
                        <small>
                          {percent(m.self.fullRate)} self-assessed · {m.self.known} known /{' '}
                          {m.self.total} assessed
                        </small>
                      )}
                      <small>
                        {m.correct} correct · {m.incorrect} incorrect · {a.length} attempts
                      </small>
                    </td>
                    <td>
                      <Button variant="secondary" onClick={() => setSelected(s)}>
                        Review
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title="No practice history">
          <p>Completed and abandoned sessions will appear here.</p>
          <Link to="/practice">Start practice</Link>
        </Empty>
      )}
      {finished.length > 50 && (
        <div className="pagination">
          <Button disabled={!page} onClick={() => setPage(page - 1)}>
            Previous sessions
          </Button>
          <span>
            {page + 1} / {Math.ceil(finished.length / 50)}
          </span>
          <Button disabled={(page + 1) * 50 >= finished.length} onClick={() => setPage(page + 1)}>
            Next sessions
          </Button>
        </div>
      )}
      <Dialog open={!!selected} onOpenChange={() => setSelected(null)} title="Session review">
        {selected && (
          <>
            <p>
              {new Date(selected.startedAt).toLocaleString()} · {selected.status}
            </p>
            <AttemptReview attempts={attempts.filter((a) => a.sessionId === selected.id)} />
            <SelfAssessmentSummary attempts={attemptsBySession.get(selected.id) ?? []} />
            <div className="dialog-actions">
              <Button
                variant="secondary"
                onClick={() => {
                  setSelected(null);
                  navigate(`/practice?session=${selected.id}`);
                }}
              >
                Full results
              </Button>
              <Button
                disabled={!attempts.some((a) => a.sessionId === selected.id && difficulty(a))}
                onClick={() =>
                  run(async () => {
                    await startSession(
                      missedPractice(attemptsBySession.get(selected.id) ?? [], settings.config),
                    );
                    navigate('/practice');
                  })
                }
              >
                Practice missed words
              </Button>
            </div>
          </>
        )}
      </Dialog>
    </>
  );
}
