import { useMemo, useState } from 'react';
import { Button, Field } from '../components/ui';
import { useApp } from '../app/context';
import {
  commitImport,
  importRemovals,
  omitInvalidRows,
  refreshPreview,
  rowChanges,
  updatePreview,
  ImportChangedError,
  type Preview,
  type PreviewRow,
} from './files';
import { importSummary, isDuplicate, resolveDuplicates, unresolvedDuplicate } from './duplicates';

/**
 * Preview of a Kotoba spreadsheet applied to the whole library (stable IDs, pack names and
 * sentences). It shows what each update adds, changes and removes before anything is written.
 */
export function LibraryPreview({
  initial,
  onDone,
  onReview,
}: {
  initial: Preview;
  onReview?: (preview: Preview) => void;
  onDone: (imported: boolean) => void;
}) {
  const { notify } = useApp();
  const [preview, setPreview] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const summary = useMemo(() => importSummary(preview), [preview]);
  const removals = useMemo(() => importRemovals(preview), [preview]);
  const undecidedPacks = preview.sharedPackNames.some(({ name }) => !preview.packChoices[name]);
  const filtered = preview.rows.filter(
    (r) =>
      filter === 'all' ||
      (filter === 'duplicates'
        ? isDuplicate(r)
        : filter === 'changed'
          ? !!r.changed
          : filter === 'removals'
            ? !!rowChanges(r, preview)?.removed.length
            : filter === 'invalid'
              ? r.kind === 'invalid'
              : unresolvedDuplicate(r)),
  );
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / 50) - 1));
  const changeRow = (row: PreviewRow, changes: Partial<PreviewRow>) =>
    setPreview({
      ...preview,
      rows: preview.rows.map((r) => (r.row === row.row ? { ...r, ...changes } : r)),
    });
  async function update(change: Parameters<typeof updatePreview>[1]) {
    setBusy(true);
    setError('');
    // The choice shows at once; the rows follow when they are matched again.
    setPreview({ ...preview, ...change });
    try {
      setPreview(await updatePreview(preview, change));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Import failed');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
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
        {summary.omitted > 0 && ` ${summary.omitted} invalid left out.`}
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
        Columns and cells the file leaves empty keep their saved values. Entries change only when
        you choose overwrite.
      </p>
      {preview.clearable.length > 0 && (
        <fieldset className="import-clear" disabled={busy}>
          <legend>Clear saved values where the file is blank</legend>
          {preview.clearable.map(({ column, label, entries }) => (
            <label className="check-line" key={column}>
              <input
                type="checkbox"
                checked={preview.clear.includes(column)}
                onChange={(event) =>
                  void update({
                    clear: event.target.checked
                      ? [...preview.clear, column]
                      : preview.clear.filter((item) => item !== column),
                  })
                }
              />
              {label} · {entries} {entries === 1 ? 'entry' : 'entries'}
            </label>
          ))}
        </fieldset>
      )}
      {preview.sharedPackNames.map(({ name, candidates }) => (
        <Field key={name} label={`Several packs are named “${name}”`}>
          <select
            disabled={busy}
            value={preview.packChoices[name] ?? ''}
            onChange={(event) =>
              setPreview({
                ...preview,
                packChoices: { ...preview.packChoices, [name]: event.target.value },
              })
            }
          >
            <option value="" disabled>
              Choose a pack…
            </option>
            {candidates.map((pack) => (
              <option key={pack.id} value={pack.id}>
                {pack.label}
              </option>
            ))}
            <option value="new">New pack</option>
          </select>
        </Field>
      ))}
      {removals > 0 && (
        <p className="notice" data-tone="warning" role="status">
          This import removes saved values from {removals} {removals === 1 ? 'entry' : 'entries'}.
          Each one names what it removes below.
        </p>
      )}
      <label className="check-line">
        <input
          type="checkbox"
          disabled={busy}
          checked={preview.keepOverwrittenArchived ?? false}
          onChange={(e) => setPreview({ ...preview, keepOverwrittenArchived: e.target.checked })}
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
          {removals > 0 && <option value="removals">Removing values</option>}
          {preview.rows.some((r) => r.kind === 'invalid') && (
            <option value="invalid">Invalid only</option>
          )}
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
              const changes = rowChanges(r, preview);
              const candidate = r.candidates.find((w) => w.id === r.targetId);
              return (
                <tr key={r.row}>
                  <td>{r.row}</td>
                  <td>
                    {r.word?.japanese ?? preview.source[r.row - 2]?.japanese ?? 'Invalid'}
                    {changes && (
                      <span className="import-changes">
                        {changes.removed.map((item) => (
                          <small className="error" key={item}>
                            Removes {item}
                          </small>
                        ))}
                        {changes.added.map((item) => (
                          <small key={item}>Adds {item}</small>
                        ))}
                        {changes.changed.map((item) => (
                          <small key={item}>Changes {item}</small>
                        ))}
                      </span>
                    )}
                  </td>
                  <td>
                    {r.omitted ? 'left out' : r.kind}
                    {r.error && <small className="error">{r.error}</small>}
                    {unresolvedDuplicate(r) && <small className="error">Choose a candidate</small>}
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
        . No changes are saved until you confirm.
      </p>
      {Object.entries(preview.sentenceRemovals)
        .slice(0, 20)
        .map(([id, removed]) => (
          <p className="error" key={id}>
            “{preview.examples.find((example) => example.id === id)?.japanese}” loses{' '}
            {removed.join(', ')}.
          </p>
        ))}
      {summary.invalid > 0 && (
        <div className="stack">
          <p className="muted">
            Correct invalid rows in the file, or leave them out and import the rest.
          </p>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => setPreview(omitInvalidRows(preview))}
          >
            Leave out {summary.invalid} invalid {summary.invalid === 1 ? 'row' : 'rows'}
          </Button>
        </div>
      )}
      <div className="dialog-actions">
        <Button variant="ghost" disabled={busy} onClick={() => onDone(false)}>
          {onReview ? 'Back' : 'Choose another source'}
        </Button>
        <Button
          disabled={
            busy ||
            !!preview.errors.length ||
            !!summary.invalid ||
            !!summary.unresolved ||
            undecidedPacks ||
            (!preview.examples.length && !summary.new && !summary.overwrite)
          }
          onClick={async () => {
            if (onReview) return onReview(preview);
            setBusy(true);
            setError('');
            try {
              await commitImport(preview);
              notify('Vocabulary imported. To undo it, open Import again.');
              onDone(true);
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
          {onReview ? 'Save choices' : 'Confirm import'}
        </Button>
      </div>
    </div>
  );
}
