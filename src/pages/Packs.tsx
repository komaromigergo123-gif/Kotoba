import { Back } from '../components/Back';
import { LibraryOwner } from '../sync/AccountBoundary';
import { PackCard } from './PackCard';
import { addStudyTime } from '../study/ledger';
import { recentPacks } from '../guided/activity';
import { ExportPacks } from '../transfer/ExportPacks';
import { ImportDialog } from '../transfer/ImportDialog';
import { deleteFolder, saveFolder } from '../db/folders';
import { usePackManagement } from './PackManagement';
import { startTransition, useEffect, useContext, useMemo, useState } from 'react';
import { useLocation, Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronRight, Download, FolderPlus, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { useApp, useAttemptHistory } from '../app/context';
import { Button, Dialog, Field, Empty, IconButton } from '../components/ui';
import { useConfirm } from '../components/ConfirmDialog';
import { db } from '../db/database';
import type { PackFolder } from '../domain/models';
import { usePackLaunch } from '../guided/PackLaunch';
import { folderHref, folderSummaries, unfiledName } from './packFolders';

/** Cards shown at once; more on request, so a large collection opens quickly. */
const PAGE = 24;
/** Cards of the first paint; the rest of the page follows without blocking it (v0.18.0). */
const FIRST = 6;

export function PacksPage({ insideFolder = false }: { insideFolder?: boolean }) {
  const { packs, words, sessions, run } = useApp();
  const [confirm, confirmation] = useConfirm();
  const journeys = useLiveQuery(() => db.packLearning.toArray(), []) ?? [];
  const { busy, launchPack, switchActivity, conflictDialog } = usePackLaunch();
  const { packId, folderId } = useParams();
  const { attemptsBySession } = useAttemptHistory(!packId);
  const [params, setParams] = useSearchParams();
  const folderRows = useLiveQuery(() => db.folders.toArray(), []);
  const folders = useMemo(() => folderRows ?? [], [folderRows]);
  // Search covers every folder, so it survives switching the folder filter (decision 56).
  const owner = useContext(LibraryOwner);
  const preference = 'kotoba.lastFolder.' + owner;
  const location = useLocation();
  const [search, setSearch] = useState<string>(location.state?.packSearch ?? '');
  const [shown, setShown] = useState<number>(location.state?.packLimit ?? PAGE);
  const [painted, setPainted] = useState(FIRST);
  useEffect(() => {
    const frame = requestAnimationFrame(() => startTransition(() => setPainted(Infinity)));
    return () => cancelAnimationFrame(frame);
  }, []);
  // Keep the search and page limit only on this history entry, never in the sync snapshot.
  useEffect(() => {
    if (packId) return;
    const state = history.state;
    if (state?.key === location.key || location.key === 'default')
      history.replaceState(
        {
          ...state,
          usr: { ...state?.usr, packSearch: search, packLimit: shown, allPacks: !insideFolder },
        },
        '',
      );
  }, [search, shown, packId, insideFolder, location.key]);
  const [exporting, setExporting] = useState<'all' | 'folder'>();
  const [folderEditor, setFolderEditor] = useState<PackFolder | 'new'>();
  const folder = folders.find((item) => item.id === folderId);
  const directPack = packs.find((pack) => pack.id === packId);
  const timeByPack = useLiveQuery(async () => {
    const totals = new Map<string, number>();
    await db.studyTime
      .where('packId')
      .above('')
      .each(({ packId, durationMs }) => {
        if (packId) addStudyTime(totals, packId, durationMs);
      });
    return totals;
  }, []);
  const query = search.trim().toLocaleLowerCase();
  const importing = params.has('import');
  const directFolder = folders.find((item) => item.id === directPack?.folderId);
  const management = usePackManagement({ defaultFolderId: folder?.id });
  const summaries = useMemo(() => folderSummaries(folders, packs, words), [folders, packs, words]);
  const folderOf = (pack: { folderId?: string }) =>
    folders.find((item) => item.id === pack.folderId);
  const restore = useMemo(() => {
    if (packId || insideFolder || location.state?.allPacks || importing) return;
    try {
      return localStorage.getItem(preference);
    } catch {
      return null;
    }
  }, [preference, location.key, packId, insideFolder, importing]);
  const destination =
    restore === 'unfiled'
      ? folderHref()
      : folders.some((f) => f.id === restore)
        ? folderHref(restore!)
        : undefined;
  useEffect(() => {
    if (!folderRows || packId || importing || destination) return;
    try {
      if (insideFolder && (!folderId || folder))
        localStorage.setItem(preference, folder?.id ?? 'unfiled');
      else localStorage.removeItem(preference);
    } catch {
      /* Storage may be disabled. The URL still selects the folder. */
    }
  }, [preference, folderRows, packId, importing, destination, insideFolder, folderId, folder]);
  if (!folderRows) return <p>Opening packs…</p>;
  if (destination) return <Navigate to={destination} replace />;
  if (insideFolder && folderId && !folder)
    return <Navigate to="/packs" state={{ allPacks: true }} replace />;
  const listed = packId
    ? directPack
      ? [directPack]
      : []
    : recentPacks(packs, sessions, attemptsBySession).filter((pack) =>
        query
          ? [pack.name, pack.description, folderOf(pack)?.name ?? ''].some((text) =>
              text.toLocaleLowerCase().includes(query),
            )
          : !insideFolder || folderOf(pack)?.id === folder?.id,
      );
  const visiblePacks = listed.slice(0, Math.min(shown, painted));
  const filters = [
    { name: 'All packs', href: '/packs', count: packs.length, current: !insideFolder },
    ...[...folders]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((item) => ({
        name: item.name,
        href: folderHref(item.id),
        count: summaries.get(item.id)?.packs ?? 0,
        current: insideFolder && folder?.id === item.id,
      })),
    {
      name: unfiledName,
      href: folderHref(),
      count: summaries.get(undefined)?.packs ?? 0,
      current: insideFolder && !folder,
    },
  ];
  const scope = summaries.get(folder?.id);
  return (
    <>
      {packId && <Back parent="/packs" />}
      {packId && (
        <nav className="folder-breadcrumb" aria-label="Breadcrumb">
          <Link to="/packs">Packs</Link>
          <ChevronRight size={14} aria-hidden="true" />
          {directPack ? (
            <Link to={folderHref(directFolder?.id)}>{directFolder?.name ?? unfiledName}</Link>
          ) : (
            <span aria-current="page">Pack unavailable</span>
          )}
        </nav>
      )}
      {!directPack && (
        <div className="page-heading heading-actions packs-heading">
          <h1>{packId ? 'Pack unavailable' : 'Packs'}</h1>
          {!packId && (
            <div className="pack-primary-actions">
              <Button onClick={management.openNew}>
                <Plus size={17} /> New pack
              </Button>
              <Button variant="secondary" onClick={() => setParams({ import: 'pack' })}>
                <Upload size={16} /> Import
              </Button>
              {!!packs.length && (
                <Button variant="secondary" onClick={() => setExporting('all')}>
                  <Download size={16} /> Export
                </Button>
              )}
              <Button variant="secondary" onClick={() => setFolderEditor('new')}>
                <FolderPlus size={16} /> New folder
              </Button>
            </div>
          )}
        </div>
      )}
      {!packId && (packs.length > 0 || folders.length > 0) && (
        <>
          <div className="packs-search">
            <input
              type="search"
              aria-label="Search packs"
              placeholder="Search all packs…"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setShown(PAGE);
              }}
            />
          </div>
          {folders.length > 0 && (
            <nav
              className="folder-filters"
              aria-label="Folders"
              data-searching={!!query || undefined}
            >
              {filters.map((item) => (
                <Link
                  key={item.href}
                  to={item.href}
                  state={item.href === '/packs' ? { allPacks: true } : undefined}
                  aria-current={item.current ? 'page' : undefined}
                  onClick={() => {
                    setSearch('');
                    setShown(PAGE);
                  }}
                >
                  {item.name} <span aria-hidden="true">{item.count}</span>
                </Link>
              ))}
            </nav>
          )}
          {(query || insideFolder) && (
            <div className="folder-summary">
              <p className="muted" role="status">
                {query
                  ? `${listed.length} ${listed.length === 1 ? 'pack' : 'packs'} in all folders`
                  : `${scope?.packs ?? 0} ${scope?.packs === 1 ? 'pack' : 'packs'} · ${scope?.words.size ?? 0} ${scope?.words.size === 1 ? 'word' : 'words'}`}
              </p>
              {!query && folder && (
                <div className="row-actions">
                  {!!scope?.packs && (
                    <IconButton
                      tooltip="Export folder"
                      aria-label="Export folder"
                      onClick={() => setExporting('folder')}
                    >
                      <Download size={16} />
                    </IconButton>
                  )}
                  <IconButton
                    tooltip="Rename folder"
                    aria-label={`Rename folder ${folder.name}`}
                    onClick={() => setFolderEditor(folder)}
                  >
                    <Pencil size={16} />
                  </IconButton>
                  <IconButton
                    tooltip="Delete folder"
                    aria-label={`Delete folder ${folder.name}`}
                    onClick={() =>
                      void confirm({
                        title: `Delete folder “${folder.name}”?`,
                        message: 'Its packs will move to Unfiled packs.',
                        confirmLabel: 'Delete folder',
                        destructive: true,
                        action: () => run(() => deleteFolder(folder.id)),
                      })
                    }
                  >
                    <Trash2 size={16} />
                  </IconButton>
                </div>
              )}
            </div>
          )}
        </>
      )}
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
              folderName={!packId && (query || !insideFolder) ? folderOf(pack)?.name : undefined}
              switchActivity={switchActivity}
              continueLearning={(next, active) => launchPack(pack.id, next, active)}
              actions={management.actions(pack)}
            />
          ))}
        </div>
      ) : packId ? null : packs.length ? (
        <Empty title={query ? 'No matching packs' : 'No packs in this folder'}>
          {query && (
            <Button variant="secondary" onClick={() => setSearch('')}>
              Clear search
            </Button>
          )}
        </Empty>
      ) : (
        <Empty title="No packs yet">
          <p>Create a pack and add your words, or import a pack or word list.</p>
        </Empty>
      )}
      {listed.length > shown && (
        <Button
          variant="secondary"
          className="packs-more"
          onClick={() => setShown((count) => count + PAGE)}
        >
          Show {Math.min(PAGE, listed.length - shown)} more packs
        </Button>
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
      {exporting && (
        <ExportPacks
          packs={packs}
          folders={folders}
          current={insideFolder ? (folder ?? null) : undefined}
          folderOnly={exporting === 'folder'}
          close={() => setExporting(undefined)}
        />
      )}
      {importing && (
        <ImportDialog
          defaultFolderId={folder?.id}
          defaultPackId={directPack?.id}
          onClose={() => setParams({}, { replace: true })}
        />
      )}
      {confirmation}
    </>
  );
}
