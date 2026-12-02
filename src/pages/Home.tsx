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
import { packSessionId, recentPacks, sessionHref } from '../guided/activity';
import { introducedIds } from '../guided/policy';
import { startLearning } from '../guided/service';
import {
  examResult,
  packContents,
  packExamUnlocked,
  packPracticeConfig,
  packPreparation,
  preparationConfig,
} from '../progression/policy';

export function HomePage() {
  const { words, packs, examples, attempts, sessions, settings, run } = useApp();
  const navigate = useNavigate();
  const journeys = useLiveQuery(() => db.packLearning.toArray(), []) ?? [];
  const active = sessions.find((s) => s.status === 'active' && !s.guided);
  const interrupted = active && !packSessionId(active) ? active : undefined;
  const hasWords = words.some((w) => !w.archived);
  const pack = recentPacks(
    packs.filter((p) => words.some((w) => !w.archived && w.packIds.includes(p.id))),
    sessions,
    attempts,
    true,
    new Set(
      journeys
        .filter((journey) => !journey.packDeleted && journey.groups.length)
        .map((journey) => journey.packId),
    ),
  )[0];

  async function resumePack() {
    if (!pack) return;
    const saved = sessions.find((s) => s.status === 'active' && packSessionId(s) === pack.id);
    if (saved) {
      navigate(sessionHref(saved));
      return;
    }
    const members = words.filter((w) => !w.archived && w.packIds.includes(pack.id));
    const learning = recoverLearning(
      journeys.find((j) => j.packId === pack.id),
      members,
      sessions,
    );
    const introduced = introducedIds(learning);
    if (currentGroup(learning)?.resumeSessionId || members.some((w) => !introduced.has(w.id))) {
      await startLearning(pack.id);
      navigate(`/packs/${pack.id}/learn`);
      return;
    }
    const ready = packPreparation(members, attempts, examples).ready;
    const unlocked = packExamUnlocked(pack.id, members, attempts, sessions, true, ready);
    const contents = packContents(members);
    const learned =
      unlocked &&
      sessions.some(
        (s) =>
          s.officialExam?.packId === pack.id &&
          s.officialExam.contents === contents &&
          s.status === 'completed' &&
          examResult(s, attempts).complete &&
          examResult(s, attempts).score >= 90,
      );
    if ((unlocked && !learned) || active) {
      navigate(`/packs/${pack.id}`);
      return;
    }
    const session = await startSession(
      learned
        ? packPracticeConfig(settings.config, pack.id, false)
        : preparationConfig(settings.config, pack.id, members, attempts, examples),
    );
    navigate(sessionHref(session));
  }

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
        {pack && (
          <div className="resume-row">
            <strong>{pack.name}</strong>
            <Button onClick={() => void run(resumePack)}>Resume pack</Button>
          </div>
        )}
        {interrupted && (
          <Link className="btn btn-primary" to={sessionHref(interrupted)}>
            Resume practice
          </Link>
        )}
        {!pack && <Link to="/packs">Choose a pack</Link>}
      </section>
      <section className="home-quick-actions">
        <Button
          disabled={!hasWords}
          onClick={() =>
            run(async () => {
              if (active) {
                navigate(interrupted ? sessionHref(interrupted) : '/practice?paused=1');
                return;
              }
              const session = await startSession({
                ...settings.config,
                wordIds: undefined,
                weakSkill: undefined,
                mode: 'practice',
              });
              navigate(sessionHref(session));
            })
          }
        >
          Quick practice
        </Button>
        <Button
          variant="secondary"
          disabled={!hasWords || !!active}
          onClick={() =>
            run(async () => {
              const session = await startSession({
                ...settings.config,
                selection: 'weak',
                wordIds: undefined,
                weakSkill: undefined,
                mode: 'practice',
              });
              navigate(sessionHref(session));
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
