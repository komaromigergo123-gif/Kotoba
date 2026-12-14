import { NextGroupUnlock } from '../guided/NextGroupUnlock';
import { ArrowRight, BookOpen, Play, Plus, Settings2, Target } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp, useAttemptHistory } from '../app/context';
import { Button, ButtonLink } from '../components/ui';
import { ActivityCard, ProgressLine, SummaryMetric } from '../components/LearningSummary';
import { db } from '../db/database';
import { startSession } from '../practice/engine';
import { quickPractice } from '../practice/quickPractice';
import { openQuickCapture } from '../capture/QuickCapture';
import { installStarter } from '../domain/starter';
import { packSessionId, recentPacks, sessionHref, sessionResumeAction } from '../guided/activity';
import { packProgression, startsOrdinaryPackSession } from '../guided/progression';
import { continuePack } from '../guided/continuePack';
import { usePackLaunch } from '../guided/PackLaunch';
import { studyTimeParts } from '../study/ledger';
import { useToday } from '../study/useToday';

/** Today's time like Statistics' Today: 0m with nothing recorded, seconds small (PA-23). */
function TodayStudyTime({ duration }: { duration?: number }) {
  if (duration === undefined && !navigator.locks) return 'Unavailable';
  const { hours, minutes, seconds } = studyTimeParts(duration ?? 0);
  return (
    <>
      {hours > 0 && <span>{hours}h </span>}
      <span>{minutes}m</span>
      {(duration ?? 0) >= 1000 && (
        <>
          {' '}
          <small>{String(seconds).padStart(2, '0')}s</small>
        </>
      )}
    </>
  );
}

export function HomePage() {
  const { words, packs, examples, sessions, settings, run } = useApp();
  const { attempts, attemptsByWord, attemptsBySession } = useAttemptHistory();
  const { busy, launch, launchPack, switchActivity, conflictDialog } = usePackLaunch();
  const journeys = useLiveQuery(() => db.packLearning.toArray(), []) ?? [];
  const folders = useLiveQuery(() => db.folders.toArray(), []) ?? [];
  const today = useToday();
  const active = sessions.find((session) => session.status === 'active' && !session.guided);
  const interrupted = active && !packSessionId(active) ? active : undefined;
  const available = words.filter((word) => !word.archived);
  const packIds = new Set(available.flatMap((word) => word.packIds));
  const pack = recentPacks(
    packs.filter(({ id }) => packIds.has(id)),
    sessions,
    attempts,
    true,
    new Set(
      journeys
        .filter((journey) => !journey.packDeleted && journey.groups.length)
        .map((journey) => journey.packId),
    ),
  )[0];
  // First run (PA-07): with no practiced pack yet, suggest the first pack that has words.
  const suggested = pack
    ? undefined
    : recentPacks(
        packs.filter(({ id }) => packIds.has(id)),
        sessions,
        attempts,
      )[0];
  const members = pack ? available.filter((word) => word.packIds.includes(pack.id)) : [];
  const stage =
    pack &&
    packProgression(
      pack.id,
      members,
      journeys.find((journey) => journey.packId === pack.id),
      sessions,
      members.flatMap((word) => attemptsByWord.get(word.id) ?? []),
      examples,
      attemptsBySession,
    );
  const folder = folders.find((item) => item.id === pack?.folderId);
  return (
    <div className="dashboard stack">
      <div className="page-heading">
        <h1>Home</h1>
      </div>
      <div className="home-overview">
        <section className="learning-hero stack">
          <h2>Continue learning</h2>
          {pack && stage ? (
            <>
              <div className="hero-identity">
                <h3>{pack.name}</h3>
                <p>{[folder?.name, `${members.length} words`].filter(Boolean).join(' · ')}</p>
              </div>
              {stage.nextGroupUnlock ? (
                <NextGroupUnlock {...stage.nextGroupUnlock} />
              ) : stage.percent !== undefined ? (
                <ProgressLine label={stage.label} value={stage.percent} />
              ) : (
                <p className="stage-text">{stage.label}</p>
              )}
              <Button
                disabled={busy}
                onClick={() =>
                  launchPack(pack.id, startsOrdinaryPackSession(stage.next), () =>
                    continuePack(pack.id),
                  )
                }
              >
                <Play size={16} /> {stage.action}
              </Button>
            </>
          ) : (
            <>
              {suggested ? (
                <>
                  <div className="hero-identity">
                    <h3>{suggested.name}</h3>
                    <p>
                      {available.filter((word) => word.packIds.includes(suggested.id)).length} words
                    </p>
                  </div>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      launchPack(suggested.id, false, () => continuePack(suggested.id))
                    }
                  >
                    <Play size={16} /> Start learning
                  </Button>
                  <ButtonLink variant="ghost" to="/packs">
                    Browse packs <ArrowRight size={17} />
                  </ButtonLink>
                </>
              ) : (
                <>
                  <p className="muted">Choose a pack to start learning.</p>
                  <ButtonLink to="/packs">
                    Browse packs <ArrowRight size={17} />
                  </ButtonLink>
                </>
              )}
              {!available.length && (
                <Button variant="ghost" onClick={() => run(installStarter)}>
                  Add starter collection
                </Button>
              )}
            </>
          )}
          {interrupted && (
            <ButtonLink variant="secondary" to={sessionHref(interrupted)}>
              {sessionResumeAction(interrupted)}
            </ButtonLink>
          )}
        </section>
        <section className="today-panel panel stack">
          <h2>Today</h2>
          <div className="today-metrics">
            <SummaryMetric
              label="Study time"
              value={<TodayStudyTime duration={today.recorded ? today.ms : undefined} />}
            />
            <SummaryMetric label="Words practiced" value={today.words} />
            <SummaryMetric label="Sessions completed" value={today.sessions} />
          </div>
        </section>
      </div>
      <section className="stack">
        <h2>Quick actions</h2>
        <div className="activity-grid home-activities">
          <ActivityCard icon={<Play size={19} />} title="Quick practice">
            <Button
              variant="secondary"
              disabled={busy || !available.length}
              onClick={() => {
                // A paused activity is never overwritten; the learner chooses (PA-03).
                const start = async () =>
                  sessionHref(await startSession(quickPractice(settings.config)));
                if (active) switchActivity('practice', start);
                else void launch(start);
              }}
            >
              Start practice
            </Button>
          </ActivityCard>
          <ActivityCard icon={<Target size={19} />} title="Difficult words">
            {/* Disabled like Quick practice while the library is empty (PA-30). */}
            {available.length ? (
              <ButtonLink variant="secondary" to="/practice?activity=difficult">
                Set up practice
              </ButtonLink>
            ) : (
              <Button variant="secondary" disabled>
                Set up practice
              </Button>
            )}
          </ActivityCard>
          <ActivityCard icon={<Settings2 size={19} />} title="Custom practice">
            {available.length ? (
              <ButtonLink variant="secondary" to="/practice?activity=custom">
                Set up practice
              </ButtonLink>
            ) : (
              <Button variant="secondary" disabled>
                Set up practice
              </Button>
            )}
          </ActivityCard>
          <ActivityCard icon={<BookOpen size={19} />} title="Add vocabulary">
            <Button variant="secondary" onClick={() => openQuickCapture()}>
              <Plus size={16} /> Add word
            </Button>
          </ActivityCard>
        </div>
      </section>
      {conflictDialog}
    </div>
  );
}
