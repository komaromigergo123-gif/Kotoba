import { useNavigate, Link } from 'react-router-dom';
import { Play, Shuffle, BookOpen, Target, Sparkles } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Empty } from '../components/ui';
import { type Config } from '../domain/models';
import { installStarter } from '../domain/starter';
import { startSession } from '../practice/engine';
import { exercises } from '../practice/exercises';
import { percent, rate, summarize } from '../analytics/metrics';
import { SelfAssessmentSummary } from '../components/PracticeMetrics';
export function HomePage() {
  const { words, attempts, sessions, settings, run } = useApp();
  const navigate = useNavigate();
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
        <div className="eyebrow">ようこそ · FOCUSED VOCABULARY PRACTICE</div>
        <h1>A few words. A little wonder.</h1>
        <p>Build durable Japanese vocabulary through retrieval and useful feedback.</p>
      </div>
      {!active.length && (
        <div className="starter-banner">
          <Sparkles />
          <div>
            <h3>Your next favorite words are waiting.</h3>
            <p>Start with 60 curated everyday, gaming, and software words, or bring your own.</p>
          </div>
          <Button onClick={() => run(installStarter)}>Add starter collection</Button>
          <Link to="/vocabulary">Bring my own</Link>
        </div>
      )}
      {!!active.length && (
        <div className="notice">
          Learning a new collection? <Link to="/packs">Start or resume guided pack learning</Link>{' '}
          to discover and practice a few words at a time.
        </div>
      )}
      {interrupted && (
        <div className="notice">
          You have an unfinished practice session.{' '}
          <Link to="/practice">Pick up where you left off</Link>
        </div>
      )}
      <div className="home-feature">
        <div className="feature-copy">
          <div className="eyebrow">
            <span className="tiny-square" /> A MOMENT FOR JAPANESE
          </div>
          <h2>Find your flow.</h2>
          <p>
            Practice tailored to your learning objective.
            <br />
            Your preferences are remembered. Finish whenever you like.
          </p>
          <Button onClick={() => quick()} disabled={!active.length}>
            <Play size={17} fill="currentColor" />
            {interrupted ? 'Resume practice' : 'Quick practice'}
          </Button>
          <span className="feature-note">No timer. No pressure. Just practice.</span>
        </div>
        <div className="word-art" aria-hidden="true">
          <span className="art-small">ことばを、楽しもう。</span>
          <div className="art-cards">
            <div>
              遊<span>あそぶ</span>
            </div>
            <div>
              学<span>まなぶ</span>
            </div>
          </div>
          <span className="art-caption">Make the words your own.</span>
        </div>
      </div>
      <div className="metrics-grid">
        <div>
          <span>Your vocabulary</span>
          <strong>
            {active.length}
            <BookOpen />
          </strong>
          <small>words to explore</small>
        </div>
        <div>
          <span>Words practiced</span>
          <strong>
            {active.filter((w) => practiced.has(w.id)).length}
            <Target />
          </strong>
          <small>{active.filter((w) => !practiced.has(w.id)).length} still to discover</small>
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
      <SelfAssessmentSummary
        attempts={[...attempts]
          .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
          .slice(0, 100)}
      />
      <div className="section-heading">
        <div>
          <h2>Exercise library</h2>
          <p>A different angle on the words you’re learning.</p>
        </div>
        <Link to="/practice">Customize practice</Link>
      </div>
      <div className="exercise-grid">
        {exercises
          .filter((e) => e.id !== 'introduction')
          .map((e, i) => (
            <button
              className="exercise-card"
              key={e.id}
              disabled={!active.length}
              onClick={() => quick({ exercises: [e.id], adaptive: false })}
            >
              <div className={`exercise-symbol tone-${i % 3}`}>{e.symbol}</div>
              <span className="exercise-skill">{e.skill}</span>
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
            <Empty title="Your first session starts here">
              <p>Every answer you give becomes part of your story.</p>
            </Empty>
          )}
        </div>
        <div className="panel explore-panel">
          <Target size={24} />
          <h2>A little extra attention</h2>
          <p>Revisit words you’ve found tricky. Your mistakes are a place to start.</p>
          <Button variant="secondary" onClick={() => quick({ selection: 'weak' })}>
            Practice weak words
          </Button>
          <Link to="/vocabulary">Explore your vocabulary</Link>
        </div>
      </div>
    </>
  );
}
