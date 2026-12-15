import { officialExamStatus } from '../progression/examHistory';
import { examPassed, packDifficultConfig } from '../progression/policy';
import { ChevronRight, Play } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp, useAttemptHistory } from '../app/context';
import { db } from '../db/database';
import { Button, Empty, ActionDialog } from '../components/ui';
import { ProgressLine } from '../components/LearningSummary';
import { orderedMembers } from './policy';
import {
  difficultScope,
  EXAM_READINESS_LABEL,
  groupPreparation,
  packProgression,
} from './progression';
import { NextGroupUnlock } from './NextGroupUnlock';
import { usePackLaunch } from './PackLaunch';
import { examSummary, ExamHistory, WordPreparation } from '../progression/PackProgress';
import { DifficultWords, packDifficultPool } from '../progression/DifficultWords';
import { examEntranceHref } from './continuePack';
import { sessionHref } from './activity';
import { startSession } from '../practice/engine';
import { formatTotalTime, sumStudyTime } from '../study/ledger';
import { folderHref } from '../pages/packFolders';

export function LearningOverviewPage() {
  const { packId = '' } = useParams();
  const { packs, words, examples, sessions, settings } = useApp();
  const { attemptsBySession, attemptsByWord, metrics } = useAttemptHistory();
  const saved = useLiveQuery(() => db.packLearning.get(packId), [packId]);
  const time = useLiveQuery(() => db.studyTime.where('packId').equals(packId).toArray(), [packId]);
  const folder = useLiveQuery(async () => {
    const pack = await db.packs.get(packId);
    return pack?.folderId ? db.folders.get(pack.folderId) : undefined;
  }, [packId]);
  const { busy, launchPack, switchActivity, conflictDialog } = usePackLaunch();
  const pack = packs.find((p) => p.id === packId);
  if (!pack)
    return (
      <Empty title="Pack unavailable">
        <Link to="/packs">Return to Packs</Link>
      </Empty>
    );
  const members = orderedMembers(words, packId, pack.wordOrder);
  const evidence = members.flatMap((word) => attemptsByWord.get(word.id) ?? []);
  const stage = packProgression(
    packId,
    members,
    saved,
    sessions,
    evidence,
    examples,
    attemptsBySession,
  );
  const { learning, group, preparation, exams, allowed, pending } = stage;
  const groups = learning?.groups ?? [];
  const assigned = new Set(groups.flatMap((item) => item.wordIds));
  const upcoming = pending.filter((word) => !assigned.has(word.id));
  const size = learning?.preferences.groupSize ?? 10;
  const liveIds = new Set(members.map((word) => word.id));
  const nextSavedIndex = groups.findIndex(
    (item, index) =>
      index >= stage.groupNumber &&
      item.phase !== 'complete' &&
      item.wordIds.some((id) => liveIds.has(id)),
  );
  const nextGroupIndex = nextSavedIndex < 0 ? groups.length : nextSavedIndex;
  const studyTime = formatTotalTime(time?.length ? sumStudyTime(time) : 0);

  const passed = exams.learned && stage.unlocked;
  const latestExam = exams.history[0];
  const scope = difficultScope(saved, group?.id);
  const difficultConfig = packDifficultConfig(settings.config, packId, scope.groupId);
  const difficult = packDifficultPool(words, difficultConfig, scope.introduced, metrics);
  const examHistory = !!exams.history.length && (
    <ActionDialog title="Exam history">
      {() => (
        <ExamHistory
          history={exams.history}
          best={exams.best?.session.id}
          earlierBest={exams.earlierBest?.session.id}
        />
      )}
    </ActionDialog>
  );
  const wordReadiness = (
    <ActionDialog title="Word readiness">
      {() => (
        <>
          <ProgressLine label={EXAM_READINESS_LABEL} value={preparation.percent} />
          <WordPreparation progress={preparation} />
        </>
      )}
    </ActionDialog>
  );
  const retake = stage.canRetake && (
    <Button
      variant="secondary"
      disabled={busy}
      onClick={() => switchActivity('exam', async () => examEntranceHref(packId), packId)}
    >
      Retake exam
    </Button>
  );
  const latest = latestExam && (
    <div className="compact-exam">
      <span>Latest exam</span>
      <strong>{examSummary(latestExam.result)}</strong>
      <span className="muted">{officialExamStatus(latestExam.result)}</span>
    </div>
  );
  const groupSection = groupsSection();

  // One dashboard that adapts to the real stage (v0.15.3): learning puts readiness, introduction
  // and the next group first; a passed pack puts the exam, difficult words and maintenance first.
  return (
    <div className="stack overview-page">
      <nav className="folder-breadcrumb" aria-label="Breadcrumb">
        <Link to={folderHref(pack.folderId)}>{folder?.name ?? 'Packs'}</Link>
        <ChevronRight size={14} aria-hidden="true" />
        <span aria-current="page">Overview</span>
      </nav>
      <div className="page-heading heading-actions">
        <div>
          <h1>{pack.name}</h1>
          <p className="muted overview-subtitle">
            {members.length} {members.length === 1 ? 'word' : 'words'} ·{' '}
            <span aria-label={`Study time ${studyTime}`}>{studyTime}</span>
          </p>
          {pack.description && <p>{pack.description}</p>}
        </div>
        {!!members.length && (
          <Button disabled={busy} onClick={() => launchPack(packId, stage.next, stage.active)}>
            <Play size={16} /> {stage.action}
          </Button>
        )}
      </div>
      {!!members.length &&
        (passed ? (
          <section className="panel overview-preparation stack" aria-label="Final exam">
            <div className="overview-exam-status">
              <strong>Exam passed</strong>
              {latestExam && (
                <span>
                  Latest exam · {examSummary(latestExam.result)}
                  {!examPassed(latestExam.result) && (
                    <span className="muted"> · {officialExamStatus(latestExam.result)}</span>
                  )}
                </span>
              )}
            </div>
            <div className="overview-actions">
              {retake}
              {examHistory}
              {wordReadiness}
            </div>
          </section>
        ) : (
          <section className="panel overview-preparation stack" aria-label="Learning progress">
            {/* Exam readiness and Next group are separate measures with their own labels (PA-06). */}
            <div className="stack overview-readiness">
              <ProgressLine label={EXAM_READINESS_LABEL} value={preparation.percent} />
              <span className="muted">
                {preparation.ready} of {members.length} words ready
                {saved && (
                  <>
                    {' '}
                    · {allowed.length} of {members.length} introduced
                  </>
                )}
              </span>
            </div>
            {stage.nextGroupUnlock && <NextGroupUnlock {...stage.nextGroupUnlock} />}
            {latest}
            <div className="overview-actions">
              {retake}
              {wordReadiness}
              {examHistory}
            </div>
          </section>
        ))}
      {!!members.length && (
        <DifficultWords
          words={difficult}
          metrics={metrics}
          action={
            <Button
              variant="secondary"
              disabled={busy || !difficult.length}
              aria-label={`Practice difficult words (${difficult.length})`}
              onClick={() =>
                switchActivity('difficult', async () =>
                  sessionHref(await startSession(difficultConfig)),
                )
              }
            >
              Practice difficult words
            </Button>
          }
        />
      )}
      {groupSection &&
        (passed ? (
          <details className="overview-groups">
            <summary>
              <h2>Vocabulary groups</h2>
            </summary>
            {groupSection}
          </details>
        ) : (
          <section className="stack">
            <h2>Vocabulary groups</h2>
            {groupSection}
          </section>
        ))}
      {conflictDialog}
    </div>
  );

  function groupsSection() {
    if (!groups.length && !upcoming.length) return undefined;
    return (
      <div className="group-grid">
        {groups.map((item, index) => {
          const progress = groupPreparation(item, preparation);
          const current = item.id === group?.id;
          const practicing =
            current &&
            (stage.next === 'group-practice' ||
              (stage.active?.config.preparation && pending.length > 0));
          const seen = progress.entries.some(
            ({ word }) => item.introduced[word.id] || item.revealedWordId === word.id,
          );
          const next = index === nextGroupIndex;
          const status = practicing
            ? 'Currently practicing'
            : item.phase === 'complete'
              ? 'Introduced'
              : current
                ? item.finishedEarly || item.resumeSessionId
                  ? 'Introduction paused'
                  : 'Introduction in progress'
                : next
                  ? 'Up next'
                  : seen || item.resumeSessionId
                    ? 'Introduction paused'
                    : 'Upcoming';
          const showPreparation = item.phase === 'complete' || current || seen;
          const showWords = showPreparation || !!item.resumeSessionId;
          return (
            <article
              className={showWords ? 'panel group-card stack' : 'panel group-card stack upcoming'}
              data-current={current && (practicing || item.phase !== 'complete')}
              key={item.id}
            >
              <div>
                <h3>Group {index + 1}</h3>
                <span className="muted">
                  {progress.entries.length} words · {status}
                </span>
              </div>
              {showPreparation && <ProgressLine label="Readiness" value={progress.percent} />}
              {showWords && (
                <ActionDialog title={`Group ${index + 1} vocabulary`} label="View words">
                  {() => (
                    <>
                      <p className="muted">
                        {progress.entries.length} words ·{' '}
                        {item.phase === 'complete' ? 'Introduction complete' : status}
                      </p>
                      <ProgressLine label="Readiness" value={progress.percent} />
                      <WordPreparation progress={progress} />
                    </>
                  )}
                </ActionDialog>
              )}
            </article>
          );
        })}
        {Array.from({ length: Math.ceil(upcoming.length / size) }, (_, index) => (
          <article className="panel group-card upcoming" key={'upcoming-' + index}>
            <h3>Group {groups.length + index + 1}</h3>
            <p>
              {Math.min(size, upcoming.length - index * size)} words ·{' '}
              {groups.length + index === nextGroupIndex ? 'Up next' : 'Upcoming'}
            </p>
          </article>
        ))}
      </div>
    );
  }
}
