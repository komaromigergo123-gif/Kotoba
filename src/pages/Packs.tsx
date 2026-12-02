import { PackProgress } from '../progression/PackProgress';
import { recentPacks, packSessionId, sessionHref } from '../guided/activity';
import { currentGroup, recoverLearning } from '../guided/lifecycle';
import { openQuickCapture } from '../capture/QuickCapture';
import { PackImportDialog } from '../transfer/PackImportDialog';
import { exportPack, exportExclusionList } from '../transfer/packFormat';
import { deleteFolder, movePack, saveFolder } from '../db/folders';
import { useEffect, useMemo, useState } from 'react';
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Layers3,
  Plus,
  Pencil,
  Trash2,
  Play,
  Download,
  FolderPlus,
  Folder,
  FolderInput,
  ChevronRight,
} from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Dialog, Field, Empty, IconButton } from '../components/ui';
import { db, deletePack } from '../db/database';
import { packSchema, uid, type Pack, type PackFolder, type Session } from '../domain/models';
import { finishSession } from '../practice/engine';
import { orderedMembers } from '../guided/policy';
import { learningProgress, startLearning } from '../guided/service';
import { FolderOptions } from '../components/FolderOptions';
import { folderHref, folderSummaries, rememberPacks, unfiledName } from './packFolders';

