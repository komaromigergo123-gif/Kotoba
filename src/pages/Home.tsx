import { DifficultCount } from '../progression/DifficultWords';
import { NextGroupUnlock } from '../guided/NextGroupUnlock';
import { ArrowRight, ChevronRight, Play, Plus, RotateCcw, Upload } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp, useAttemptHistory } from '../app/context';
import { Button, ButtonLink } from '../components/ui';
import { ProgressLine } from '../components/LearningSummary';
import { Fragment, useMemo } from 'react';
import { db } from '../db/database';
import { startSession } from '../practice/engine';
import { wordsByPack } from '../domain/libraryIndex';
import { installStarter } from '../domain/starter';
import { sessionHref } from '../guided/activity';
import { usePackLaunch } from '../guided/PackLaunch';
import { usePackManagement } from './PackManagement';
import { TodayStatistics } from '../study/TodayStatistics';
import { homeActivity, type HomeActivity } from '../study/homeActivity';
import type { Pack } from '../domain/models';
import { packSessionId } from '../guided/activity';
import { useDesign } from '../appearance/store';
import { useDesignHome } from '../appearance/lazy';
import type { HeroParts } from '../appearance/DesignHome';

type Stage = Extract<HomeActivity, { kind: 'pack' }>['stage'];

/**
 * Home (v0.16.3, issue #14): two centered panels, Continue learning and Today. The hero follows
 * the ongoing activity wherever it is, otherwise the last study activity with Practice for its
 * scope. Quick practice, Difficult words and Add word live in Practice, Vocabulary and Packs.
 */
