import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Layers3, Plus, Pencil, Trash2, Play } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Dialog, Field, Empty } from '../components/ui';
import { db, deletePack } from '../db/database';
import { uid, type Pack } from '../domain/models';
import { percent, rate, objectiveEvidence } from '../analytics/metrics';
import { startSession } from '../practice/engine';
import { Familiarization } from '../practice/Familiarization';
import type { Word } from '../domain/models';
export function PacksPage() {
  const { packs, words, attempts, settings, run } = useApp();
  const [familiarizing, setFamiliarizing] = useState<Word[] | null>(null);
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
            const members = words.filter((w) => w.packIds.includes(p.id) && !w.archived);
            const ids = new Set(members.map((w) => w.id));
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
                <Button
                  variant="secondary"
                  disabled={!members.length}
                  onClick={() =>
                    run(async () => {
                      await startSession({
                        ...settings.config,
                        packIds: [p.id],
                        wordIds: undefined,
                        weakSkill: undefined,
                      });
                      navigate('/practice');
                    })
                  }
                >
                  <Play size={15} />
                  Practice this pack
                </Button>
                <Button
                  variant="ghost"
                  disabled={!members.length}
                  onClick={() => setFamiliarizing(members)}
                >
                  Quick familiarization
                </Button>
              </section>
            );
          })}
        </div>
      ) : (
        <Empty title="Make your first collection">
          <p>Create a pack for a game, a project, or wherever your curiosity goes.</p>
        </Empty>
      )}
      {familiarizing && (
        <Familiarization words={familiarizing} onClose={() => setFamiliarizing(null)} />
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
