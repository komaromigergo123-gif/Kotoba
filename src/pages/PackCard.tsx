import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, Ellipsis, Layers3, Play, Plus } from 'lucide-react';
import { useApp } from '../app/context';
import { effectiveDifficulty } from '../analytics/metrics';
import { Button, Dialog, IconButton } from '../components/ui';
import type { Pack, Session } from '../domain/models';
import { packSessionId } from '../guided/activity';
import { currentGroup, recoverLearning } from '../guided/lifecycle';
import type { PackLearning } from '../guided/models';
import { orderedMembers } from '../guided/policy';
import { learningProgress, startLearning } from '../guided/service';
import { startSession } from '../practice/engine';
import { ExamHistory, packExamHistory, WordPreparation } from '../progression/PackProgress';
import {
  finalExamConfig,
  packExamUnlocked,
  packPracticeConfig,
  packPreparation,
  preparationConfig,
} from '../progression/policy';
import { formatStudyTime } from '../study/ledger';

type Action = { label: string; run: () => void };
type Stage = {
  label: string;
  detail?: string;
  percentage?: number;
  tone?: 'success';
  primary: Action;
};

export function PackCard({
  pack,
  journey,
  studyTime,
  busy,
  standalone,
  launch,
  launchGuided,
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
  launch: (operation: () => Promise<Session>) => void;
  launchGuided: (operation: () => Promise<unknown>) => void;
  add: () => void;
  move: () => void;
  edit: () => void;
  download: () => void;
  remove: () => void;
}) {
  const { words, examples, sessions, attemptsByWord, attemptsBySession, metrics, settings } =
    useApp();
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
  const learning = useMemo(
    () => recoverLearning(journey, members, sessions),
    [journey, members, sessions],
  );
  const group = currentGroup(learning);
  const intro = learningProgress(learning, members, evidence, attemptsBySession);
  const introduced = intro.introduced === members.length && members.length > 0;
  const [dialog, setDialog] = useState<'actions' | 'preparation' | 'history'>();
  const showPreparation = introduced || dialog === 'preparation';
  const progress = useMemo(
    () => (showPreparation ? packPreparation(members, evidence, authored) : undefined),
    [showPreparation, members, evidence, authored],
  );
  const exams = useMemo(
    () => packExamHistory(pack.id, members, sessions, attemptsBySession),
    [pack.id, members, sessions, attemptsBySession],
  );
  const unlocked = packExamUnlocked(
    pack.id,
    members,
    evidence,
    sessions,
    introduced,
    progress?.ready ?? 0,
  );
  const interrupted = sessions.find(
    (session) =>
      session.status === 'active' && !session.guided && packSessionId(session) === pack.id,
  );
  const guided =
    group &&
    (group.phase !== 'complete' ||
      sessions.some(
        (session) => session.status === 'active' && session.guided?.groupId === group.id,
      ));
  const difficult = members.some((word) => effectiveDifficulty(word, metrics.get(word.id)));
  const practice: Action = {
    label: 'Continue practice',
    run: () =>
      launch(() =>
        startSession(
          unlocked
            ? packPracticeConfig(settings.config, pack.id, false)
            : preparationConfig(settings.config, pack.id, members, evidence, authored),
        ),
      ),
  };
  const exam: Action = {
    label: exams.completed.length ? 'Retake exam' : 'Take exam',
    run: () =>
      launch(() =>
        startSession(finalExamConfig(settings.config, pack.id, members), false, {
          packId: pack.id,
          contents: exams.contents,
        }),
      ),
  };
  const introduction: Action = {
    label: group ? 'Resume learning' : 'Start learning',
    run: () => launchGuided(() => startLearning(pack.id, group?.phase === 'complete')),
  };
  let stage: Stage;
  if (interrupted) {
    const isExam = !!interrupted.config.mode && interrupted.config.mode !== 'practice';
    stage = {
      label: isExam ? 'Exam in progress' : 'Practice in progress',
      primary: {
        label: isExam ? 'Resume exam' : 'Resume practice',
        run: () => launch(async () => interrupted),
      },
    };
  } else if (members.length > 0 && (guided || !introduced)) {
    const started = !!group || !!intro.introduced;
    stage = {
      label: started ? 'Introduction' : 'Not started',
      percentage: started ? (intro.introduced / members.length) * 100 : undefined,
      detail: started ? `${intro.introduced} of ${members.length} words introduced` : undefined,
      primary: introduction,
    };
  } else if (!members.length) {
    stage = { label: 'Not started', primary: { label: 'Add word', run: add } };
  } else if (exams.learned && unlocked) {
    const best = exams.learnedResult;
    stage = {
      label: 'Learned',
      tone: 'success',
      detail: best
        ? `${best.currentFormat ? 'Exam' : 'Earlier exam'} · ${best.result.score.toFixed(1)}% · Grade ${best.result.grade}`
        : undefined,
      primary: practice,
    };
  } else if (unlocked) {
    stage = {
      label: 'Ready for exam',
      detail: progress?.ready === members.length ? `All ${members.length} words ready` : undefined,
      tone: 'success',
      primary: exam,
    };
  } else {
    stage = {
      label: 'Exam preparation',
      percentage: progress?.percent,
      detail: `${progress?.ready ?? 0} of ${members.length} words ready`,
      primary: practice,
    };
  }

  const learningActions: Action[] = [];
  if (members.length) {
    if (interrupted && (guided || !introduced)) learningActions.push(introduction);
    if (introduced && !interrupted && stage.primary !== practice) learningActions.push(practice);
    if (unlocked && !interrupted && stage.primary !== exam) learningActions.push(exam);
    if (introduced && !interrupted && difficult)
      learningActions.push({
        label: 'Practice difficult words',
        run: () => launch(() => startSession(packPracticeConfig(settings.config, pack.id, true))),
      });
    learningActions.push({ label: 'Word preparation', run: () => setDialog('preparation') });
  }
  if (exams.history.length)
    learningActions.push({ label: 'Final exam history', run: () => setDialog('history') });
  const PrimaryIcon = stage.primary.run === add ? Plus : Play;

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
          title={
            dialog === 'preparation'
              ? 'Word preparation'
              : dialog === 'history'
                ? 'Final exam history'
                : pack.name
          }
          className="pack-action-dialog"
          trigger={
            <IconButton
              className="icon-button pack-more"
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
                    <Link
                      className="btn btn-ghost"
                      to={`/practice?pack=${encodeURIComponent(pack.id)}`}
                      onClick={() => setDialog(undefined)}
                    >
                      Custom practice
                    </Link>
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
          {dialog === 'preparation' && progress && <WordPreparation progress={progress} />}
          {dialog === 'history' && <ExamHistory history={exams.history} />}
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
      <div className="pack-stage" data-tone={stage.tone}>
        <div className="pack-stage-heading">
          <strong>{stage.label}</strong>
          {stage.percentage !== undefined && <span>{Math.round(stage.percentage)}%</span>}
        </div>
        {stage.percentage !== undefined && (
          <progress aria-label={stage.label} max={100} value={stage.percentage} />
        )}
        {stage.detail && <p className="muted">{stage.detail}</p>}
      </div>
      <div className="pack-card-actions">
        <Button disabled={busy} onClick={stage.primary.run}>
          <PrimaryIcon size={16} aria-hidden="true" /> {stage.primary.label}
        </Button>
        <Link className="btn btn-ghost" to={`/packs/${pack.id}/overview`}>
          Overview <ChevronRight size={15} aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}
