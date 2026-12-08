import { continuePack } from '../guided/continuePack';
import { PackCard } from './PackCard';
import { addStudyTime } from '../study/ledger';
import { recentPacks, sessionHref } from '../guided/activity';
import { openQuickCapture } from '../capture/QuickCapture';
import { PackImportDialog } from '../transfer/PackImportDialog';
import { exportPack, exportExclusionList } from '../transfer/packFormat';
import { deleteFolder, movePack, saveFolder } from '../db/folders';
import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Plus, Pencil, Trash2, Download, FolderPlus, Folder, ChevronRight } from 'lucide-react';
import { useApp, useAttemptHistory } from '../app/context';
import { Button, Dialog, Field, Empty, IconButton } from '../components/ui';
import { useConfirm } from '../components/ConfirmDialog';
import { db, deletePack } from '../db/database';
import { packSchema, uid, type Pack, type PackFolder } from '../domain/models';
import { usePackLaunch } from '../guided/PackLaunch';
import { FolderOptions } from '../components/FolderOptions';
import { folderHref, folderSummaries, rememberPacks, unfiledName } from './packFolders';

export function PacksPage({ insideFolder = false }: { insideFolder?: boolean }) {
  const { packs, words, sessions, run, notify } = useApp();
  const [confirm, confirmation] = useConfirm();
  const journeys = useLiveQuery(() => db.packLearning.toArray(), []) ?? [];
  const { busy, launchPack, conflictDialog } = usePackLaunch();
  const { packId, folderId } = useParams();
  const { attempts } = useAttemptHistory(insideFolder && !packId);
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
  const timeByPack = useLiveQuery(async () => {
    const totals = new Map<string, number>();
    if (!overview) {
      await db.studyTime
        .where('packId')
        .above('')
        .each(({ packId, durationMs }) => {
          if (packId) addStudyTime(totals, packId, durationMs);
        });
    }
    return totals;
  }, [overview]);
  const query = (search.pathname === pathname ? search.value : '').trim().toLocaleLowerCase();
  const searchField = (label: string) => (
    <input
      type="search"
      aria-label={label}
      placeholder={label + '…'}
      value={search.pathname === pathname ? search.value : ''}
      onChange={(event) => setSearch({ pathname, value: event.target.value })}
    />
  );
  const importing = params.has('import');
  const [edit, setEdit] = useState<Pack | 'new' | null>(null);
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
      {!directPack && (
        <div className="page-heading heading-actions packs-heading">
          <h1>{overview ? 'Packs' : insideFolder ? title : 'Pack unavailable'}</h1>
          {overview && (
            <Button onClick={() => setFolderEditor('new')}>
              <FolderPlus size={16} /> New folder
            </Button>
          )}
          {insideFolder && (
            <div className="pack-primary-actions">
              <Button onClick={() => setEdit('new')}>
                <Plus size={17} /> New pack
              </Button>
              <Button variant="secondary" onClick={() => setParams({ import: 'pack' })}>
                Import pack
              </Button>
            </div>
          )}
        </div>
      )}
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
                      <span className="pack-card-icon">
                        <Folder size={27} aria-hidden="true" />
                      </span>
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
                            onClick={() =>
                              void confirm({
                                title: `Delete folder “${item.name}”?`,
                                message: 'Its packs will move to Unfiled packs.',
                                confirmLabel: 'Delete folder',
                                destructive: true,
                                action: () => run(() => deleteFolder(item.id)),
                              })
                            }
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
        <div className={packId ? 'packs-grid single-pack' : 'packs-grid'}>
          {visiblePacks.map((pack) => (
            <PackCard
              key={pack.id}
              pack={pack}
              journey={journeys.find((journey) => journey.packId === pack.id)}
              studyTime={timeByPack?.get(pack.id)}
              busy={busy}
              standalone={!!packId}
              launch={(operation) =>
                launchPack(pack.id, true, async () => sessionHref(await operation()))
              }
              continueLearning={(ordinary) =>
                launchPack(pack.id, ordinary, () => continuePack(pack.id))
              }
              add={() => openQuickCapture(pack.id)}
              move={() => setMoving(pack.id)}
              edit={() => setEdit(pack)}
              download={() =>
                void run(async () => {
                  const warning = await exportPack(pack);
                  if (warning) notify(warning);
                })
              }
              remove={() =>
                void confirm({
                  title: `Delete pack “${pack.name}”?`,
                  message: 'Its vocabulary and practice history will be kept.',
                  confirmLabel: 'Delete pack',
                  destructive: true,
                  action: () => run(() => deletePack(pack.id)),
                })
              }
            />
          ))}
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
      {conflictDialog}
      <Dialog
        open={!!edit}
        onOpenChange={() => setEdit(null)}
        title={edit === 'new' ? 'New pack' : 'Edit pack'}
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
        title={folderEditor === 'new' ? 'New folder' : 'Rename folder'}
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
      {confirmation}
    </>
  );
}
