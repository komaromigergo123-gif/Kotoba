import { PackProgress } from '../progression/PackProgress';
import { recentPacks, packSessionId, sessionHref } from '../guided/activity';
import { currentGroup, recoverLearning } from '../guided/lifecycle';
import { openQuickCapture } from '../capture/QuickCapture';
import { GeneratePack } from '../generation/GeneratePack';
import { PackImportDialog } from '../transfer/PackImportDialog';
import { PackCatalogue } from '../transfer/PackCatalogue';
import { exportPack, exportExclusionList } from '../transfer/packFormat';
import type { PackPreview } from '../transfer/packImport';
import { deleteFolder, movePack, saveFolder } from '../db/folders';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Layers3, Plus, Pencil, Trash2, Play, Download, FolderPlus } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Dialog, Field, Empty } from '../components/ui';
import { db, deletePack } from '../db/database';
import { packSchema, uid, type Pack, type PackFolder, type Session } from '../domain/models';
import { finishSession } from '../practice/engine';
import { orderedMembers } from '../guided/policy';
import { learningProgress, startLearning } from '../guided/service';
export function PacksPage() {
  const { packs, words, examples, attempts, attemptsBySession, sessions, settings, run } = useApp();
  const journeys = useLiveQuery(() => db.packLearning.toArray(), []) ?? [];
  const [conflict, setConflict] = useState<() => Promise<Session>>();
  const { packId } = useParams();
  const [params, setParams] = useSearchParams();
  const folders = useLiveQuery(() => db.folders.toArray(), []) ?? [];
  const [folder, setFolder] = useState('');
  const [search, setSearch] = useState('');
  const [folderEditor, setFolderEditor] = useState<PackFolder | 'new'>();
  const [catalogue, setCatalogue] = useState(false);
  const [packPreview, setPackPreview] = useState<PackPreview>();
  const selectedFolder = folders.find((item) => item.id === folder);
  const query = search.trim().toLocaleLowerCase();
  const importing = params.has('import') || !!packPreview;
  const interrupted = sessions.find((s) => s.status === 'active' && !s.guided);
  const [busyPack, setBusyPack] = useState<string>();
  const [edit, setEdit] = useState<Pack | 'new' | null>(null);
  const navigate = useNavigate();
  const visiblePacks = packId
    ? packs.filter((pack) => pack.id === packId)
    : recentPacks(packs, sessions, attempts).filter((pack) =>
        query
          ? pack.name.toLocaleLowerCase().includes(query)
          : folder === 'root'
            ? !pack.folderId
            : !selectedFolder || pack.folderId === selectedFolder.id,
      );
  return (
    <>
      <div className="page-heading heading-actions">
        <div>
          <h1>{packId ? (visiblePacks[0]?.name ?? 'Pack unavailable') : 'Vocabulary packs'}</h1>
        </div>
        {packId ? (
          <Link to="/packs">All packs</Link>
        ) : (
          <>
            <GeneratePack />
            <Button variant="secondary" onClick={() => setParams({ import: 'pack' })}>
              Import pack
            </Button>
            <Button variant="secondary" onClick={() => setCatalogue(true)}>
              Downloadable packs
            </Button>
            <Button onClick={() => setEdit('new')}>
              <Plus size={17} />
              Create pack
            </Button>
          </>
        )}
      </div>
      {!packId && (
        <div className="toolbar pack-organization">
          <Field label="Search packs">
            <input value={search} onChange={(event) => setSearch(event.target.value)} />
          </Field>
          <Field label="Folder">
            <select
              value={selectedFolder?.id ?? (folder === 'root' ? 'root' : '')}
              onChange={(event) => {
                setFolder(event.target.value);
                setSearch('');
              }}
            >
              <option value="">All packs</option>
              <option value="root">Unfiled packs</option>
              {[...folders]
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
            </select>
          </Field>
          <Button variant="secondary" onClick={() => setFolderEditor('new')}>
            <FolderPlus size={16} /> New folder
          </Button>
          {selectedFolder && (
            <>
              <Button variant="ghost" onClick={() => setFolderEditor(selectedFolder)}>
                Rename folder
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  if (
                    confirm(
                      `Delete folder “${selectedFolder.name}”? Its packs will move to Unfiled packs.`,
                    )
                  )
                    void run(async () => {
                      await deleteFolder(selectedFolder.id);
                      setFolder('');
                    });
                }}
              >
                Delete folder
              </Button>
            </>
          )}
          <Button variant="ghost" onClick={() => run(exportExclusionList)}>
            Export vocabulary exclusion list
          </Button>
        </div>
      )}
      {visiblePacks.length ? (
        <div className="packs-grid">
          {visiblePacks.map((p) => {
            const members = orderedMembers(words, p.id, p.wordOrder);
            const learning = recoverLearning(
              journeys.find((l) => l.packId === p.id),
              members,
              sessions,
            );
            const progress = learningProgress(learning, members, attempts, attemptsBySession);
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
                    <button
                      aria-label={`Export ${p.name} as Kotoba pack`}
                      onClick={() => run(() => exportPack(p))}
                    >
                      <Download size={16} />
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
                {p.folderId && (
                  <span className="muted">
                    {folders.find((item) => item.id === p.folderId)?.name}
                  </span>
                )}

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
                  examples={examples}
                  sessions={sessions}
                  config={settings.config}
                  introduced={progress.introduced === members.length}
                  launch={(operation) => {
                    if (interrupted && packSessionId(interrupted) !== p.id) {
                      setConflict(() => operation);
                      return;
                    }
                    setBusyPack(p.id);
                    void run(async () => {
                      const session = await operation();
                      navigate(sessionHref(session));
                    }).finally(() => setBusyPack(undefined));
                  }}
                />
                <Button
                  hidden={
                    progress.introduced === members.length && members.length > 0 && !activeSession
                  }
                  disabled={!members.length || busyPack === p.id}
                  onClick={() => {
                    setBusyPack(p.id);
                    void run(async () => {
                      await startLearning(p.id, currentGroup(learning)?.phase === 'complete');
                      navigate(`/packs/${p.id}/learn`);
                    }).finally(() => setBusyPack(undefined));
                  }}
                >
                  {activeSession
                    ? 'Resume guided learning'
                    : progress.introduced
                      ? 'Continue introduction'
                      : 'Start learning'}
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
        <Empty title={packs.length ? 'No matching packs' : 'No vocabulary packs'}>
          {!packs.length && <p>Create or import a pack to get started.</p>}
        </Empty>
      )}
      <Dialog
        open={!!conflict && !!interrupted}
        onOpenChange={() => setConflict(undefined)}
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
          <Button onClick={() => navigate(sessionHref(interrupted!))}>
            Resume interrupted practice
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              if (
                !interrupted ||
                !conflict ||
                !confirm(
                  'Finish the interrupted practice and start this pack? Submitted answers remain in history.',
                )
              )
                return;
              void run(async () => {
                await finishSession(interrupted.id);
                const next = await conflict();
                setConflict(undefined);
                navigate(sessionHref(next));
              });
            }}
          >
            Finish interrupted practice & start pack
          </Button>
          <Button variant="ghost" onClick={() => setConflict(undefined)}>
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
                const fields = packSchema.pick({ name: true, description: true }).parse({
                  name: String(f.get('name')),
                  description: String(f.get('description')),
                });
                const id = edit === 'new' ? uid() : edit.id;
                await db.transaction('rw', [db.packs, db.folders], async () => {
                  if (edit === 'new') await db.packs.add({ id, ...fields, starter: false });
                  else if (!(await db.packs.update(id, fields)))
                    throw new Error('This pack was removed.');
                  await movePack(id, String(f.get('folder') || '') || undefined);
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
            <Field label="Pack folder">
              <select
                name="folder"
                defaultValue={edit === 'new' ? (selectedFolder?.id ?? '') : (edit.folderId ?? '')}
              >
                <option value="">Unfiled packs</option>
                {folders.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </Field>
            <p className="muted">
              Assign words from Vocabulary using the bulk pack action or the word editor.
            </p>
            <Button type="submit">Save pack</Button>
          </form>
        )}
      </Dialog>
      <Dialog
        open={!!folderEditor}
        onOpenChange={() => setFolderEditor(undefined)}
        title={folderEditor === 'new' ? 'Create folder' : 'Rename folder'}
      >
        {folderEditor && (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              const name = String(new FormData(event.currentTarget).get('name'));
              void run(async () => {
                await saveFolder(name, folderEditor === 'new' ? undefined : folderEditor.id);
                setFolderEditor(undefined);
              });
            }}
          >
            <Field label="Folder name">
              <input
                name="name"
                required
                defaultValue={folderEditor === 'new' ? '' : folderEditor.name}
              />
            </Field>
            <Button type="submit">Save folder</Button>
          </form>
        )}
      </Dialog>
      {catalogue && (
        <PackCatalogue
          onClose={() => setCatalogue(false)}
          onPreview={(preview) => {
            setCatalogue(false);
            setPackPreview(preview);
          }}
        />
      )}
      {importing && (
        <PackImportDialog
          initial={packPreview}
          onClose={() => {
            setParams({});
            setPackPreview(undefined);
          }}
        />
      )}
    </>
  );
}
