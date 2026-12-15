import { PackCard } from './PackCard';
import { addStudyTime } from '../study/ledger';
import { recentPacks } from '../guided/activity';
import { PackImportDialog } from '../transfer/PackImportDialog';
import { deleteFolder, saveFolder } from '../db/folders';
import { usePackManagement } from './PackManagement';
import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Plus, Pencil, Trash2, FolderPlus, Folder, ChevronRight } from 'lucide-react';
import { useApp, useAttemptHistory } from '../app/context';
import { Button, Dialog, Field, Empty, IconButton } from '../components/ui';
import { useConfirm } from '../components/ConfirmDialog';
import { db } from '../db/database';
import type { PackFolder } from '../domain/models';
import { usePackLaunch } from '../guided/PackLaunch';
import { folderHref, folderSummaries, rememberPacks, unfiledName } from './packFolders';

export function PacksPage({ insideFolder = false }: { insideFolder?: boolean }) {
  const { packs, words, sessions, run } = useApp();
  const [confirm, confirmation] = useConfirm();
  const journeys = useLiveQuery(() => db.packLearning.toArray(), []) ?? [];
  const { busy, launchPack, switchActivity, conflictDialog } = usePackLaunch();
  const { packId, folderId } = useParams();
  const { attempts } = useAttemptHistory(insideFolder && !packId);
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const folderRows = useLiveQuery(() => db.folders.toArray(), []);
  const folders = useMemo(() => folderRows ?? [], [folderRows]);
  const [search, setSearch] = useState({ pathname, value: '' });
  const [folderEditor, setFolderEditor] = useState<PackFolder | 'new'>();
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
  const directFolder = folders.find((item) => item.id === directPack?.folderId);
  const management = usePackManagement({ defaultFolderId: folder?.id });
  const summaries = useMemo(
    () => (overview ? folderSummaries(folders, packs, words) : undefined),
    [overview, folders, packs, words],
  );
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
          <Link to="/packs">Packs</Link>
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
          {/* New pack and Import pack are also offered at the top level (PA-15). */}
          {(overview || insideFolder) && (
            <div className="pack-primary-actions">
              <Button onClick={management.openNew}>
                <Plus size={17} /> New pack
              </Button>
              <Button variant="secondary" onClick={() => setParams({ import: 'pack' })}>
                Import pack
              </Button>
              {overview && (
                <Button variant="secondary" onClick={() => setFolderEditor('new')}>
                  <FolderPlus size={16} /> New folder
                </Button>
              )}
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
              switchActivity={switchActivity}
              continueLearning={(next, active) => launchPack(pack.id, next, active)}
              actions={management.actions(pack)}
            />
          ))}
        </div>
      ) : overview ? null : (
        <Empty title={query ? 'No matching packs' : 'No packs in this folder'} />
      )}
      {conflictDialog}
      {management.dialogs}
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
