import { useState } from 'react';
import { Button, Dialog } from '../components/ui';
import { useApp } from '../app/context';
import { readImport, commitImport, exportVocabulary, type Preview } from './files';
export function ImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { run, notify } = useApp();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const invalid = preview?.rows.some((r) => r.kind === 'invalid') || !!preview?.errors.length;
  return (
    <Dialog open={open} onOpenChange={onClose} title="Import your vocabulary">
      <p className="muted">
        UTF-8 CSV or XLSX · up to 10 MB / 10,000 rows. Multiple values use JSON arrays, for example
        ["eat","to eat"]. Stable IDs preserve your practice history.
      </p>
      <Button variant="secondary" onClick={() => run(() => exportVocabulary('xlsx', true))}>
        Download Excel template
      </Button>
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
            try {
              setPreview(await readImport(file));
            } catch (e) {
              setPreview(null);
              setError(e instanceof Error ? e.message : 'Import failed');
            } finally {
              setBusy(false);
            }
          }}
        />
      </label>
      {busy && <p>Reading spreadsheet…</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {preview && (
        <>
          <div className="import-counts">
            {['new', 'update', 'unchanged', 'duplicate', 'invalid'].map((k) => (
              <span key={k}>
                {preview.rows.filter((r) => r.kind === k).length} {k}
              </span>
            ))}
          </div>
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
                {preview.rows.map((r, i) => (
                  <tr key={r.row}>
                    <td>{r.row}</td>
                    <td>{r.word?.japanese ?? 'Invalid'}</td>
                    <td>
                      {r.kind}
                      {r.error && <small className="error">{r.error}</small>}
                    </td>
                    <td>
                      {r.kind !== 'invalid' && (
                        <>
                          <select
                            aria-label={`Import action row ${r.row}`}
                            value={r.action}
                            onChange={(e) => {
                              const rows = [...preview.rows];
                              rows[i] = {
                                ...r,
                                action: e.target.value as typeof r.action,
                                targetId: r.targetId ?? r.candidates[0]?.id,
                              };
                              setPreview({ ...preview, rows });
                            }}
                          >
                            <option value="skip">Skip</option>
                            {r.kind !== 'update' && r.kind !== 'unchanged' && (
                              <option value="new">Create separate entry</option>
                            )}
                            {(r.kind === 'update' ||
                              r.kind === 'unchanged' ||
                              r.candidates.length > 0) && (
                              <option value="update">Update existing entry</option>
                            )}
                          </select>
                          {r.kind === 'duplicate' && r.action === 'update' && (
                            <select
                              aria-label={`Resolve duplicate row ${r.row}`}
                              value={r.targetId ?? r.candidates[0]?.id}
                              onChange={(e) => {
                                const rows = [...preview.rows];
                                rows[i] = { ...r, targetId: e.target.value };
                                setPreview({ ...preview, rows });
                              }}
                            >
                              {r.candidates.map((w) => (
                                <option key={w.id} value={w.id}>
                                  {w.japanese} · {w.meanings.join(', ')}
                                </option>
                              ))}
                            </select>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted">
            {preview.examples.length} example sentences. No changes are saved until you confirm.
            Invalid rows must be corrected in the source file.
          </p>
          <Button
            disabled={
              busy ||
              invalid ||
              (!preview.examples.length && !preview.rows.some((r) => r.action !== 'skip'))
            }
            onClick={async () => {
              setBusy(true);
              try {
                await commitImport(preview);
                notify('Vocabulary imported. Existing answer history preserved.');
                setPreview(null);
                onClose();
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Import failed');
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
