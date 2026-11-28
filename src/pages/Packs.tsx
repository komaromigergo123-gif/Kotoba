import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Layers3, Plus, Pencil, Trash2, Play } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Dialog, Field, Empty } from '../components/ui';
import { db, deletePack } from '../db/database';
import { uid, type Pack } from '../domain/models';
import { percent, rate, objectiveEvidence } from '../analytics/metrics';
import { startSession } from '../practice/engine';
import { LearningPreferences } from '../guided/GuidedLearning';
import { learningAction, orderedMembers } from '../guided/policy';
import { learningProgress, startLearning } from '../guided/service';
export function PacksPage() {
  const { packs, words, attempts, attemptsBySession, sessions, settings, run } = useApp();
  const journeys = useLiveQuery(() => db.packLearning.toArray(), []) ?? [];
  const [busyPack, setBusyPack] = useState<string>();
  const [edit, setEdit] = useState<Pack | 'new' | null>(null);
  const navigate = useNavigate();
  return (
    <>
      <div className="page-heading heading-actions">
        <div>
          <div className="eyebrow">COLLECTIONS WITH A LITTLE CHARACTER</div>
          <h1>Vocabulary packs</h1>
          <p>Organize your interests. A word can feel at home in more than one pack.</p>
        </div>
        <Button onClick={() => setEdit('new')}>
          <Plus size={17} />
          Create pack
        </Button>
      </div>
      {packs.length ? (
        <div className="packs-grid">
          {packs.map((p) => {
            const members = orderedMembers(words, p.id, p.wordOrder);
            const learning = journeys.find((l) => l.packId === p.id);
            const progress = learningProgress(learning, members, attempts, attemptsBySession);
            const action = learningAction(learning, members, attempts, attemptsBySession);
            const ids = new Set(members.map((w) => w.id));
            const group = learning?.groups.at(-1);
            const activeSession =
              group &&
              sessions.find((s) => s.status === 'active' && s.guided?.groupId === group.id);
            const a = attempts.filter((a) => ids.has(a.vocabularyId));
            return (
              <section className="panel pack-card" key={p.id}>
                <div className="pack-top">
                  <Layers3 size={25} />
                  <div className="row-actions">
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
                <p>{p.description || 'A collection of words worth knowing.'}</p>
                <div className="pack-words" lang="ja">
                  {members.slice(0, 4).map((w) => (
                    <span key={w.id}>{w.japanese}</span>
                  ))}
                </div>
                <div className="pack-stats">
                  <span>{members.length} words</span>
                  <span>
                    {percent(rate(a))} · {objectiveEvidence(a).length} eligible checks / {a.length}{' '}
                    attempts
                  </span>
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
                    {progress.completed} completed the practice workflow · {progress.remaining} to
                    introduce
                  </span>
                  {learning?.groups.length ? (
                    <span className="muted">
                      {learning.groups.filter((g) => g.phase === 'complete').length} groups
                      completed ·{' '}
                      {learning.groups.at(-1)?.phase === 'complete'
                        ? 'Ready for your next step'
                        : `Currently learning group ${learning.groups.length}`}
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
                <Button
                  disabled={!members.length || busyPack === p.id}
                  onClick={() => {
                    setBusyPack(p.id);
                    void run(async () => {
                      if (action === 'Practice this pack') {
                        await startSession({
                          ...settings.config,
                          packIds: [p.id],
                          wordIds: undefined,
                          weakSkill: undefined,
                        });
                        navigate('/practice');
                      } else {
                        await startLearning(p.id, learning?.groups.at(-1)?.phase === 'complete');
                        navigate(`/packs/${p.id}/learn`);
                      }
                    }).finally(() => setBusyPack(undefined));
                  }}
                >
                  {action}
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
                  <Button variant="ghost" onClick={() => navigate(`/packs/${p.id}/learn`)}>
                    Learning overview
                  </Button>
                ) : null}
                <LearningPreferences packId={p.id} preferences={learning?.preferences} />
              </section>
            );
          })}
        </div>
      ) : (
        <Empty title="Make your first collection">
          <p>Create a pack for a game, a project, or wherever your curiosity goes.</p>
        </Empty>
      )}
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
