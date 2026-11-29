import { useState } from 'react';
import { useApp } from '../app/context';
import { Button, Dialog, Field } from '../components/ui';
import { ImportDialog } from '../transfer/ImportDialog';
import type { Preview } from '../transfer/files';
import {
  generationPreview,
  generationPrompt,
  parseGeneration,
  type GeneratedEntry,
} from './generation';

export function ChatGPTSettings() {
  return (
    <section className="panel stack">
      <h2>ChatGPT vocabulary generation</h2>
      <p>
        Use Generate pack on Home or Packs to copy a prompt to ChatGPT, then review and import its
        JSON response. Your existing ChatGPT subscription stays separate from Supabase.
      </p>
      <details>
        <summary>Why direct sign-in is unavailable</summary>
        <p>
          The official open-source authorization flow requires a loopback listener and protected
          credentials outside browser storage. This PWA cannot provide them. Remotely hosted plan
          usage requires OpenAI approval; no hosted client registration is configured.
        </p>
        <a
          href="https://developers.openai.com/siwc/token-sharing-open-source"
          target="_blank"
          rel="noreferrer"
        >
          Official ChatGPT plan integration requirements
        </a>
      </details>
    </section>
  );
}

export function GeneratePack() {
  const { packs, words } = useApp();
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState({ description: '', count: 50, level: '', context: '' });
  const [destination, setDestination] = useState('');
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [response, setResponse] = useState('');
  const [entries, setEntries] = useState<GeneratedEntry[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [replace, setReplace] = useState<number[] | null>(null);
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const packName = packs.find((p) => p.id === destination)?.name ?? name;
  const perform = async (work: () => unknown | Promise<unknown>) => {
    setError('');
    setBusy(true);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not process response.');
    } finally {
      setBusy(false);
    }
  };
  const buildPrompt = (replacing: boolean) => {
    if (!request.description.trim()) {
      setError('Describe the vocabulary to generate.');
      return;
    }
    const excluded = [
      ...entries
        .filter((_, i) => !replacing || !selected.includes(i))
        .map((e) => `${e.japanese} (${e.reading})`),
      ...words
        .filter((w) => w.packIds.includes(destination))
        .map((w) => `${w.japanese} (${w.reading})`),
    ];
    setPrompt(
      generationPrompt(
        { ...request, count: replacing ? selected.length : request.count },
        excluded,
        replacing ? entries.filter((_, i) => selected.includes(i)) : [],
      ),
    );
    setReplace(replacing ? [...selected] : null);
    setCopied(false);
    setResponse('');
  };
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Generate pack
      </Button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value);
        }}
        title="Generate vocabulary pack"
      >
        <p>
          Copy a prompt into ChatGPT, paste its JSON response here, then review before importing.
          Nothing is sent automatically.
        </p>
        <div className="form-grid">
          <Field label="Vocabulary description">
            <textarea
              maxLength={5000}
              value={request.description}
              onChange={(e) => setRequest({ ...request, description: e.target.value })}
            />
          </Field>
          <Field label="Number of words (1–200 per batch)">
            <input
              type="number"
              min={1}
              max={200}
              value={request.count}
              onChange={(e) =>
                setRequest({
                  ...request,
                  count: Math.min(200, Math.max(1, Number(e.target.value))),
                })
              }
            />
          </Field>
          <Field label="Optional difficulty / level">
            <input
              maxLength={200}
              value={request.level}
              onChange={(e) => setRequest({ ...request, level: e.target.value })}
            />
          </Field>
          <Field label="Destination pack">
            <select value={destination} onChange={(e) => setDestination(e.target.value)}>
              <option value="">New pack</option>
              {packs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          {!destination && (
            <Field label="New pack name">
              <input maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
          )}
          <Field label="Optional source text / context">
            <textarea
              maxLength={20000}
              value={request.context}
              onChange={(e) => setRequest({ ...request, context: e.target.value })}
            />
          </Field>
        </div>
        <div className="inline">
          <Button onClick={() => buildPrompt(false)}>Prepare batch prompt</Button>
          <Button variant="secondary" disabled={!selected.length} onClick={() => buildPrompt(true)}>
            Regenerate selected (prompt)
          </Button>
        </div>
        {prompt && (
          <div className="stack">
            <Field label="ChatGPT prompt">
              <textarea readOnly value={prompt} rows={6} />
            </Field>
            <div className="inline">
              <Button
                variant="secondary"
                onClick={() =>
                  perform(async () => {
                    await navigator.clipboard.writeText(prompt);
                    setCopied(true);
                  })
                }
              >
                {copied ? 'Copied prompt' : 'Copy prompt'}
              </Button>
              <a href="https://chatgpt.com/" target="_blank" rel="noreferrer">
                Open ChatGPT
              </a>
            </div>
          </div>
        )}
        <Field label="ChatGPT JSON response">
          <textarea
            rows={5}
            maxLength={2000000}
            value={response}
            onChange={(e) => setResponse(e.target.value)}
          />
        </Field>
        <Button
          disabled={busy || !response.trim()}
          onClick={() =>
            perform(() => {
              const parsed = parseGeneration(response);
              if (replace && parsed.length !== replace.length)
                throw new Error(
                  `Replacement must contain ${replace.length} entries. Existing preview is preserved.`,
                );
              const next = replace
                ? entries.map((entry, i) =>
                    replace.includes(i) ? parsed[replace.indexOf(i)] : entry,
                  )
                : [...entries, ...parsed];
              if (next.length > 200)
                throw new Error('Import this batch before adding more than 200 entries.');
              setEntries(next);
              setSelected(next.map((_, i) => i));
              setResponse('');
              setReplace(null);
            })
          }
        >
          Validate and preview response
        </Button>
        {!!entries.length && (
          <>
            <p>
              {entries.length} entries · {selected.length} selected. Generation can be incomplete;
              accuracy requires your review.
            </p>
            <div className="generation-entries">
              {entries.map((entry, i) => (
                <details key={i} className="panel">
                  <summary>
                    {entry.japanese} · {entry.reading} · {entry.meanings.join(' / ')}
                  </summary>
                  <label className="check-line">
                    <input
                      type="checkbox"
                      checked={selected.includes(i)}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked ? [...selected, i] : selected.filter((n) => n !== i),
                        )
                      }
                    />
                    Import / regenerate entry {i + 1}
                  </label>
                  {(
                    ['japanese', 'reading', 'meanings', 'sentence', 'translation', 'notes'] as const
                  ).map((key) => (
                    <Field key={key} label={`${key} · entry ${i + 1}`}>
                      <textarea
                        value={key === 'meanings' ? entry.meanings.join('\n') : entry[key]}
                        onChange={(e) =>
                          setEntries(
                            entries.map((value, n) =>
                              n === i
                                ? {
                                    ...value,
                                    [key]:
                                      key === 'meanings'
                                        ? e.target.value.split('\n')
                                        : e.target.value,
                                  }
                                : value,
                            ),
                          )
                        }
                      />
                    </Field>
                  ))}
                </details>
              ))}
            </div>
            <Button
              disabled={busy || !selected.length}
              onClick={() =>
                perform(async () => {
                  if (!destination && packs.some((p) => p.name === name.trim()))
                    throw new Error(
                      'A pack has this name. Select it explicitly as the destination.',
                    );
                  setPreview(
                    await generationPreview(
                      entries.filter((_, i) => selected.includes(i)),
                      packName,
                    ),
                  );
                })
              }
            >
              Review duplicates and import
            </Button>
          </>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <Button variant="ghost" onClick={() => setOpen(false)}>
          Close generation
        </Button>
      </Dialog>
      {preview && (
        <ImportDialog
          open
          initialPreview={preview}
          onClose={() => setPreview(undefined)}
          onImported={() => {
            setPreview(undefined);
            setEntries([]);
            setSelected([]);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}
