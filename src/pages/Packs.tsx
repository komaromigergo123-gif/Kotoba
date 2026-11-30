import { PackProgress } from '../progression/PackProgress';
import { recentPacks } from '../guided/activity';
import { currentGroup, recoverLearning } from '../guided/lifecycle';
import { openQuickCapture } from '../capture/QuickCapture';
import { GeneratePack } from '../generation/GeneratePack';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Layers3, Plus, Pencil, Trash2, Play } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Dialog, Field, Empty } from '../components/ui';
import { db, deletePack } from '../db/database';
import { uid, type Pack } from '../domain/models';
import { finishSession, startSession } from '../practice/engine';
import { learningAction, orderedMembers } from '../guided/policy';
import { learningProgress, startLearning } from '../guided/service';
export function PacksPage() {
  const { packs, words, attempts, attemptsBySession, sessions, settings, run } = useApp();
  const journeys = useLiveQuery(() => db.packLearning.toArray(), []) ?? [];
  const [conflictPack, setConflictPack] = useState<string>();
  const interrupted = sessions.find((s) => s.status === 'active' && !s.guided);
  const [busyPack, setBusyPack] = useState<string>();
  const [edit, setEdit] = useState<Pack | 'new' | null>(null);
  const navigate = useNavigate();
  return (
    <>
      <div className="page-heading heading-actions">
        <div>
          <h1>Vocabulary packs</h1>
        </div>
        <GeneratePack />
        <Button onClick={() => setEdit('new')}>
          <Plus size={17} />
          Create pack
        </Button>
      </div>
      {packs.length ? (
        <div className="packs-grid">
          {recentPacks(packs, sessions, attempts).map((p) => {
            const members = orderedMembers(words, p.id, p.wordOrder);
            const learning = recoverLearning(
              journeys.find((l) => l.packId === p.id),
              members,
              sessions,
            );
            const progress = learningProgress(learning, members, attempts, attemptsBySession);
            const action = learningAction(learning, members, attempts, attemptsBySession);
            const ids = new Set(members.map((w) => w.id));
            const group = currentGroup(learning);
            const activeSession =
              group &&
              sessions.find(
                (s) =>
                  (s.status === 'active' || s.id === group.resumeSessionId) &&
                  s.guided?.groupId === group.id,
              );

            return (
              <section className="panel pack-card" key={p.id}>
                <div className="pack-top">
                  <Layers3 size={25} />
                  <div className="row-actions">
                    <button
                      aria-label={`Quick add to ${p.name}`}
                      onClick={() => openQuickCapture(p.id)}
                    >
                      <Plus size={16} />
                    </button>
                    <button aria-label={`Edit ${p.name}`} onClick={() => setEdit(p)}>
                      <Pencil size={16} />
                    </button>
                    <button
                      aria-label={`Delete ${p.name}`}
                      onClick={() => {
                        if (
                          confirm(
                            `Delete pack “${p.name}”? Its vocabulary and practice history will be kept.`,
                          )
                        )
                          void run(() => deletePack(p.id));
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
                {p.starter && <span className="eyebrow">STARTER COLLECTION</span>}
                <h2>{p.name}</h2>
                {p.description && <p>{p.description}</p>}

                <div className="pack-stats">
                  <span>{members.length} words</span>
                </div>
                <div className="stack pack-learning-progress">
                  <span>
                    {progress.introduced} / {members.length} words introduced
                  </span>
                  <div
                    className="progress-track"
                    role="progressbar"
                    aria-label={`${p.name} introduction coverage`}
                    aria-valuenow={progress.introduced}
                    aria-valuemin={0}
                    aria-valuemax={Math.max(1, members.length)}
                  >
                    <div
                      style={{
                        width: `${members.length ? (progress.introduced / members.length) * 100 : 0}%`,
                      }}
                    />
                  </div>
                  <span className="muted">
                    {progress.completed} finished practice · {progress.remaining} to introduce
                  </span>
                  {learning?.groups.length ? (
                    <span className="muted">
                      {learning.groups.filter((g) => g.phase === 'complete').length} groups
                      completed ·{' '}
                      {currentGroup(learning)?.phase === 'complete'
                        ? 'Group complete'
                        : `Currently learning group ${learning.groups.indexOf(group!) + 1}`}
                    </span>
                  ) : null}
                  {group && group.phase !== 'complete' && (
                    <span className="muted">
                      {activeSession
                        ? `${group.phase === 'check' ? 'Recall check' : 'Practice'} · ${activeSession.questions.slice(0, activeSession.index).reduce((n, q) => n + q.targets.length, 0) + activeSession.resolved.length} / ${activeSession.planned} questions`
                        : `Discovery · ${Object.keys(group.introduced).filter((id) => ids.has(id)).length} / ${group.wordIds.filter((id) => ids.has(id)).length} words`}
                    </span>
                  )}
                </div>
                <PackProgress
                  packId={p.id}
                  words={members}
                  attempts={attempts}
                  sessions={sessions}
                  config={settings.config}
                  introduced={progress.introduced === members.length}
                  launch={(operation) => {
                    setBusyPack(p.id);
                    void run(async () => {
                      const session = await operation();
                      navigate('/practice?session=' + encodeURIComponent(session.id));
                    }).finally(() => setBusyPack(undefined));
                  }}
                />
                <Button
                  hidden={progress.introduced === members.length && members.length > 0}
                  disabled={!members.length || busyPack === p.id}
                  onClick={() => {
                    setBusyPack(p.id);
                    void run(async () => {
                      if (action === 'Practice this pack') {
                        if (interrupted) {
                          if (
                            interrupted.config.packIds.length === 1 &&
                            interrupted.config.packIds[0] === p.id
                          )
                            navigate('/practice?session=' + encodeURIComponent(interrupted.id));
                          else setConflictPack(p.id);
                          return;
                        }
                        await startSession({
                          ...settings.config,
                          packIds: [p.id],
                          wordIds: undefined,
                          weakSkill: undefined,
                        });
                        navigate('/practice');
                      } else {
                        await startLearning(p.id, currentGroup(learning)?.phase === 'complete');
                        navigate(`/packs/${p.id}/learn`);
                      }
                    }).finally(() => setBusyPack(undefined));
                  }}
                >
                  {progress.introduced ? 'Continue introduction' : 'Start learning'}
                </Button>
                <Button
                  variant="ghost"
                  disabled={!members.length || busyPack === p.id}
                  onClick={() => navigate(`/practice?pack=${encodeURIComponent(p.id)}`)}
                >
                  <Play size={15} />
                  Custom practice
                </Button>
                {learning?.groups.length ? (
                  <Button variant="ghost" onClick={() => navigate(`/packs/${p.id}/overview`)}>
                    Learning overview
                  </Button>
                ) : null}
              </section>
            );
          })}
        </div>
      ) : (
        <Empty title="No vocabulary packs">
          <p>Create a pack, then add words from Vocabulary.</p>
        </Empty>
      )}
      <Dialog
        open={!!conflictPack && !!interrupted}
        onOpenChange={() => setConflictPack(undefined)}
        title="Interrupted practice"
      >
        <p>
          {interrupted?.config.mode === 'assessment'
            ? 'Assessment'
            : interrupted?.config.mode === 'exam'
              ? 'Exam'
              : 'Practice'}{' '}
          {'\u00b7'}{' '}
          {interrupted?.config.packIds
            .map((id) => packs.find((p) => p.id === id)?.name ?? 'Deleted pack')
            .join(', ') || 'Whole collection'}{' '}
          {'\u00b7'} {(interrupted?.index ?? 0) + 1} / {interrupted?.questions.length} questions.
          Submitted answers and progress are saved.
        </p>
        <div className="dialog-actions">
          <Button
            onClick={() => navigate('/practice?session=' + encodeURIComponent(interrupted!.id))}
          >
            Resume interrupted practice
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              if (
                !interrupted ||
                !conflictPack ||
                !confirm(
                  'Finish the interrupted practice and start this pack? Submitted answers remain in history.',
                )
              )
                return;
              void run(async () => {
                await finishSession(interrupted.id);
                const next = await startSession({
                  ...settings.config,
                  packIds: [conflictPack],
                  wordIds: undefined,
                  weakSkill: undefined,
                });
                setConflictPack(undefined);
                navigate('/practice?session=' + encodeURIComponent(next.id));
              });
            }}
          >
            Finish interrupted practice & start pack
          </Button>
          <Button variant="ghost" onClick={() => setConflictPack(undefined)}>
            Keep paused
          </Button>
        </div>
      </Dialog>
      <Dialog
        open={!!edit}
        onOpenChange={() => setEdit(null)}
        title={edit === 'new' ? 'Create a pack' : 'Edit pack'}
      >
        {edit && (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(async () => {
                await db.packs.put({
                  ...(edit === 'new' ? {} : edit),
                  id: edit === 'new' ? uid() : edit.id,
                  name: String(f.get('name')).trim(),
                  description: String(f.get('description')),
                  starter: edit === 'new' ? false : edit.starter,
                });
                setEdit(null);
              });
            }}
          >
            <Field label="Pack name">
              <input name="name" required defaultValue={edit === 'new' ? '' : edit.name} />
            </Field>
            <Field label="Description">
              <textarea name="description" defaultValue={edit === 'new' ? '' : edit.description} />
            </Field>
            <p className="muted">
              Assign words from Vocabulary using the bulk pack action or the word editor.
            </p>
            <Button type="submit">Save pack</Button>
          </form>
        )}
      </Dialog>
    </>
  );
}
