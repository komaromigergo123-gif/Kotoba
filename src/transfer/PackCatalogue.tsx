import { useEffect, useState } from 'react';
import { z } from 'zod';
import { Button, Dialog, Field } from '../components/ui';
import { db } from '../db/database';
import { previewPackJSON, type PackPreview } from './packImport';

const base = `${import.meta.env.BASE_URL}packs/`;
const catalogueSchema = z.strictObject({
  version: z.literal(1),
  packs: z.array(
    z.strictObject({
      file: z.string().regex(/^[a-z0-9-]+\.kotoba\.json$/),
      name: z.string().min(1),
      description: z.string().optional(),
      wordCount: z.number().int().nonnegative(),
    }),
  ),
});
type Listing = z.infer<typeof catalogueSchema>['packs'];
async function get(path: string, signal?: AbortSignal) {
  const response = await fetch(base + path, { signal });
  if (!response.ok) throw new Error('The pack catalogue could not be loaded.');
  return response;
}
export function PackCatalogue({
  onClose,
  onPreview,
}: {
  onClose: () => void;
  onPreview: (preview: PackPreview) => void;
}) {
  const [listing, setListing] = useState<Listing>();
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void get('index.json', controller.signal)
      .then(async (response) => {
        setListing(catalogueSchema.parse(await response.json()).packs);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError('The pack catalogue is unavailable. Try again when online.');
      });
    return () => controller.abort();
  }, []);
  const results = listing?.filter((pack) =>
    pack.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  );
  return (
    <Dialog open onOpenChange={busy ? () => {} : onClose} title="Downloadable packs">
      <div className="stack">
        <Field label="Search the catalogue">
          <input value={search} onChange={(event) => setSearch(event.target.value)} />
        </Field>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {!listing && !error && <p role="status">Loading packs…</p>}
        {results?.length === 0 && <p>No matching packs.</p>}
        {results?.map((pack) => (
          <section key={pack.file} className="stack">
            <h3>{pack.name}</h3>
            {pack.description && <p>{pack.description}</p>}
            <p className="muted">
              {pack.wordCount} {pack.wordCount === 1 ? 'word' : 'words'}
            </p>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError('');
                try {
                  const [file, library] = await Promise.all([get(pack.file), db.words.toArray()]);
                  onPreview(previewPackJSON(await file.text(), library));
                } catch (reason) {
                  setError(reason instanceof Error ? reason.message : 'Could not read the pack.');
                } finally {
                  setBusy(false);
                }
              }}
            >
              Preview {pack.name}
            </Button>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
