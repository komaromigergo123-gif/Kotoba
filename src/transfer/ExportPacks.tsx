import { useEffect, useRef, useState } from 'react';
import { Button, Dialog, Field } from '../components/ui';
import type { Pack, PackFolder } from '../domain/models';
import { packLabels, unfiledName } from '../domain/packLabels';
import { archiveJob } from './archiveJob';
import { download } from './download';
import { archiveFileName } from './packFormat';

export function ExportPacks({
  packs,
  folders,
  current,
  folderOnly,
  close,
}: {
  packs: Pack[];
  folders: PackFolder[];
  current?: PackFolder | null;
  folderOnly: boolean;
  close: () => void;
}) {
  const [scope, setScope] = useState(folderOnly ? 'folder' : 'all');
  const [selected, setSelected] = useState<string[]>([]);
  const [hiddenNotes, shareNotes] = useState(false);
  const [inactive, shareInactive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const labels = packLabels(packs, folders);
  const ids = packs
    .filter(
      (p) =>
        scope === 'all' ||
        (scope === 'folder' ? p.folderId === current?.id : selected.includes(p.id)),
    )
    .map((p) => p.id);
  async function save() {
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      const bytes = await archiveJob(
        { ids, options: { inactive, hiddenNotes } },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const name = scope === 'folder' ? (current?.name ?? unfiledName) : '';
      download(bytes, archiveFileName(name), 'application/zip');
      close();
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : 'Could not export these packs.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open title="Export packs" onOpenChange={close}>
      <div className="stack">
        <fieldset className="stack" disabled={busy}>
          <Field label="Packs to export">
            <select value={scope} onChange={(event) => setScope(event.target.value)}>
              <option value="all">All packs</option>
              {current !== undefined && (
                <option value="folder">Current folder · {current?.name ?? unfiledName}</option>
              )}
              <option value="selected">Select packs</option>
            </select>
          </Field>
          {scope === 'selected' && (
            <div className="archive-list stack">
              {packs.map((pack) => (
                <label key={pack.id} className="check-line">
                  <input
                    type="checkbox"
                    checked={selected.includes(pack.id)}
                    onChange={(event) =>
                      setSelected(
                        event.target.checked
                          ? [...selected, pack.id]
                          : selected.filter((id) => id !== pack.id),
                      )
                    }
                  />
                  <span>{labels.get(pack.id)}</span>
                </label>
              ))}
            </div>
          )}
          <p>
            One ZIP with individual pack files and their folders. Study progress and settings stay
            private.
          </p>
          <label className="check-line">
            <input
              type="checkbox"
              checked={hiddenNotes}
              onChange={(e) => shareNotes(e.target.checked)}
            />
            Include hidden notes
          </label>
          {hiddenNotes && <p className="muted">Anyone who opens the ZIP can read hidden notes.</p>}
          <label className="check-line">
            <input
              type="checkbox"
              checked={inactive}
              onChange={(e) => shareInactive(e.target.checked)}
            />
            Include inactive words (archived or excluded)
          </label>
          {inactive && <p className="muted">Newly imported words will be active.</p>}
        </fieldset>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="inline">
          <Button disabled={busy || !ids.length} onClick={() => void save()}>
            {busy
              ? 'Preparing ZIP…'
              : `Download ZIP · ${ids.length} ${ids.length === 1 ? 'pack' : 'packs'}`}
          </Button>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
