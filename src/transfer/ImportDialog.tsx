import { useState } from 'react';
import { ActionDialog, Button, Dialog, Field } from '../components/ui';
import { useApp } from '../app/context';
import {
  readImport,
  commitImport,
  exportVocabulary,
  refreshPreview,
  ImportChangedError,
  type Preview,
  type PreviewRow,
} from './files';
import { importSummary, isDuplicate, resolveDuplicates, unresolvedDuplicate } from './duplicates';

export function ImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { run, notify } = useApp();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const summary = preview ? importSummary(preview) : null;
  const filtered =
    preview?.rows.filter(
      (r) =>
        filter === 'all' ||
        (filter === 'duplicates'
          ? isDuplicate(r)
          : filter === 'changed'
            ? !!r.changed
            : unresolvedDuplicate(r)),
    ) ?? [];
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / 50) - 1));
  const changeRow = (row: PreviewRow, changes: Partial<PreviewRow>) => {
    if (preview)
      setPreview({
        ...preview,
        rows: preview.rows.map((r) => (r.row === row.row ? { ...r, ...changes } : r)),
      });
  };
  return (
    <Dialog open={open} onOpenChange={busy ? () => {} : onClose} title="Import your vocabulary">
      <p className="muted">
        UTF-8 CSV or XLSX · up to 10 MB / 10,000 rows. Multiple values use JSON arrays, for example
        ["eat","to eat"]. Stable IDs preserve your practice history.
      </p>
      {/* Template and format help live beside the import itself (PA-20). */}
      <div className="inline">
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => run(() => exportVocabulary('xlsx', true))}
        >
          Download Excel template
        </Button>
        <ActionDialog title="Vocabulary import format" label="Import format">
          <p>
            Required: japanese, reading, meanings. Optional: id, accepted_japanese, tags, packs,
            notes, source, readings.
          </p>
          <p>
            meanings, accepted_japanese, tags, packs, and readings use JSON arrays:
            ["water","drinking water"]. Packs use names. Preserve stable IDs when updating existing
            words. Rows without IDs are conservatively checked for duplicates; you choose whether to
            skip, update, or create a distinct entry.
          </p>
          <p>
            Sentences worksheet: id, japanese, translation, vocabulary_ids (JSON array), segments
            (JSON array of objects with text, blank, acceptedAnswers), tiles (JSON string array).
            Blank segmentation is always explicit.
          </p>
          <p>
            Limits: 10 MB, 10,000 vocabulary rows. XLSX formulas are rejected. CSV exports prefix
            formula-like cells with an apostrophe; importing removes that protective prefix. All
            content is plain text.
          </p>
        </ActionDialog>
      </div>
      <label className="upload-zone">
        Choose a vocabulary file
        <input
          aria-label="Vocabulary import file"
          type="file"
          accept=".csv,.xlsx"
          disabled={busy}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            setBusy(true);
            setError('');
            setPreview(null);
            setFilter('all');
            setPage(0);
            try {
              setPreview(await readImport(file));
            } catch (e) {
              setError(e instanceof Error ? e.message : 'Import failed');
            } finally {
              setBusy(false);
            }
          }}
        />
      </label>
      {busy && <p role="status">Processing vocabulary…</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {preview && summary && (
        <>
          <div className="import-counts">
            {['new', 'update', 'unchanged', 'duplicate', 'invalid'].map((k) => (
              <span key={k}>
                {preview.rows.filter((r) => r.kind === k).length} {k}
              </span>
            ))}
          </div>
          <p role="status">
            Planned: {summary.new} create · {summary.overwrite} overwrite · {summary.skip} skip ·{' '}
            {summary.invalid} invalid. {summary.unresolved} unresolved duplicates remaining.
          </p>
          <div className="toolbar import-actions">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setPreview(resolveDuplicates(preview, 'update'))}
            >
              Overwrite all duplicates
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setPreview(resolveDuplicates(preview, 'skip'))}
            >
              Skip all duplicates
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setPreview(resolveDuplicates(preview, 'new'))}
            >
              Create separate entries for all duplicates
            </Button>
          </div>
          <p className="muted">
            A single candidate is linked automatically; vocabulary content changes only when you
            choose overwrite. Multiple candidates require an individual selection, including for
            skipped contextual references.
          </p>
          <label className="check-line">
            <input
              type="checkbox"
              disabled={busy}
              checked={preview.keepOverwrittenArchived ?? false}
              onChange={(e) =>
                setPreview({ ...preview, keepOverwrittenArchived: e.target.checked })
              }
            />
            Keep overwritten entries archived if already archived
          </label>
          <Field label="Preview rows">
            <select
              aria-label="Filter import rows"
              value={filter}
              disabled={busy}
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(0);
              }}
            >
              <option value="all">All rows</option>
              <option value="duplicates">Duplicates only</option>
              <option value="unresolved">Unresolved only</option>
              {preview.rows.some((r) => r.changed) && (
                <option value="changed">Changed since preview</option>
              )}
            </select>
          </Field>
          {preview.errors.map((e) => (
            <p className="error" key={e}>
              {e}
            </p>
          ))}
          <div className="table-scroll import-preview">
            <table>
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Word</th>
                  <th>Status</th>
                  <th>Action / resolution</th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(currentPage * 50, (currentPage + 1) * 50).map((r) => {
                  const candidate = r.candidates.find((w) => w.id === r.targetId);
                  return (
                    <tr key={r.row}>
                      <td>{r.row}</td>
                      <td>{r.word?.japanese ?? 'Invalid'}</td>
                      <td>
                        {r.kind}
                        {r.error && <small className="error">{r.error}</small>}
                        {unresolvedDuplicate(r) && (
                          <small className="error">Choose a candidate</small>
                        )}
                        {r.changed && (
                          <small className="error">Changed since preview. Review this row.</small>
                        )}
                      </td>
                      <td>
                        {r.kind !== 'invalid' && (
                          <>
                            <select
                              aria-label={`Import action row ${r.row}`}
                              disabled={busy}
                              value={r.action}
                              onChange={(e) =>
                                changeRow(r, { action: e.target.value as PreviewRow['action'] })
                              }
                            >
                              <option value="skip">Skip</option>
                              <option value="new">Create separate entry</option>
                              {isDuplicate(r) && (
                                <option value="update">Overwrite existing entry</option>
                              )}
                            </select>
                            {isDuplicate(r) && r.action !== 'new' && (
                              <select
                                aria-label={`Resolve duplicate row ${r.row}`}
                                disabled={busy}
                                value={r.targetId ?? ''}
                                onChange={(e) =>
                                  changeRow(r, { targetId: e.target.value || undefined })
                                }
                              >
                                <option value="">Choose existing entry…</option>
                                {r.candidates.map((w) => (
                                  <option key={w.id} value={w.id}>
                                    {w.japanese} · {w.meanings.join(', ')} ·{' '}
                                    {w.archived ? 'Archived' : 'Active'} · {w.id}
                                  </option>
                                ))}
                              </select>
                            )}
                            {candidate?.archived && r.action !== 'new' && (
                              <small>
                                {r.action === 'update' && !preview.keepOverwrittenArchived
                                  ? 'Overwrite will restore this entry to active vocabulary.'
                                  : 'Entry stays archived. Imported contextual exercises remain unavailable until it is restored.'}
                              </small>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!filtered.length && <p className="muted">No matching preview rows.</p>}
          {filtered.length > 50 && (
            <div className="pagination">
              <Button
                variant="secondary"
                disabled={busy || !currentPage}
                onClick={() => setPage(currentPage - 1)}
              >
                Previous import rows
              </Button>
              <span>
                Page {currentPage + 1} / {Math.ceil(filtered.length / 50)} · {filtered.length} rows
              </span>
              <Button
                variant="secondary"
                disabled={busy || (currentPage + 1) * 50 >= filtered.length}
                onClick={() => setPage(currentPage + 1)}
              >
                Next import rows
              </Button>
            </div>
          )}
          <p className="muted">
            {preview.examples.length} example sentences
            {preview.sentenceReplacements.length
              ? ` · ${preview.sentenceReplacements.length} replace existing sentences with the same ID (${preview.sentenceReplacements.slice(0, 5).join(', ')}${preview.sentenceReplacements.length > 5 ? ', …' : ''})`
              : ''}
            . No changes are saved until you confirm. Invalid rows must be corrected in the source
            file.
          </p>
          <Button
            disabled={
              busy ||
              !!preview.errors.length ||
              !!summary.invalid ||
              !!summary.unresolved ||
              (!preview.examples.length && !summary.new && !summary.overwrite)
            }
            onClick={async () => {
              setBusy(true);
              setError('');
              try {
                await commitImport(preview);
                notify('Vocabulary imported. Existing answer history preserved.');
                setPreview(null);
                onClose();
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Import failed');
                if (e instanceof ImportChangedError) {
                  try {
                    setPreview(await refreshPreview(preview));
                  } catch (refresh) {
                    setError(refresh instanceof Error ? refresh.message : 'Import failed');
                  }
                }
              } finally {
                setBusy(false);
              }
            }}
          >
            Confirm import
          </Button>
        </>
      )}
    </Dialog>
  );
}
