import { useNavigate, Link } from 'react-router-dom';
import { Play, Shuffle, BookOpen, Target, Sparkles } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Empty } from '../components/ui';
import { skillLabels, type Config } from '../domain/models';
import { installStarter } from '../domain/starter';
import { startSession } from '../practice/engine';
import { exercises } from '../practice/exercises';
import { percent, rate, summarize } from '../analytics/metrics';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
export function HomePage() {
  const { words, packs, attempts, sessions, settings, run } = useApp();
  const navigate = useNavigate();
  const journeys = useLiveQuery(() => db.packLearning.toArray(), []) ?? [];
  const continuing = journeys.find(
    (journey) =>
      !journey.packDeleted && journey.groups.at(-1)?.phase !== 'complete' && journey.groups.length,
  );
  const pack = packs.find((pack) => pack.id === continuing?.packId);
  const active = words.filter((w) => !w.archived);
  const practiced = new Set(attempts.map((a) => a.vocabularyId));
  const recent = [...sessions]
    .filter((s) => s.status === 'completed')
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, 3);
  const interrupted = sessions.find((s) => s.status === 'active' && !s.guided);
  async function quick(config: Partial<Config> = {}) {
    await run(async () => {
      if (!interrupted)
        await startSession({
          ...settings.config,
          wordIds: undefined,
          weakSkill: undefined,
          mode: 'practice',
          ...config,
        });
      navigate('/practice');
    });
  }
  return (
    <>
      <div className="page-heading">
        <h1>Home</h1>
      </div>
      {!active.length && (
        <div className="starter-banner">
          <Sparkles />
          <div>
            <h3>Add vocabulary</h3>
            <p>Optional starter collection - 60 words, or import your own.</p>
          </div>
          <Button onClick={() => run(installStarter)}>Add starter collection</Button>
          <Link to="/vocabulary">Bring my own</Link>
        </div>
      )}
      <section className="panel home-actions stack">
        <h2>{pack ? 'Continue learning' : 'Learn a vocabulary pack'}</h2>
        {pack && (
          <p>
            {pack.name} / Group {continuing!.groups.length}
          </p>
        )}
        <div className="inline">
          <Link className="btn btn-primary" to={pack ? `/packs/${pack.id}/learn` : '/packs'}>
            {pack ? 'Continue learning' : 'Start learning'}
          </Link>
          <Button variant="secondary" onClick={() => quick()} disabled={!active.length}>
            <Play size={17} />
            {interrupted ? 'Resume practice' : 'Quick practice'}
          </Button>
          <Link className="btn btn-secondary" to="/packs">
            Vocabulary packs
          </Link>
          <Button
            variant="ghost"
            disabled={!active.length}
            onClick={() => quick({ selection: 'weak' })}
          >
            Practice weak words
          </Button>
        </div>
      </section>
      <div className="metrics-grid">
        <div>
          <span>Your vocabulary</span>
          <strong>
            {active.length}
            <BookOpen />
          </strong>
          <small>active words</small>
        </div>
        <div>
          <span>Words practiced</span>
          <strong>
            {active.filter((w) => practiced.has(w.id)).length}
            <Target />
          </strong>
          <small>{active.filter((w) => !practiced.has(w.id)).length} unpracticed</small>
        </div>
        <div>
          <span>Recent independent accuracy</span>
          <strong>
            {percent(
              rate(
                [...attempts].sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 100),
              ),
            )}
            <Sparkles />
          </strong>
          <small>independent answers · last 100 attempts</small>
        </div>
      </div>

      <div className="section-heading">
        <div>
          <h2>Exercise library</h2>
        </div>
        <Link to="/practice">Customize practice</Link>
      </div>
      <div className="exercise-grid">
        {exercises
          .filter((e) => e.id !== 'introduction')
          .map((e) => (
            <button
              className="exercise-card"
              key={e.id}
              disabled={!active.length}
              onClick={() => quick({ exercises: [e.id], adaptive: false })}
            >
              <span className="exercise-skill">{skillLabels[e.skill]}</span>
              <h3>{e.name}</h3>
              <p>{e.description}</p>
              <span className="card-action">
                Practice exercise <Play size={13} />
              </span>
            </button>
          ))}
      </div>
      <div className="bottom-grid">
        <div className="panel">
          <div className="section-heading">
            <h2>Recent sessions</h2>
            <Link to="/history">View history</Link>
          </div>
          {recent.length ? (
            recent.map((s) => {
              const a = attempts.filter((a) => a.sessionId === s.id);
              return (
                <Link className="session-row" to={`/practice?session=${s.id}`} key={s.id}>
                  <div className="session-icon">
                    <Shuffle size={19} />
                  </div>
                  <div>
                    <strong>
                      {s.config.exercises.length > 1
                        ? 'Mixed practice'
                        : exercises.find((e) => e.id === s.config.exercises[0])?.name}
                    </strong>
                    <small>
                      {new Date(s.startedAt).toLocaleString()} · {a.length} attempts
                    </small>
                  </div>
                  <strong>
                    {percent(rate(a))}
                    <small>
                      {summarize(a).self.total
                        ? `${percent(summarize(a).self.fullRate)} self-assessed`
                        : `${summarize(a).objectiveTotal} eligible answers`}
                    </small>
                  </strong>
                </Link>
              );
            })
          ) : (
            <Empty title="No completed sessions" />
          )}
        </div>
      </div>
    </>
  );
}
