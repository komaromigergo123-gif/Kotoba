import { NextGroupUnlock } from '../guided/NextGroupUnlock';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, Ellipsis, Layers3, Play, Plus } from 'lucide-react';
import { useApp } from '../app/context';
import { effectiveDifficulty } from '../analytics/metrics';
import { Button, Dialog, IconButton } from '../components/ui';
import type { Pack, Session } from '../domain/models';
import type { PackLearning } from '../guided/models';
import { orderedMembers } from '../guided/policy';
import { startSession } from '../practice/engine';
import { ExamHistory, WordPreparation } from '../progression/PackProgress';
import { finalExamConfig, packPracticeConfig } from '../progression/policy';
import { packProgression, preparationPercent } from '../guided/progression';
import { formatStudyTime } from '../study/ledger';

type Action = { label: string; run: () => void };

export function PackCard({
  pack,
  journey,
  studyTime,
  busy,
  standalone,
  launch,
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
  launch: (operation: () => Promise<Session>) => void;
  continueLearning: (ordinary: boolean) => void;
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
  const stage = useMemo(
    () =>
      packProgression(pack.id, members, journey, sessions, evidence, authored, attemptsBySession),
    [pack.id, members, journey, sessions, evidence, authored, attemptsBySession],
  );
  const [dialog, setDialog] = useState<'actions' | 'preparation' | 'history'>();
  const { preparation, exams, unlocked } = stage;
  const difficult = members.some((word) => effectiveDifficulty(word, metrics.get(word.id)));
  const learningActions: Action[] = [];
  if (unlocked && stage.next === 'learned')
    learningActions.push({
      label: 'Retake exam',
      run: () =>
        launch(() =>
          startSession(finalExamConfig(settings.config, pack.id, members), false, {
            packId: pack.id,
            contents: exams.contents,
          }),
        ),
    });
  if (members.length && !stage.pending.length && !stage.active && difficult)
    learningActions.push({
      label: 'Practice difficult words',
      run: () =>
        launch(() =>
          startSession({
            ...packPracticeConfig(settings.config, pack.id, true),
            introducedOnly: true,
          }),
        ),
    });
  if (members.length)
    learningActions.push({ label: 'Word preparation', run: () => setDialog('preparation') });
  if (exams.history.length)
    learningActions.push({ label: 'Final exam history', run: () => setDialog('history') });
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
          {dialog === 'preparation' && <WordPreparation progress={preparation} />}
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
      <div
        className="pack-stage"
        data-tone={stage.next === 'learned' || stage.next === 'exam' ? 'success' : undefined}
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
        ) : (
          stage.detail && <p className="muted">{stage.detail}</p>
        )}
      </div>
      <div className="pack-card-actions">
        <Button
          disabled={busy}
          onClick={
            stage.next === 'empty'
              ? add
              : () =>
                  continueLearning(
                    ['group-practice', 'prepare', 'exam', 'learned'].includes(stage.next),
                  )
          }
        >
          <PrimaryIcon size={16} aria-hidden="true" /> {stage.action}
        </Button>
        <Link className="btn btn-ghost" to={`/packs/${pack.id}/overview`}>
          Overview <ChevronRight size={15} aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}
