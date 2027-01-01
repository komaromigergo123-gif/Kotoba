import { examplesByWord, wordsByPack } from '../domain/libraryIndex';
import { NextGroupUnlock } from '../guided/NextGroupUnlock';
import { useMemo } from 'react';
import { ChevronRight, Play, Plus, Upload } from 'lucide-react';
import { useApp, useAttemptHistory } from '../app/context';
import { PackMark } from '../appearance/PackMark';
import { useDesign } from '../appearance/store';
import { Button, ButtonLink } from '../components/ui';
import { ManagePackMenu, type PackActions } from './PackManagement';
import type { Pack, Session } from '../domain/models';
import type { PackLearning } from '../guided/models';
import { orderedMembers } from '../guided/policy';
import { examEntranceHref } from '../guided/continuePack';
import { startSession } from '../practice/engine';
import { DifficultCount, packDifficultPool } from '../progression/DifficultWords';
import { sessionHref } from '../guided/activity';
import type { SwitchTarget } from '../guided/PackLaunch';
import { examSummary, PassedExam } from '../progression/PackProgress';
import { RecentAccuracy } from '../progression/RecentAccuracy';
import { officialExamStatus } from '../progression/examHistory';
import { packDifficultConfig } from '../progression/policy';
import {
  difficultScope,
  packProgression,
  preparationPercent,
  remainingWords,
  type PackNext,
} from '../guided/progression';
import { formatStudyTime } from '../study/ledger';
import { ProgressLine } from '../components/LearningSummary';

/** An ongoing session's progress as its exercise screen counts it. */
export const answeredText = ({ answered, planned }: { answered: number; planned?: number }) =>
  planned === undefined ? `${answered} answered` : `${answered} of ${planned} answered`;