export function HomePage() {
  const { practiceWords: words, packs, examples, sessions, settings, run, credits } = useApp();
  const history = useAttemptHistory();
  const { busy, launchPack, switchActivity, conflictDialog } = usePackLaunch();
  const { openNew, dialogs: packDialogs } = usePackManagement();
  const journeys = useLiveQuery(() => db.packLearning.toArray(), []);
  const folders = useLiveQuery(() => db.folders.toArray(), []) ?? [];
  const activity = useMemo(
    () =>
      homeActivity({
        words,
        packs,
        examples,
        sessions,
        attempts: history,
        attemptsByWord: history.attemptsByWord,
        attemptsBySession: history.attemptsBySession,
        metrics: history.metrics,
        journeys: journeys ?? [],
        config: settings.config,
        credits,
      }),
    [words, packs, examples, sessions, history, journeys, settings.config, credits],
  );
  const design = useDesign();
  const DesignHome = useDesignHome(design);
  const available = words.filter((word) => !word.archived);
  const wordCount = (pack: Pack) =>
    (wordsByPack(words).get(pack.id) ?? []).filter((word) => !word.archived).length;
  const packIdentity = (pack: Pack, type?: string) => (
    <div className="hero-identity">
      <h3>{pack.name}</h3>
      <p>
        {[type, folders.find((item) => item.id === pack.folderId)?.name, `${wordCount(pack)} words`]
          .filter(Boolean)
          .join(' · ')}
      </p>
    </div>
  );
  /** The activity leads and its vocabulary is secondary; a pack's own practice leads with it. */
  const sessionIdentity = (type: string, scope: string, titledByPack: boolean) => (
    <div className="hero-identity">
      <h3>{titledByPack ? scope : type}</h3>
      <p>{titledByPack ? type : scope}</p>
    </div>
  );
  const stageProgress = (stage: Stage) =>
    stage.nextGroupUnlock ? (
      <NextGroupUnlock {...stage.nextGroupUnlock} />
    ) : stage.percent !== undefined ? (
      <>
        <ProgressLine label={stage.label} value={stage.percent} />
        {stage.detail && <p className="muted">{stage.detail}</p>}
      </>
    ) : (
      <p className="stage-text">{stage.label}</p>
    );
  /** Where the pack stands while one of its sessions is ongoing (v0.17.0). */
  const packStatus = (stage: Stage) =>
    stage.nextGroupUnlock ? (
      <NextGroupUnlock {...stage.nextGroupUnlock} />
    ) : stage.exams.learned && stage.unlocked ? (
      <p className="muted">Exam passed</p>
    ) : stage.status?.percent !== undefined ? (
      <>
        <ProgressLine label={stage.status.label} value={stage.status.percent} />
        {stage.status.detail && <p className="muted">{stage.status.detail}</p>}
      </>
    ) : null;
  const continuePack = (pack: Pack, stage: Stage) => (
    <Button disabled={busy} onClick={() => launchPack(pack.id, stage.next, stage.active)}>
      <Play size={16} aria-hidden="true" /> {stage.action}
    </Button>
  );
  const openPractice = (
    <ButtonLink to="/practice">
      Open Practice <ArrowRight size={17} aria-hidden="true" />
    </ButtonLink>
  );

  /** What Continue learning says, in parts: Classic stacks them, a design places them. */
  function hero(): HeroParts {
    switch (activity.kind) {
      case 'ongoing': {
        const { session, planned, answered } = activity;
        return {
          pack: packs.find((pack) => pack.id === packSessionId(session)),
          identity: sessionIdentity(activity.type, activity.scope, activity.titledByPack),
          status: (
            <>
              {planned ? (
                <ProgressLine
                  label="Progress"
                  value={(100 * Math.min(answered, planned)) / planned}
                  detail={`${answered} of ${planned} questions`}
                />
              ) : (
                <p className="stage-text">
                  {answered} {answered === 1 ? 'question' : 'questions'} answered
                </p>
              )}
              {activity.stage && packStatus(activity.stage)}
            </>
          ),
          // One primary action: the exact saved session (a group's practice opens its page).
          action: (
            <ButtonLink data-session-id={session.id} to={sessionHref(session)}>
              <Play size={16} aria-hidden="true" /> {activity.action}
            </ButtonLink>
          ),
        };
      }
      case 'introduction':
        return {
          pack: activity.pack,
          identity: packIdentity(activity.pack, 'Introduction'),
          status: stageProgress(activity.stage),
          action: continuePack(activity.pack, activity.stage),
        };
      case 'last': {
        const { summary, practice } = activity;
        const pack = practice.kind === 'pack' ? practice.pack : undefined;
        const resultsLink = summary.href && practice.kind !== 'results' && (
          <ButtonLink variant="ghost" to={summary.href}>
            View results <ChevronRight size={15} aria-hidden="true" />
          </ButtonLink>
        );
        return {
          pack,
          identity: pack
            ? packIdentity(pack)
            : sessionIdentity(summary.type, summary.scope, activity.titledByPack),
          status: (
            <>
              {practice.kind === 'pack' && stageProgress(practice.stage)}
              <p className="hero-last">
                <span>Last activity</span>
                {activity.titledByPack && (
                  <>
                    {' '}
                    <strong>{summary.type}</strong>
                  </>
                )}
                {summary.details.map((detail) => (
                  <Fragment key={detail}>
                    {' '}
                    <span>· {detail}</span>
                  </Fragment>
                ))}
              </p>
            </>
          ),
          action: (
            <>
              {practice.kind === 'pack' ? (
                continuePack(practice.pack, practice.stage)
              ) : practice.kind === 'difficult' ? (
                practice.count ? (
                  <Button
                    disabled={busy}
                    aria-label={`Practice difficult words (${practice.count})`}
                    onClick={() =>
                      switchActivity(
                        'difficult',
                        async () => `${sessionHref(await startSession(practice.config))}&from=home`,
                      )
                    }
                  >
                    <RotateCcw size={16} aria-hidden="true" />
                    <span>
                      Practice difficult words <DifficultCount count={practice.count} />
                    </span>
                  </Button>
                ) : (
                  <>
                    <p className="muted">No difficult words right now</p>
                    {openPractice}
                  </>
                )
              ) : practice.kind === 'custom' ? (
                practice.eligible ? (
                  <Button
                    disabled={busy}
                    onClick={() =>
                      switchActivity('practice', async () =>
                        sessionHref(
                          await startSession(
                            practice.config,
                            false,
                            undefined,
                            undefined,
                            activity.summary.activity,
                          ),
                        ),
                      )
                    }
                  >
                    <RotateCcw size={16} aria-hidden="true" /> Practice again
                  </Button>
                ) : (
                  <>
                    <p className="muted">No eligible words remain in this selection</p>
                    {openPractice}
                  </>
                )
              ) : practice.kind === 'results' && summary.href ? (
                <ButtonLink to={summary.href}>
                  View results <ArrowRight size={17} aria-hidden="true" />
                </ButtonLink>
              ) : (
                <>
                  <p className="muted">This pack is no longer available</p>
                  <ButtonLink to="/packs">
                    Browse packs <ArrowRight size={17} aria-hidden="true" />
                  </ButtonLink>
                </>
              )}
              {resultsLink}
            </>
          ),
        };
      }
      case 'pack':
        return {
          pack: activity.pack,
          identity: packIdentity(activity.pack),
          status: stageProgress(activity.stage),
          action: continuePack(activity.pack, activity.stage),
        };
      case 'first':
        // Nothing to learn yet: make or bring words first; starter content is secondary (68).
        if (!available.length)
          return {
            action: (
              <>
                <p className="muted">Add the words you want to learn.</p>
                <div className="hero-start">
                  <Button onClick={openNew}>
                    <Plus size={16} aria-hidden="true" /> Create pack
                  </Button>
                  <ButtonLink variant="secondary" to="/packs?import=pack">
                    <Upload size={16} aria-hidden="true" /> Import
                  </ButtonLink>
                </div>
                {packs.length > 0 && (
                  <ButtonLink variant="ghost" to="/packs">
                    Browse packs <ArrowRight size={17} aria-hidden="true" />
                  </ButtonLink>
                )}
                <Button variant="ghost" onClick={() => run(installStarter)}>
                  Add starter collection
                </Button>
              </>
            ),
          };
        return {
          pack: activity.suggested,
          identity: activity.suggested && packIdentity(activity.suggested),
          action: (
            <>
              {activity.suggested ? (
                <>
                  <Button
                    disabled={busy}
                    onClick={() => launchPack(activity.suggested!.id, 'introduce')}
                  >
                    <Play size={16} aria-hidden="true" /> Start learning
                  </Button>
                  <ButtonLink variant="ghost" to="/packs">
                    Browse packs <ArrowRight size={17} aria-hidden="true" />
                  </ButtonLink>
                </>
              ) : (
                <>
                  <p className="muted">Choose a pack to start learning.</p>
                  <ButtonLink to="/packs">
                    Browse packs <ArrowRight size={17} aria-hidden="true" />
                  </ButtonLink>
                </>
              )}
            </>
          ),
        };
    }
  }
  const parts = hero();
  const today = (
    <TodayStatistics
      className="today-panel"
      action={
        <ButtonLink variant="ghost" to="/statistics">
          Statistics <ChevronRight size={15} aria-hidden="true" />
        </ButtonLink>
      }
    />
  );

  return (
    <div className="dashboard stack">
      <div className="page-heading">
        <h1>Home</h1>
      </div>
      {design === 'classic' || !DesignHome ? (
        <div className="home-overview">
          <section className="learning-hero stack" data-activity={activity.kind}>
            <h2>Continue learning</h2>
            {parts.identity}
            {parts.status}
            {parts.action}
          </section>
          {today}
        </div>
      ) : (
        <DesignHome design={design} hero={parts} today={today} journeys={journeys ?? []} />
      )}
      {conflictDialog}
      {packDialogs}
    </div>
  );
}
