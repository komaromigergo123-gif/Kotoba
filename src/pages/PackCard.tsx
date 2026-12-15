import { NextGroupUnlock } from '../guided/NextGroupUnlock';
import { useMemo, useState } from 'react';
import { ChevronRight, Ellipsis, Layers3, Play, Plus } from 'lucide-react';
import { useApp, useAttemptHistory } from '../app/context';
import { Button, ButtonLink, Dialog, IconButton } from '../components/ui';
import type { Pack, Session } from '../domain/models';
import type { PackLearning } from '../guided/models';
import { orderedMembers } from '../guided/policy';
import { examEntranceHref } from '../guided/continuePack';
import { startSession } from '../practice/engine';
import { packDifficultPool } from '../progression/DifficultWords';
import { sessionHref } from '../guided/activity';
import type { SwitchTarget } from '../guided/PackLaunch';
import { examSummary, WordPreparation } from '../progression/PackProgress';
import { officialExamStatus } from '../progression/examHistory';
import { packDifficultConfig } from '../progression/policy';
import {
  difficultScope,
  packProgression,
  preparationPercent,
  type PackNext,
} from '../guided/progression';
import { formatStudyTime } from '../study/ledger';

type Action = { label: string; run: () => void };

export function PackCard({
  pack,
  journey,
  studyTime,
  busy,
  standalone,
  switchActivity,
  continueLearning,
  add,
  move,
  edit,
  download,
  remove,
}: {
  pack: Pack;
  journey?: PackLearning;
  studyTime?: number;
  busy: boolean;
  standalone: boolean;
  switchActivity: (target: SwitchTarget, start: () => Promise<string>, examPackId?: string) => void;
  continueLearning: (next: PackNext, active?: Session) => void;
  add: () => void;
  move: () => void;
  edit: () => void;
  download: () => void;
  remove: () => void;
}) {
  const { words, examples, sessions, settings } = useApp();
  const { attemptsByWord, attemptsBySession, metrics } = useAttemptHistory();
  const members = useMemo(
    () => orderedMembers(words, pack.id, pack.wordOrder),
    [words, pack.id, pack.wordOrder],
  );
  const ids = useMemo(() => new Set(members.map((word) => word.id)), [members]);
  const evidence = useMemo(
    () => members.flatMap((word) => attemptsByWord.get(word.id) ?? []),
    [members, attemptsByWord],
  );
  const authored = useMemo(
    () =>
      examples.filter(
        (example) => example.targetVocabularyId && ids.has(example.targetVocabularyId),
      ),
    [examples, ids],
  );
  const stage = useMemo(
    () =>
      packProgression(pack.id, members, journey, sessions, evidence, authored, attemptsBySession),
    [pack.id, members, journey, sessions, evidence, authored, attemptsBySession],
  );
  const [dialog, setDialog] = useState<'actions' | 'preparation'>();
  const { preparation, exams } = stage;
  const scope = difficultScope(journey, stage.group?.id);
  const difficultConfig = packDifficultConfig(settings.config, pack.id, scope.groupId);
  // The same scope and selection the session uses, so the count is what practice draws on.
  const difficultCount = useMemo(
    () => packDifficultPool(words, difficultConfig, scope.introduced, metrics).length,
    [words, metrics, settings.config, pack.id, scope.groupId, journey],
  );
  // Another paused activity no longer hides these: launching asks how to switch (v0.14.5).
  const canRetake = stage.canRetake;
  const passed = exams.learned && stage.unlocked;
  const latestExam = exams.history[0];
  const learningActions: Action[] = [];
  if (members.length)
    learningActions.push({ label: 'Word readiness', run: () => setDialog('preparation') });
  const PrimaryIcon = stage.next === 'empty' ? Plus : Play;

  function menuButton(label: string, action: () => void, destructive = false) {
    return (
      <Button
        key={label}
        variant="ghost"
        className={destructive ? 'pack-danger' : undefined}
        onClick={() => {
          setDialog(undefined);
          action();
        }}
      >
        {label}
      </Button>
    );
  }

  return (
    <article className="pack-card">
      <div className="pack-top">
        <span className="pack-card-icon">
          <Layers3 size={25} aria-hidden="true" />
        </span>
        <Dialog
          open={!!dialog}
          onOpenChange={(open) => setDialog(open ? 'actions' : undefined)}
          title={dialog === 'preparation' ? 'Word readiness' : pack.name}
          className="pack-action-dialog"
          trigger={
            <IconButton
              className="pack-more"
              tooltip="More actions"
              aria-label={`More actions for ${pack.name}`}
            >
              <Ellipsis size={22} />
            </IconButton>
          }
        >
          {dialog === 'actions' && (
            <div className="pack-menu">
              {(learningActions.length > 0 || members.length > 0) && (
                <div role="group" aria-label="Learning actions">
                  {learningActions.map(({ label, run }) => menuButton(label, run))}
                  {members.length > 0 && (
                    <ButtonLink
                      variant="ghost"
                      to={`/practice?pack=${encodeURIComponent(pack.id)}`}
                      onClick={() => setDialog(undefined)}
                    >
                      Custom practice
                    </ButtonLink>
                  )}
                </div>
              )}
              <div role="group" aria-label="Pack management">
                {menuButton('Add word', add)}
                {menuButton('Move to folder', move)}
                {menuButton('Export pack', download)}
                {menuButton('Edit pack', edit)}
                {menuButton('Delete pack', remove, true)}
              </div>
            </div>
          )}
          {dialog === 'preparation' && <WordPreparation progress={preparation} />}
        </Dialog>
      </div>
      <div className="pack-title">
        {standalone ? <h1>{pack.name}</h1> : <h2>{pack.name}</h2>}
        <p className="muted">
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
          <div className="pack-stage-heading">
            <strong>Exam passed</strong>
            {latestExam && <span>{examSummary(latestExam.result)}</span>}
          </div>
          {stage.next === 'resume' && <p className="muted">{stage.label}</p>}
        </div>
      ) : (
        <div
          className="pack-stage"
          data-tone={stage.next === 'exam' || stage.next === 'exam-review' ? 'success' : undefined}
        >
          {(!stage.nextGroupUnlock || stage.active) && (
            <div className="pack-stage-heading">
              <strong>{stage.label}</strong>
              {!stage.nextGroupUnlock && stage.percent !== undefined && (
                <span>{preparationPercent(stage.percent)}</span>
              )}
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
              {officialExamStatus(latestExam.result)}
            </p>
          ) : (
            stage.detail && <p className="muted">{stage.detail}</p>
          )}
        </div>
      )}
      <div className="pack-card-actions">
        <div className="pack-main-actions">
          <Button
            disabled={busy}
            onClick={
              stage.next === 'empty' ? add : () => continueLearning(stage.next, stage.active)
            }
          >
            <PrimaryIcon size={16} aria-hidden="true" /> {stage.action}
          </Button>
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
            <span className="pack-action-count" aria-hidden="true">
              ({difficultCount})
            </span>
          </Button>
          <ButtonLink variant="ghost" to={`/packs/${pack.id}/overview`}>
            Overview <ChevronRight size={15} aria-hidden="true" />
          </ButtonLink>
        </div>
      </div>
    </article>
  );
}
