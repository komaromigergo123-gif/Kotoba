import { LibraryPreview } from './LibraryPreview';
import { EntriesPreview } from './EntriesPreview';
import { importSummary } from './duplicates';
import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { Button, Field } from '../components/ui';
import { batchProblem, importBatch, sharedWords, type BatchItem } from './batch';
import { packIdentity } from './packFormat';
import { listEntries, listRoles, type ListRole } from './plainList';
import { reviewPack } from './packImport';

export function BatchReview({
  items,
  folderId,
  packId,
  back,
  close,
  busy,
  run,
}: {
  items: BatchItem[];
  folderId?: string;
  packId?: string;
  back: () => void;
  close: () => void;
  busy: boolean;
  run: (work: () => Promise<void>) => Promise<void>;
}) {
  const folders = useLiveQuery(() => db.folders.toArray(), []) ?? [];
  const roots = [
    ...new Set(items.filter((x) => x.path.includes('/')).map((x) => x.path.split('/')[0])),
  ];
  const [folder, setFolder] = useState(roots.length === 1 ? roots[0] : '');
  const [where, setWhere] = useState(
    items.some((item) => item.archive)
      ? 'archive'
      : folder
        ? 'new'
        : packId
          ? 'pack'
          : (folderId ?? ''),
  );
  const [rows, update] = useState(items);
  const [results, setResults] = useState<string[]>();
  const [detail, inspect] = useState<{ index: number; pack?: number }>();
  const shared = useMemo(() => sharedWords(rows), [rows]);
  if (detail) {
    const { index, pack } = detail;
    const item = rows[index];
    const cancel = () => inspect(undefined);
    const apply = (patch: Partial<BatchItem>) => {
      const next = { ...item, ...patch };
      update(rows.map((x, i) => (i === index ? { ...next, selected: !batchProblem(next) } : x)));
      cancel();
    };
    return (
      <>
        <h2>{item.path}</h2>
        {pack === undefined ? (
          <LibraryPreview
            initial={item.sheet!}
            onDone={cancel}
            onReview={(sheet) => apply({ sheet, approved: true })}
          />
        ) : (
          <EntriesPreview
            archive={!!item.archive}
            initial={item.packs[pack]}
            onDone={cancel}
            onReview={(preview) =>
              apply({
                packs: item.packs.map((p, j) => (j === pack ? preview : p)),
                reviewed: [...(item.reviewed ?? []), preview],
              })
            }
          />
        )}
      </>
    );
  }
  const selected = rows.filter((x) => x.selected);
  const usesDestination = rows.some((x) => x.packs.length && !x.updateLibrary && !x.duplicate);
  const sameName = folders.find((f) => f.name === folder.trim());
  return (
    <fieldset className="stack batch-review" disabled={busy}>
      <h2>{results ? 'Import results' : 'Review files'}</h2>
      {!results && usesDestination && (
        <>
          <Field label="Destination">
            <select value={where} onChange={(e) => setWhere(e.target.value)}>
              {items.some((item) => item.archive) && (
                <option value="archive">Keep folders from ZIP</option>
              )}
              <option value="">Packs</option>
              {packId && <option value="pack">Current pack</option>}
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
              <option value="new">New folder</option>
            </select>
          </Field>
          {where === 'new' && (
            <Field label="Folder name">
              <input value={folder} onChange={(e) => setFolder(e.target.value)} />
            </Field>
          )}
          {where === 'new' && sameName && (
            <div className="inline">
              Another folder has this name.
              <Button variant="secondary" onClick={() => setWhere(sameName.id)}>
                Use existing folder
              </Button>
            </div>
          )}
          {items.some((item) => item.archive) && where !== 'pack' && (
            <p>
              {where === 'archive'
                ? 'Packs you already have are updated in place.'
                : 'Packs with the same name in this folder are updated.'}{' '}
              Your progress and exclusions stay as they are.
              {where === 'archive' && items.some((item) => !item.archive)
                ? ' Other files go to Unfiled packs.'
                : ''}
            </p>
          )}
          {where !== 'archive' &&
          (items.some((x) => x.path.split('/').length > 2) || roots.length > 1) ? (
            <p>All selected files will use this destination. Subfolders won’t be created.</p>
          ) : null}
          <p className="muted">
            Exact matches link to existing words.
            {items.some((item) => item.sheet) &&
              ' Library updates use the packs in the spreadsheet.'}
          </p>
        </>
      )}
      {rows.map((item, i) => {
        const problem = batchProblem(item);
        const change = (patch: Partial<BatchItem>) =>
          update(rows.map((x, j) => (i === j ? { ...x, ...patch } : x)));
        const list = item.list;
        return (
          <section className="stack" key={i}>
            <label className="check-line">
              {!results && (
                <input
                  type="checkbox"
                  checked={item.selected}
                  disabled={!!problem || !!item.duplicate}
                  onChange={(e) => change({ selected: e.target.checked })}
                />
              )}
              <strong>{item.path}</strong>
            </label>
            {results ? (
              <span>{results[i]}</span>
            ) : (
              <>
                {item.sheet && !item.duplicate && (
                  <>
                    {!!item.packs.length && (
                      <Field label="Use this spreadsheet to">
                        <select
                          value={item.updateLibrary ? 'library' : 'packs'}
                          onChange={(event) => {
                            const next = {
                              ...item,
                              updateLibrary: event.target.value === 'library',
                            };
                            change({ ...next, selected: !batchProblem(next) });
                          }}
                        >
                          <option value="packs">Import pack content</option>
                          <option value="library">Update library</option>
                        </select>
                      </Field>
                    )}
                    {item.updateLibrary && (
                      <>
                        <p>
                          {item.sheet.rows.length} words · {item.sheet.examples.length} sentences ·{' '}
                          {importSummary(item.sheet).overwrite} updates
                        </p>
                        <Button variant="secondary" onClick={() => inspect({ index: i })}>
                          Review updates
                        </Button>
                      </>
                    )}
                  </>
                )}
                {item.archive && (
                  <ul className="archive-list">
                    {item.archive.packs.map((pack, index) => (
                      <li key={index}>
                        {pack.folder === null
                          ? 'Unfiled packs'
                          : item.archive!.folders[pack.folder].name}{' '}
                        / {pack.name} · {pack.words.length}{' '}
                        {pack.words.length === 1 ? 'word' : 'words'}
                      </li>
                    ))}
                  </ul>
                )}
                {!item.updateLibrary &&
                  item.packs.map((p, j) => {
                    const links = p.rows.filter((r) => r.action === 'link').length;
                    const corrections = p.rows.filter((r) => r.action === 'update').length;
                    const repeated = p.rows.filter(
                      (r) => r.entry && (shared.get(packIdentity(r.entry))?.size ?? 0) > 1,
                    ).length;
                    return (
                      <div key={j}>
                        {p.name} · {p.rows.length} {p.rows.length === 1 ? 'word' : 'words'}
                        {links > 0 && <span> · {links} linked</span>}
                        {corrections > 0 && <span> · {corrections} updated</span>}
                        {repeated > 0 && <span> · {repeated} also in other files</span>}
                        {!item.duplicate && p.rows.length > 0 && (
                          <Button variant="ghost" onClick={() => inspect({ index: i, pack: j })}>
                            Review words
                          </Button>
                        )}
                      </div>
                    );
                  })}
                {item.duplicate && <p>Duplicate of {item.duplicate}</p>}
                {problem && <p className="error">{problem}</p>}
                {list && !item.duplicate && item.packs[0] && (
                  <details>
                    <summary>Columns</summary>
                    {list.roles.map((role, k) => (
                      <Field key={k} label={list.cells[0][k] || 'Column ' + (k + 1)}>
                        <select
                          value={role}
                          onChange={(e) => {
                            const next = {
                              ...list,
                              roles: list.roles.map((r, j) =>
                                k === j ? (e.target.value as ListRole) : r,
                              ),
                            };
                            const pack = item.packs[0];
                            const packs = [
                              reviewPack(
                                { name: pack.name, vocabulary: listEntries(next, pack.library) },
                                pack.library,
                                pack.examples,
                              ),
                            ];
                            change({
                              list: next,
                              packs,
                              selected: !batchProblem({ ...item, list: next, packs }),
                            });
                          }}
                        >
                          {Object.entries(listRoles).map(([v, name]) => (
                            <option key={v} value={v}>
                              {name}
                            </option>
                          ))}
                        </select>
                      </Field>
                    ))}
                  </details>
                )}
              </>
            )}
          </section>
        );
      })}
      {results ? (
        <Button onClick={close}>Done</Button>
      ) : (
        <div className="inline">
          <Button
            disabled={!selected.length || (usesDestination && where === 'new' && !folder.trim())}
            onClick={() =>
              void run(async () =>
                setResults(
                  await importBatch(
                    rows,
                    where === 'new'
                      ? { newFolder: folder.trim() }
                      : where === 'pack'
                        ? { packId }
                        : where === 'archive'
                          ? { keepFolders: true }
                          : { folderId: where || undefined, keepFolders: false },
                  ),
                ),
              )
            }
          >
            Import {selected.length} {selected.length === 1 ? 'file' : 'files'}
          </Button>
          <Button variant="ghost" onClick={back}>
            Back
          </Button>
        </div>
      )}
    </fieldset>
  );
}
