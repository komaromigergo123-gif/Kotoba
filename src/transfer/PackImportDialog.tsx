import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { FolderOptions } from '../components/FolderOptions';
import { useApp } from '../app/context';
import { Button, Dialog, Field } from '../components/ui';
import { db } from '../db/database';
import { ImportDialog } from './ImportDialog';
import { installStarter } from '../domain/starter';
import { installContextExamples } from '../domain/contextExamples';
import {
  canAddMeaning,
  combineNewRows,
  describeAction,
  importPackWithReceipt,
  senseMatches,
  previewPackFile,
  previewPackText,
  reviewPack,
  type ImportAction,
  type ImportRow,
  type PackPreview,
} from './packImport';

const statuses = {
  new: 'New vocabulary',
  existing: 'Existing vocabulary',
  meaning: 'Possible new meaning',
  review: 'Needs review',
  invalid: 'Invalid',
};
export function PackImportDialog({
  onClose,
  workbook,
  defaultFolderId,
}: {
  onClose: () => void;
  workbook?: boolean;
  defaultFolderId?: string;
}) {
  const { notify } = useApp();
  const folders = useLiveQuery(() => db.folders.toArray(), []) ?? [];
  const [folderId, setFolderId] = useState(defaultFolderId ?? '');
  const [preview, setPreview] = useState<PackPreview>();
  const [pasted, setPasted] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [legacy, setLegacy] = useState(workbook ?? false);
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<{ index: number; json: string }>();
  async function addStarter(install: () => Promise<void>, done: string) {
    setBusy(true);
    setError('');
    try {
      await install();
      notify(done);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not add the starter content.');
      setBusy(false);
    }
  }
  async function process(load: () => Promise<PackPreview>) {
    setBusy(true);
    setError('');
    try {
      setPreview(await load());
      setPage(0);
      setFilter('all');
      setEditing(undefined);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not read the pack.');
    } finally {
      setBusy(false);
    }
  }
  function change(index: number, patch: Partial<ImportRow>) {
    if (preview)
      setPreview({
        ...preview,
        rows: preview.rows.map((row, i) => (i === index ? { ...row, ...patch } : row)),
      });
  }
  if (legacy) return <ImportDialog open onClose={workbook ? onClose : () => setLegacy(false)} />;
  const rows =
    preview?.rows
      .map((row, i) => ({ row, i }))
      .filter(({ row }) => filter === 'all' || filter === row.status) ?? [];
  const pageSize = 25;
  const currentPage = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  const blockers = preview?.rows.some(
    (row) =>
      !row.excluded &&
      (row.status === 'invalid' ||
        (['link', 'add', 'add-and-link'].includes(row.action) &&
          (!row.targetId || !!describeAction(row, preview)?.plan.ambiguous.length))),
  );
  return (
    <Dialog open onOpenChange={busy ? () => {} : onClose} title="Import pack">
      <div className="stack">
        <label
          className="upload-zone"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            const file = event.dataTransfer.files[0];
            if (file && !busy) void process(() => previewPackFile(file));
          }}
        >
          Choose or drop a .kotoba.json, .xlsx or .csv file
          <input
            type="file"
            aria-label="Pack import file"
            accept=".kotoba.json,.json,.xlsx,.csv"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void process(() => previewPackFile(file));
            }}
          />
        </label>
        {!preview && (
          <>
            <Field label="Paste pack JSON">
              <textarea
                rows={4}
                value={pasted}
                onChange={(event) => setPasted(event.target.value)}
              />
            </Field>
            <div className="inline">
              <Button
                variant="secondary"
                disabled={busy || !pasted.trim()}
                onClick={() => void process(() => previewPackText(pasted))}
              >
                Preview JSON
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => setLegacy(true)}>
                Import workbook with library metadata
              </Button>
            </div>
            {/* Kotoba's optional starter content (moved from Data & backups in v0.16.6). */}
            <section className="stack starter-offer" aria-labelledby="starter-offer">
              <h3 id="starter-offer">Kotoba starter content</h3>
              <p className="muted">
                Optional example packs and sentences, added beside your own words. Existing words
                and progress are kept, and adding them again changes nothing.
              </p>
              <div className="settings-actions">
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void addStarter(
                      installStarter,
                      'Starter collection added. Existing words and progress are kept.',
                    )
                  }
                >
                  Add starter collection · 60 words
                </Button>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void addStarter(installContextExamples, 'Contextual example sentences added.')
                  }
                >
                  Add contextual example sentences · 3 sentences
                </Button>
              </div>
            </section>
          </>
        )}
        {busy && <p role="status">Processing pack…</p>}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {preview && (
          <fieldset className="stack" disabled={busy}>
            <Field label="Destination folder">
              <select value={folderId} onChange={(event) => setFolderId(event.target.value)}>
                <FolderOptions folders={folders} />
              </select>
            </Field>
            <Field label="Pack name">
              <input
                value={preview.name}
                onChange={(event) => setPreview({ ...preview, name: event.target.value })}
              />
            </Field>
            <Field label="Description">
              <textarea
                rows={2}
                value={preview.description}
                onChange={(event) => setPreview({ ...preview, description: event.target.value })}
              />
            </Field>
            <div className="import-counts" role="status">
              {Object.entries(statuses).map(([key, label]) => (
                <span key={key}>
                  {preview.rows.filter((row) => row.status === key && !row.excluded).length} {label}
                </span>
              ))}
            </div>
            <div className="inline">
              <Button
                variant="secondary"
                onClick={() =>
                  setPreview({
                    ...preview,
                    rows: preview.rows.map((row) =>
                      row.status === 'existing' ? { ...row, action: 'link' } : row,
                    ),
                  })
                }
              >
                Link all exact matches
              </Button>
              <Button
                variant="secondary"
                onClick={() =>
                  setPreview({
                    ...preview,
                    rows: preview.rows.map((row) =>
                      row.status === 'invalid'
                        ? { ...row, excluded: true }
                        : row.status !== 'new'
                          ? { ...row, action: 'skip' }
                          : row,
                    ),
                  })
                }
              >
                Skip existing and flagged rows
              </Button>
              {preview.rows.some((row) => row.withinFile && !row.excluded) && (
                <Button variant="secondary" onClick={() => setPreview(combineNewRows(preview))}>
                  Combine repeated new entries
                </Button>
              )}
            </div>
            <Field label="Filter pack preview">
              <select
                value={filter}
                onChange={(event) => {
                  setFilter(event.target.value);
                  setPage(0);
                }}
              >
                <option value="all">All entries</option>
                {Object.entries(statuses).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <ol className="stack pack-import-rows">
              {rows
                .slice(currentPage * pageSize, (currentPage + 1) * pageSize)
                .map(({ row, i }) => (
                  <li key={i} className="stack">
                    <strong lang={row.entry ? 'ja' : undefined}>
                      {i + 1}.{' '}
                      {row.entry ? `${row.entry.japanese} · ${row.entry.reading}` : 'Invalid entry'}
                    </strong>
                    {row.entry && (
                      <p>{row.entry.meanings.map((sense) => sense.meaning).join(' / ')}</p>
                    )}
                    <p className="muted">
                      {row.excluded ? 'Excluded' : statuses[row.status]}
                      {row.note && ` · ${row.note}`}
                    </p>
                    {!row.excluded && row.candidates.length === 1 && (
                      <p className="muted">
                        In your library · {row.candidates[0].meanings.join(' / ')}
                      </p>
                    )}
                    {!row.excluded && row.entry && (
                      <Field label={`Action for entry ${i + 1}`}>
                        <select
                          value={row.action}
                          onChange={(event) =>
                            change(i, { action: event.target.value as ImportAction })
                          }
                        >
                          <option value="skip">Skip</option>
                          {(row.status === 'new' ||
                            (row.status === 'review' && !row.withinFile)) && (
                            <option value="create">Create entry</option>
                          )}
                          {!!row.candidates.length && !row.withinFile && (
                            <option value="link">Link existing entry</option>
                          )}
                          {!row.withinFile &&
                            row.candidates.some((word) => canAddMeaning(row, word)) && (
                              <>
                                <option value="add">Add new meaning to existing entry</option>
                                <option value="add-and-link">Add new meaning and link</option>
                              </>
                            )}
                        </select>
                      </Field>
                    )}
                    {!row.excluded && ['link', 'add', 'add-and-link'].includes(row.action) && (
                      <Field label={`Existing entry for row ${i + 1}`}>
                        <select
                          value={row.targetId ?? ''}
                          onChange={(event) =>
                            change(i, { targetId: event.target.value || undefined })
                          }
                        >
                          <option value="">Choose vocabulary</option>
                          {row.candidates
                            .filter((word) => row.action === 'link' || canAddMeaning(row, word))
                            .map((word) => (
                              <option key={word.id} value={word.id}>
                                {word.japanese} · {word.reading} · {word.meanings.join(' / ')}
                                {word.archived ? ' (archived)' : ''}
                              </option>
                            ))}
                        </select>
                      </Field>
                    )}
                    {!row.excluded &&
                      (() => {
                        const described = describeAction(row, preview);
                        if (!described || !row.entry) return null;
                        const { plan, word } = described;
                        return (
                          <>
                            {row.entry.meanings.map((sense, senseIndex) => {
                              const matches = senseMatches(word, sense);
                              if (matches.length < 2) return null;
                              return (
                                <Field
                                  key={senseIndex}
                                  label={`Existing meaning for “${sense.meaning}”`}
                                >
                                  <select
                                    value={row.senseMap?.[senseIndex] ?? ''}
                                    onChange={(event) =>
                                      change(i, {
                                        senseMap: {
                                          ...row.senseMap,
                                          [senseIndex]: Number(event.target.value),
                                        },
                                      })
                                    }
                                  >
                                    <option value="" disabled>
                                      Choose meaning
                                    </option>
                                    {matches.map((index) => (
                                      <option key={index} value={index}>
                                        {word.meanings[index]}
                                      </option>
                                    ))}
                                  </select>
                                </Field>
                              );
                            })}
                            <p className={plan.ambiguous.length ? 'error' : 'muted'}>
                              {plan.ambiguous.length
                                ? 'Choose the existing meaning for each imported meaning.'
                                : described.text}
                            </p>
                          </>
                        );
                      })()}
                    <div className="inline">
                      <Button
                        variant="ghost"
                        onClick={() =>
                          setEditing({ index: i, json: JSON.stringify(row.raw, null, 2) })
                        }
                      >
                        Edit entry
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => change(i, { excluded: !row.excluded })}
                      >
                        {row.excluded ? 'Include entry' : 'Exclude entry'}
                      </Button>
                    </div>
                    {editing?.index === i && (
                      <div className="stack">
                        <Field label={`JSON for entry ${i + 1}`}>
                          <textarea
                            rows={8}
                            value={editing.json}
                            onChange={(event) =>
                              setEditing({ ...editing, json: event.target.value })
                            }
                          />
                        </Field>
                        <div className="inline">
                          <Button
                            variant="secondary"
                            onClick={() => {
                              try {
                                const value: unknown = JSON.parse(editing.json);
                                const reviewed = reviewPack(
                                  {
                                    ...preview,
                                    vocabulary: preview.rows.map((r, pos) =>
                                      pos === i ? value : r.raw,
                                    ),
                                  },
                                  preview.library,
                                  preview.examples,
                                );
                                setPreview({
                                  ...reviewed,
                                  rows: reviewed.rows.map((r, pos) => {
                                    const old = preview.rows[pos];
                                    return pos !== i &&
                                      old.status === r.status &&
                                      old.withinFile === r.withinFile
                                      ? {
                                          ...r,
                                          action: old.action,
                                          targetId: old.targetId,
                                          senseMap: old.senseMap,
                                          excluded: old.excluded,
                                        }
                                      : r;
                                  }),
                                });
                                setEditing(undefined);
                                setError('');
                              } catch (reason) {
                                setError(
                                  reason instanceof Error ? reason.message : 'Invalid JSON entry.',
                                );
                              }
                            }}
                          >
                            Apply correction
                          </Button>
                          <Button variant="ghost" onClick={() => setEditing(undefined)}>
                            Cancel edit
                          </Button>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
            </ol>
            {rows.length > pageSize && (
              <div className="pagination">
                <Button
                  variant="secondary"
                  disabled={!currentPage}
                  onClick={() => setPage(currentPage - 1)}
                >
                  Previous entries
                </Button>
                <span>
                  Page {currentPage + 1} of {Math.ceil(rows.length / pageSize)}
                </span>
                <Button
                  variant="secondary"
                  disabled={(currentPage + 1) * pageSize >= rows.length}
                  onClick={() => setPage(currentPage + 1)}
                >
                  Next entries
                </Button>
              </div>
            )}
            <div className="dialog-actions">
              <Button
                variant="ghost"
                onClick={() => {
                  setPreview(undefined);
                  setError('');
                }}
              >
                Choose another source
              </Button>
              <Button
                disabled={blockers || !preview.name.trim() || !!editing}
                onClick={async () => {
                  setBusy(true);
                  setError('');
                  try {
                    const { reused } = await importPackWithReceipt(preview, folderId || undefined);
                    notify(
                      reused
                        ? 'This file was already imported here. The existing pack was kept.'
                        : 'Pack imported.',
                    );
                    onClose();
                  } catch (reason) {
                    setError(
                      reason instanceof Error ? reason.message : 'Could not import the pack.',
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Confirm import
              </Button>
            </div>
          </fieldset>
        )}
      </div>
    </Dialog>
  );
}
