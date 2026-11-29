import { currentGroup, recoverLearning } from '../guided/lifecycle';
import { Link, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../app/context';
import { Button } from '../components/ui';
import { db } from '../db/database';
import { startSession } from '../practice/engine';
import { openQuickCapture } from '../capture/QuickCapture';
import { GeneratePack } from '../generation/GeneratePack';
import { installStarter } from '../domain/starter';

export function HomePage() {
  const { words, packs, sessions, settings, run } = useApp();
  const navigate = useNavigate();
  const journeys = useLiveQuery(() => db.packLearning.toArray(), []) ?? [];
  const continuing = journeys
    .map((j) =>
      recoverLearning(
        j,
        words.filter((w) => !w.archived && w.packIds.includes(j.packId)),
        sessions,
      )!,
    )
    .filter((j) => !j.packDeleted && j.groups.length && currentGroup(j)?.phase !== 'complete');
  const interrupted = sessions.find((s) => s.status === 'active' && !s.guided);
  const completed = interrupted
    ? interrupted.questions.slice(0, interrupted.index).reduce((n, q) => n + q.targets.length, 0) +
      interrupted.resolved.length
    : 0;
  const hasWords = words.some((w) => !w.archived);
  return (
    <>
      <div className="page-heading">
        <h1>Home</h1>
      </div>
      {!hasWords && (
        <p>
          Optional starter vocabulary:{' '}
          <Button variant="secondary" onClick={() => run(installStarter)}>
            Add starter collection
          </Button>
        </p>
      )}
      <section className="panel stack home-actions">
        <h2>Resume learning</h2>
        {!continuing.length && !interrupted && (
          <p>No interrupted learning. Start practice or choose a pack.</p>
        )}
        {continuing.map((j) => {
          const pack = packs.find((p) => p.id === j.packId),
            group = currentGroup(j)!;
          if (!pack) return null;
          return (
            <div className="resume-row" key={j.packId}>
              <div>
                <strong>{pack.name}</strong>
                <p>
                  Group {j.groups.indexOf(group) + 1} · {group.phase} ·{' '}
                  {Object.keys(group.introduced).length} / {group.wordIds.length} introduced
                </p>
              </div>
              <Link className="btn btn-primary" to={`/packs/${pack.id}/learn`}>
                Resume learning
              </Link>
            </div>
          );
        })}
        {interrupted && (
          <div className="resume-row">
            <div>
              <strong>
                {interrupted.config.mode === 'assessment' ? 'Assessment' : 'Practice'}
              </strong>
              <p>
                {completed}{' '}
                {interrupted.config.unlimited
                  ? 'questions completed'
                  : `/ ${interrupted.planned} questions completed`}{' '}
                · {interrupted.feedback ? 'Answer review' : 'Retrieval'}
              </p>
            </div>
            <Link className="btn btn-primary" to={`/practice?session=${interrupted.id}`}>
              Resume practice
            </Link>
          </div>
        )}
        {!continuing.length && <Link to="/packs">Choose a pack</Link>}
      </section>
      <section className="home-quick-actions">
        <Button
          disabled={!hasWords}
          onClick={() =>
            run(async () => {
              if (!interrupted)
                await startSession({
                  ...settings.config,
                  wordIds: undefined,
                  weakSkill: undefined,
                  mode: 'practice',
                });
              navigate('/practice');
            })
          }
        >
          Quick practice
        </Button>
        <Button
          variant="secondary"
          disabled={!hasWords}
          onClick={() =>
            run(async () => {
              await startSession({
                ...settings.config,
                selection: 'weak',
                wordIds: undefined,
                weakSkill: undefined,
                mode: 'practice',
              });
              navigate('/practice');
            })
          }
        >
          Weak words
        </Button>
        <Button variant="secondary" onClick={() => openQuickCapture()}>
          Add vocabulary
        </Button>
        <GeneratePack />
      </section>
    </>
  );
}
