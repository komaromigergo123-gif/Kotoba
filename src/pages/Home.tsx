import { NextGroupUnlock } from '../guided/NextGroupUnlock';
import { ArrowRight, ChevronRight, Play, Plus, SlidersHorizontal, Target } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp, useAttemptHistory } from '../app/context';
import { Button, ButtonLink, IconButton } from '../components/ui';
import { useNavigate } from 'react-router-dom';
import { ProgressLine } from '../components/LearningSummary';
import { db } from '../db/database';
import { startSession } from '../practice/engine';
import { globalDifficultConfig, quickPractice } from '../practice/quickPractice';
import { openQuickCapture } from '../capture/QuickCapture';
import { installStarter } from '../domain/starter';
import { recentPacks, sessionHref } from '../guided/activity';
import { packProgression } from '../guided/progression';
import { usePackLaunch } from '../guided/PackLaunch';
import { TodayStatistics } from '../study/TodayStatistics';
import { libraryDifficultPool } from '../progression/DifficultWords';
import { latestSession, sessionSummary } from '../study/lastSession';

export function HomePage() {
  const { words, packs, examples, sessions, settings, run } = useApp();
  const { attempts, attemptsByWord, attemptsBySession, metrics } = useAttemptHistory();
  const { busy, launchPack, switchActivity, conflictDialog } = usePackLaunch();
  const navigate = useNavigate();
  const journeys = useLiveQuery(() => db.packLearning.toArray(), []) ?? [];
  const folders = useLiveQuery(() => db.folders.toArray(), []) ?? [];
  // The latest session (v0.16.2): an unfinished one first, otherwise the last one ended.
  const last = latestSession(sessions, attemptsBySession);
  const summary =
    last && sessionSummary(last, attemptsBySession.get(last.id) ?? [], packs, journeys);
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
  // Library-wide, like the Practice hub's Difficult words row (v0.16.0 scope rules).
  const difficultCount = libraryDifficultPool(words, attempts, settings.config, metrics).length;
  // An unfinished session follows the hero (below hero and Today on wider screens); a finished one
  // follows the quick actions, so phones keep the three action tiles above the navigation
  // (v0.16.0, PD-01).
  const lastSessionCard = summary && (
    <section
      className="last-session"
      data-active={summary.active || undefined}
      aria-labelledby="last-session-title"
    >
      <div className="last-session-text">
        <h2 id="last-session-title">{summary.active ? 'Unfinished session' : 'Last session'}</h2>
        <p className="last-session-identity">
          <strong>{summary.type}</strong> · {summary.scope}
        </p>
        <p className="muted">{summary.details.join(' · ')}</p>
      </div>
      {/* The hero's own Resume already opens this session: one control per action. */}
      {summary.href && !(summary.active && stage?.active?.id === last?.id) && (
        <ButtonLink variant={summary.active ? 'default' : 'secondary'} to={summary.href}>
          {summary.active && <Play size={16} aria-hidden="true" />} {summary.action}
        </ButtonLink>
      )}
    </section>
  );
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
                <>
                  <ProgressLine label={stage.label} value={stage.percent} />
                  {stage.detail && <p className="muted">{stage.detail}</p>}
                </>
              ) : (
                <p className="stage-text">{stage.label}</p>
              )}
              <Button disabled={busy} onClick={() => launchPack(pack.id, stage.next, stage.active)}>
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
                  <Button disabled={busy} onClick={() => launchPack(suggested.id, 'introduce')}>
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
        </section>
        {summary?.active && lastSessionCard}
        <TodayStatistics
          className="today-panel"
          action={
            <ButtonLink variant="ghost" to="/statistics">
              Statistics <ChevronRight size={15} aria-hidden="true" />
            </ButtonLink>
          }
        />
      </div>
      {/* Compact quick actions (v0.16.0, PD-01). Custom practice lives in Practice. */}
      <section className="quick-actions" aria-labelledby="quick-actions-title">
        <h2 id="quick-actions-title" className="sr-only">
          Quick actions
        </h2>
        <Button
          variant="secondary"
          disabled={busy || !available.length}
          onClick={() =>
            switchActivity('practice', async () =>
              sessionHref(await startSession(quickPractice(settings.config))),
            )
          }
        >
          <Play size={17} aria-hidden="true" /> Quick practice
        </Button>
        {/* One click starts library-wide difficult-word practice; the options button opens its
            setup (v0.16.1). Disabled like Quick practice while the library is empty (PA-30). */}
        <div className="split-action">
          <Button
            variant="secondary"
            disabled={busy || !difficultCount}
            aria-label={`Difficult words (${difficultCount})`}
            onClick={() =>
              switchActivity(
                'difficult',
                async () =>
                  `${sessionHref(await startSession(globalDifficultConfig(settings.config)))}&from=home`,
              )
            }
          >
            <Target size={17} aria-hidden="true" />
            {/* One label element, so the count wraps with the words in the phone tile. */}
            <span>
              Difficult words <span className="pack-action-count">({difficultCount})</span>
            </span>
          </Button>
          <IconButton
            variant="secondary"
            tooltip="Difficult words options"
            aria-label="Difficult words options"
            disabled={!available.length}
            onClick={() => navigate('/practice?activity=difficult&from=home')}
          >
            <SlidersHorizontal size={17} aria-hidden="true" />
          </IconButton>
        </div>
        <Button variant="secondary" onClick={() => openQuickCapture()}>
          <Plus size={17} aria-hidden="true" /> Add word
        </Button>
      </section>
      {summary && !summary.active && lastSessionCard}
      {conflictDialog}
    </div>
  );
}