export function PackCard({
  pack,
  journey,
  studyTime,
  busy,
  standalone,
  folderName,
  switchActivity,
  continueLearning,
  actions,
}: {
  pack: Pack;
  journey?: PackLearning;
  studyTime?: number;
  busy: boolean;
  standalone: boolean;
  /** Shown where packs of several folders are listed together (v0.17.0). */
  folderName?: string;
  switchActivity: (target: SwitchTarget, start: () => Promise<string>, examPackId?: string) => void;
  continueLearning: (next: PackNext, active?: Session) => void;
  actions: PackActions;
}) {
  const { words, examples, sessions, settings, credits } = useApp();
  const history = useAttemptHistory();
  const { attemptsBySession, metrics } = history;
  const members = useMemo(
    () => orderedMembers(wordsByPack(words).get(pack.id) ?? [], pack.id, pack.wordOrder),
    [words, pack.id, pack.wordOrder],
  );
  const authored = useMemo(
    () => members.flatMap((word) => examplesByWord(examples).get(word.id) ?? []),
    [examples, members],
  );
  const stage = useMemo(
    () =>
      packProgression(
        pack.id,
        members,
        journey,
        sessions,
        history,
        authored,
        attemptsBySession,
        credits,
      ),
    [pack.id, members, journey, sessions, history, authored, attemptsBySession, credits],
  );
  const design = useDesign();
  const { exams } = stage;
  const scope = difficultScope(journey, stage.group?.id);
  const difficultConfig = packDifficultConfig(settings.config, pack.id, scope.groupId);
  // The same scope and selection the session uses, so the count is what practice draws on.
  const difficultCount = useMemo(
    () =>
      packDifficultPool(
        wordsByPack(words).get(pack.id) ?? [],
        difficultConfig,
        scope.introduced,
        metrics,
      ).length,
    [words, metrics, settings.config, pack.id, scope.groupId, journey],
  );
  // Another paused activity no longer hides these: launching asks how to switch (v0.14.5).
  const canRetake = stage.canRetake;
  const passed = exams.learned && stage.unlocked;
  const latestExam = exams.history[0];
  const remaining = remainingWords(stage.preparation);
  const preparationNote = remaining && <p className="muted">{remaining}</p>;
  const PrimaryIcon = stage.next === 'empty' ? Plus : Play;

  return (
    <article className="pack-card">
      {/* A compact header without the decorative icon (v0.16.0, PD-05). */}
      <div className="pack-title">
        {design !== 'classic' && <PackMark members={members} />}
        <div className="pack-title-row">
          {standalone ? <h1>{pack.name}</h1> : <h2>{pack.name}</h2>}
          <ManagePackMenu pack={pack} actions={actions} />
        </div>
        <p className="muted">
          {folderName && `${folderName} · `}
          {members.length} {members.length === 1 ? 'word' : 'words'}
          {studyTime !== undefined && (
            <>
              {' '}
              ·{' '}
              <span aria-label={`Study time ${formatStudyTime(studyTime)}`}>
                {formatStudyTime(studyTime)}
              </span>
            </>
          )}
        </p>
      </div>
      {passed ? (
        // A passed pack shows one exam status with the latest result (v0.15.3).
        <div className="pack-stage" data-tone="success">
          <PassedExam exams={exams} />
          {preparationNote}
          <RecentAccuracy recent={stage.recent} />
          {stage.session && (
            <p className="muted">
              {stage.label} · {answeredText(stage.session)}
            </p>
          )}
        </div>
      ) : stage.session ? (
        // An ongoing session: its real progress, then the pack's own status (v0.16.6, #18 §5).
        <div className="pack-stage" data-ongoing="">
          <div className="pack-stage-heading">
            <strong data-status={stage.label}>{stage.label}</strong>
            <span>{answeredText(stage.session)}</span>
          </div>
          {stage.nextGroupUnlock ? (
            <NextGroupUnlock {...stage.nextGroupUnlock} />
          ) : (
            stage.status && (
              <div className="pack-stage-status">
                {stage.status.percent !== undefined ? (
                  <ProgressLine label={stage.status.label} value={stage.status.percent} />
                ) : (
                  <span data-status={stage.status.label}>{stage.status.label}</span>
                )}
                {latestExam ? (
                  <p className="muted">
                    Latest exam · {examSummary(latestExam.result)} ·{' '}
                    <span
                      className="exam-status"
                      data-status={officialExamStatus(latestExam.result)}
                    >
                      {officialExamStatus(latestExam.result)}
                    </span>
                  </p>
                ) : (
                  stage.status.detail !== remaining &&
                  stage.status.detail && <p className="muted">{stage.status.detail}</p>
                )}
              </div>
            )
          )}
          {preparationNote}
        </div>
      ) : (
        <div
          className="pack-stage"
          data-tone={stage.next === 'exam' || stage.next === 'exam-review' ? 'success' : undefined}
        >
          {!stage.nextGroupUnlock && (
            <div className="pack-stage-heading">
              <strong data-status={stage.label}>{stage.label}</strong>
              {stage.percent !== undefined && <span>{preparationPercent(stage.percent)}</span>}
            </div>
          )}
          {!stage.nextGroupUnlock && stage.percent !== undefined && (
            <progress aria-label={stage.label} max={100} value={stage.percent} />
          )}
          {stage.nextGroupUnlock ? (
            <NextGroupUnlock {...stage.nextGroupUnlock} />
          ) : latestExam ? (
            <p className="muted">
              Latest exam · {examSummary(latestExam.result)} ·{' '}
              <span className="exam-status" data-status={officialExamStatus(latestExam.result)}>
                {officialExamStatus(latestExam.result)}
              </span>
            </p>
          ) : (
            stage.detail !== remaining && stage.detail && <p className="muted">{stage.detail}</p>
          )}
          {preparationNote}
          <RecentAccuracy recent={stage.recent} />
        </div>
      )}
      <div className="pack-card-actions">
        <div className="pack-main-actions">
          <Button
            disabled={busy}
            onClick={
              stage.next === 'empty'
                ? actions.add
                : () => continueLearning(stage.next, stage.active)
            }
          >
            <PrimaryIcon size={16} aria-hidden="true" /> {stage.action}
          </Button>
          {stage.next === 'empty' && (
            <ButtonLink variant="secondary" to={`/packs/${pack.id}?import=pack`}>
              <Upload size={16} aria-hidden="true" /> Import
            </ButtonLink>
          )}
          {canRetake && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => switchActivity('exam', async () => examEntranceHref(pack.id), pack.id)}
            >
              Retake exam
            </Button>
          )}
        </div>
        <div className="pack-minor-actions">
          <Button
            variant="ghost"
            className="pack-difficult-action"
            disabled={busy || !difficultCount}
            aria-label={`Practice difficult words (${difficultCount})`}
            onClick={() =>
              switchActivity('difficult', async () =>
                sessionHref(await startSession(difficultConfig)),
              )
            }
          >
            <span>Practice difficult words</span>
            <DifficultCount count={difficultCount} />
          </Button>
          <ButtonLink variant="ghost" to={`/packs/${pack.id}/overview`}>
            Overview <ChevronRight size={15} aria-hidden="true" />
          </ButtonLink>
        </div>
      </div>
    </article>
  );
}