export function PacksPage({ insideFolder = false }: { insideFolder?: boolean }) {
  const { packs, words, examples, attempts, attemptsBySession, sessions, settings, run } = useApp();
  const journeys = useLiveQuery(() => db.packLearning.toArray(), []) ?? [];
  const [conflict, setConflict] = useState<() => Promise<Session>>();
  const { packId, folderId } = useParams();
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const folderRows = useLiveQuery(() => db.folders.toArray(), []);
  const folders = useMemo(() => folderRows ?? [], [folderRows]);
  const [search, setSearch] = useState({ pathname, value: '' });
  const [folderEditor, setFolderEditor] = useState<PackFolder | 'new'>();
  const [moving, setMoving] = useState<string>();
  const folder = folders.find((item) => item.id === folderId);
  const title = folder?.name ?? unfiledName;
  const directPack = packs.find((pack) => pack.id === packId);
  const overview = !packId && !insideFolder;
  const query = (search.pathname === pathname ? search.value : '').trim().toLocaleLowerCase();
  const searchField = (label: string) => (
    <Field label={label}>
      <input
        type="search"
        value={search.pathname === pathname ? search.value : ''}
        onChange={(event) => setSearch({ pathname, value: event.target.value })}
      />
    </Field>
  );
  const importing = params.has('import');
  const interrupted = sessions.find((s) => s.status === 'active' && !s.guided);
  const [busyPack, setBusyPack] = useState<string>();
  const [edit, setEdit] = useState<Pack | 'new' | null>(null);
  const navigate = useNavigate();
  const directFolder = folders.find((item) => item.id === directPack?.folderId);
  const summaries = useMemo(
    () => (overview ? folderSummaries(folders, packs, words) : undefined),
    [overview, folders, packs, words],
  );
  const movingPack = packs.find((pack) => pack.id === moving);
  useEffect(() => {
    setSearch({ pathname, value: '' });
  }, [pathname]);
  useEffect(() => {
    if (overview) rememberPacks('/packs');
    else if (folderRows && (directPack || insideFolder))
      rememberPacks(
        insideFolder && folderId && !folder
          ? '/packs'
          : folderHref(directPack ? directFolder?.id : folder?.id),
      );
  }, [overview, folderRows, directPack, insideFolder, folderId, folder, directFolder]);
  if (!folderRows) return <p>Opening packs…</p>;
  if (insideFolder && folderId && !folder) return <Navigate to="/packs" replace />;
  const visiblePacks = packId
    ? directPack
      ? [directPack]
      : []
    : insideFolder
      ? recentPacks(packs, sessions, attempts).filter(
          (pack) =>
            (folder
              ? pack.folderId === folder.id
              : !folders.some((item) => item.id === pack.folderId)) &&
            pack.name.toLocaleLowerCase().includes(query),
        )
      : [];
  const visibleFolders = overview
    ? [...folders]
        .sort((a, b) => a.name.localeCompare(b.name))
        .concat({ id: '', name: unfiledName })
        .filter((item) => item.name.toLocaleLowerCase().includes(query))
    : [];
  return (
    <>
      {!overview && (
        <nav className="folder-breadcrumb" aria-label="Breadcrumb">
          <Link to="/packs">Folders</Link>
          <ChevronRight size={14} aria-hidden="true" />
          {packId && directPack ? (
            <Link to={folderHref(directFolder?.id)}>{directFolder?.name ?? unfiledName}</Link>
          ) : (
            <span aria-current="page">{insideFolder ? title : 'Pack unavailable'}</span>
          )}
        </nav>
      )}
      <div className="page-heading heading-actions packs-heading">
        <h1>
          {overview ? 'Packs' : insideFolder ? title : (directPack?.name ?? 'Pack unavailable')}
        </h1>
        {overview && (
          <Button onClick={() => setFolderEditor('new')}>
            <FolderPlus size={16} /> New folder
          </Button>
        )}
        {insideFolder && (
          <div className="pack-primary-actions">
            <Button onClick={() => setEdit('new')}>
              <Plus size={17} /> Create pack
            </Button>
            <Button variant="secondary" onClick={() => setParams({ import: 'pack' })}>
              Import pack
            </Button>
          </div>
        )}
      </div>
      {overview && (
        <>
          <div className="packs-search">{searchField('Search folders')}</div>
          {visibleFolders.length ? (
            <div className="folder-grid">
              {visibleFolders.map((item) => {
                const { packs: total, words } = summaries!.get(item.id || undefined)!;
                return (
                  <section className="folder-card" key={item.id}>
                    <div className="folder-card-top">
                      <Folder size={22} className="folder-icon" aria-hidden="true" />
                      {item.id && (
                        <div className="row-actions">
                          <IconButton
                            tooltip="Rename folder"
                            aria-label={`Rename folder ${item.name}`}
                            onClick={() => setFolderEditor(item)}
                          >
                            <Pencil size={16} />
                          </IconButton>
                          <IconButton
                            tooltip="Delete folder"
                            aria-label={`Delete folder ${item.name}`}
                            onClick={() => {
                              if (
                                confirm(
                                  `Delete folder “${item.name}”? Its packs will move to Unfiled packs.`,
                                )
                              )
                                void run(() => deleteFolder(item.id));
                            }}
                          >
                            <Trash2 size={16} />
                          </IconButton>
                        </div>
                      )}
                    </div>
                    <h2>
                      <Link to={folderHref(item.id)}>{item.name}</Link>
                    </h2>
                    <p className="muted">
                      {total} {total === 1 ? 'pack' : 'packs'} · {words.size}{' '}
                      {words.size === 1 ? 'word' : 'words'}
                    </p>
                    <div className="folder-open" aria-hidden="true">
                      Open folder <ChevronRight size={16} />
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            <Empty title="No matching folders" />
          )}
          <Button
            className="pack-exclusion-export"
            variant="ghost"
            onClick={() => run(exportExclusionList)}
          >
            <Download size={16} /> Export vocabulary exclusion list
          </Button>
        </>
      )}
      {insideFolder && <div className="packs-search">{searchField('Search packs')}</div>}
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
                    <IconButton
                      tooltip="Add word"
                      aria-label={`Quick add to ${p.name}`}
                      onClick={() => openQuickCapture(p.id)}
                    >
                      <Plus size={16} />
                    </IconButton>
                    <IconButton
                      tooltip="Move to folder"
                      aria-label={`Move ${p.name} to folder`}
                      onClick={() => setMoving(p.id)}
                    >
                      <FolderInput size={16} />
                    </IconButton>
                    <IconButton
                      tooltip="Export pack"
                      aria-label={`Export ${p.name} as Kotoba pack`}
                      onClick={() => run(() => exportPack(p))}
                    >
                      <Download size={16} />
                    </IconButton>
                    <IconButton
                      tooltip="Edit pack"
                      aria-label={`Edit ${p.name}`}
                      onClick={() => setEdit(p)}
                    >
                      <Pencil size={16} />
                    </IconButton>
                    <IconButton
                      tooltip="Delete pack"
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
                    </IconButton>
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
      ) : overview ? null : (
        <Empty title={query ? 'No matching packs' : 'No packs in this folder'} />
      )}
      <Dialog title="Move to folder" open={!!movingPack} onOpenChange={() => setMoving(undefined)}>
        {movingPack && (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              const destination =
                String(new FormData(event.currentTarget).get('folder') || '') || undefined;
              void run(async () => {
                await movePack(movingPack.id, destination);
                setMoving(undefined);
              });
            }}
          >
            <p className="muted">
              {movingPack.name} ·{' '}
              {folders.find((item) => item.id === movingPack.folderId)?.name ?? unfiledName}
            </p>
            <Field label="Destination folder">
              <select name="folder" defaultValue={movingPack.folderId ?? ''}>
                <FolderOptions folders={folders} />
              </select>
            </Field>
            <Button type="submit">Move pack</Button>
          </form>
        )}
      </Dialog>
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
                await db.transaction('rw', db.tables, async () => {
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
                defaultValue={edit === 'new' ? (folder?.id ?? '') : (edit.folderId ?? '')}
              >
                <FolderOptions folders={folders} />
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
      {importing && (
        <PackImportDialog
          defaultFolderId={folder?.id}
          onClose={() => setParams({}, { replace: true })}
        />
      )}
    </>
  );
}
