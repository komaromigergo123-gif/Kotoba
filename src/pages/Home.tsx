import { NextGroupUnlock } from '../guided/NextGroupUnlock';
import { ArrowRight, BookOpen, Layers3, Play, Plus, Target } from 'lucide-react';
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
import { formatStudyTime, localDay, studyTimeParts, sumStudyTime } from '../study/ledger';
import { useLocalDay } from '../study/useLocalDay';
import { sessionsCompletedOn } from '../study/completedSessions';

function TodayStudyTime({ duration }: { duration?: number }) {
  if (duration === undefined) return navigator.locks ? '—' : 'Unavailable';
  const { hours, minutes, seconds } = studyTimeParts(duration);
  if (!hours && !minutes) return <small>{formatStudyTime(duration)}</small>;
  return (
    <>
      {hours > 0 && <span>{hours}h </span>}
      <span>{minutes}m</span> <small>{seconds}s</small>
    </>
  );
}

export function HomePage() {
  const { words, packs, examples, sessions, settings, run } = useApp();
  const { attempts, attemptsByWord, attemptsBySession } = useAttemptHistory();
  const { busy, launch, launchPack, conflictDialog } = usePackLaunch();
  const journeys = useLiveQuery(() => db.packLearning.toArray(), []) ?? [];
  const folders = useLiveQuery(() => db.folders.toArray(), []) ?? [];
  const day = useLocalDay();
  const todayTime = useLiveQuery(() => db.studyTime.where('day').equals(day).toArray(), [day]);
  const todayAttempts = attempts.filter(
    (attempt) => localDay(Date.parse(attempt.timestamp)) === day,
  );
  const todayWords = new Set(
    todayAttempts
      .filter((attempt) => !attempt.preparationSupport && attempt.exercise !== 'introduction')
      .map((attempt) => attempt.vocabularyId),
  );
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
              <p className="muted">Choose a pack to start learning.</p>
              <ButtonLink to="/packs">
                Browse packs <ArrowRight size={17} />
              </ButtonLink>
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
              value={
                <TodayStudyTime
                  duration={todayTime?.length ? sumStudyTime(todayTime) : undefined}
                />
              }
            />
            <SummaryMetric label="Words practiced" value={todayWords.size} />
            <SummaryMetric
              label="Sessions completed"
              value={sessionsCompletedOn(
                day,
                sessions,
                attemptsBySession,
                journeys,
                todayTime ?? [],
              )}
            />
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
              onClick={() =>
                void launch(async () =>
                  active
                    ? '/practice?paused=1'
                    : sessionHref(await startSession(quickPractice(settings.config))),
                )
              }
            >
              {active ? 'Open Practice' : 'Start practice'}
            </Button>
          </ActivityCard>
          <ActivityCard icon={<Target size={19} />} title="Difficult words">
            <ButtonLink variant="secondary" to="/practice?activity=difficult">
              Set up practice
            </ButtonLink>
          </ActivityCard>
          <ActivityCard icon={<Layers3 size={19} />} title="Browse packs">
            <ButtonLink variant="secondary" to="/packs">
              Open packs
            </ButtonLink>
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
