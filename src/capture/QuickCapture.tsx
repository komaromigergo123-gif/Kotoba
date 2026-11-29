import { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Dialog, Field } from '../components/ui';
import { JapaneseInput, finalizeKana } from '../components/JapaneseInput';
import { WordForm } from '../components/WordForm';
import { now, uid, wordSchema, type Word } from '../domain/models';
import { useShortcuts, useShortcutLabel } from '../practice/shortcuts';
import { captureCandidates, saveCapture } from './service';
import { savePracticeWord } from '../practice/editing';
import { useLocation } from 'react-router-dom';
import { protectedAnswers } from '../practice/readings';
import { speech } from '../pronunciation/speech';

export const openQuickCapture = (packId?: string) =>
  window.dispatchEvent(new CustomEvent('kotoba-quick-add', { detail: packId }));
const lines = (s: FormDataEntryValue | null) =>
  String(s ?? '')
    .split('\n')
    .map((v) => v.trim())
    .filter(Boolean);
export function QuickCapture() {
  const { packs, settings, sessions, notify, run } = useApp();
  const location = useLocation();
  const protectedPractice = sessions.some(
    (s) =>
      s.status === 'active' &&
      protectedAnswers(s.config) &&
      (s.guided
        ? location.pathname === `/packs/${s.guided.packId}/learn`
        : location.pathname === '/practice'),
  );
  const [open, setOpen] = useState(false);
  const [pack, setPack] = useState('');
  const [reading, setReading] = useState('');
  const [candidates, setCandidates] = useState<Word[]>([]);
  const [pending, setPending] = useState<Word>();
  const [edit, setEdit] = useState<Word>();
  const [another, setAnother] = useState(false);
  const [busy, setBusy] = useState(false);
  const [newPack, setNewPack] = useState('');
  const [formKey, setFormKey] = useState(0);
  const first = useRef<HTMLInputElement>(null);
  const readingInput = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const key = useShortcutLabel();
  const launch = (packId?: string) => {
    if (protectedPractice) return;
    speech.cancel();
    setPack(packId ?? settings.lastCapturePackId ?? '');
    setReading('');
    setPending(undefined);
    setCandidates([]);
    setEdit(undefined);
    setNewPack('');
    setFormKey((n) => n + 1);
    setOpen(true);
  };
  useEffect(() => {
    const handler = (event: Event) => launch((event as CustomEvent<string>).detail);
    window.addEventListener('kotoba-quick-add', handler);
    return () => window.removeEventListener('kotoba-quick-add', handler);
  });
  useEffect(() => {
    if (open) first.current?.focus();
  }, [open, formKey]);
  useShortcuts({ quickAdd: !open && !protectedPractice ? () => launch() : undefined });
  async function save(word: Word, more: boolean, existingId?: string) {
    const result = await saveCapture(word, pack, newPack, existingId);
    notify(existingId ? 'Existing entry added to pack.' : 'Word saved.');
    setPack(result.packId);
    setNewPack('');
    setPending(undefined);
    setCandidates([]);
    if (more) {
      setReading('');
      setFormKey((n) => n + 1);
    } else setOpen(false);
  }
  const resolve = (existingId?: string) =>
    void run(async () => {
      if (!pending || lock.current) return;
      lock.current = true;
      setBusy(true);
      try {
        await save(pending, another, existingId);
      } finally {
        lock.current = false;
        setBusy(false);
      }
    });
  if (protectedPractice) return null;
  return (
    <>
      <Button variant="ghost" className="global-quick-add" onClick={() => launch()}>
        <Plus size={17} />
        Quick add{key('quickAdd') && <kbd>{key('quickAdd')}</kbd>}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title="Quick add vocabulary">
        {edit ? (
          <WordForm word={edit} save={savePracticeWord} onClose={() => setEdit(undefined)} />
        ) : (
          <form
            key={formKey}
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              if (lock.current || pending) return;
              const form = new FormData(event.currentTarget);
              const more =
                (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'another';
              void run(async () => {
                lock.current = true;
                setBusy(true);
                try {
                  const word = wordSchema.parse({
                    id: uid(),
                    japanese: form.get('japanese'),
                    reading: finalizeKana(reading, settings.kanaInput?.reading ?? true),
                    meanings: lines(form.get('meanings')),
                    notes: form.get('notes') ?? '',
                    source: form.get('source') ?? '',
                    partOfSpeech: form.get('pos') ?? '',
                    jlpt: form.get('jlpt') ?? '',
                    readings: lines(form.get('readings')),
                    acceptedJapanese: lines(form.get('variants')),
                    tags: String(form.get('tags') ?? '')
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                    createdAt: now(),
                    updatedAt: now(),
                  });
                  const found = await captureCandidates(word);
                  if (found.length) {
                    setCandidates(found);
                    setPending(word);
                    setAnother(more);
                  } else await save(word, more);
                } finally {
                  lock.current = false;
                  setBusy(false);
                }
              });
            }}
          >
            <Field label="Japanese written form *">
              <input ref={first} name="japanese" required lang="ja" autoFocus />
            </Field>
            <Field label="Kana reading *">
              <JapaneseInput
                inputRef={readingInput}
                onToggle={() => {}}
                aria-label="Kana reading"
                enabled={settings.kanaInput?.reading ?? true}
                value={reading}
                onValueChange={setReading}
                required
                lang="ja"
              />
            </Field>
            <Field label="English meanings · one per line *">
              <textarea name="meanings" required />
            </Field>
            <Field label="Destination pack">
              <select
                value={pack}
                onChange={(e) => {
                  setPack(e.target.value);
                  setNewPack('');
                }}
              >
                <option value="">No pack</option>
                {packs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                <option value="new">Create new pack…</option>
              </select>
            </Field>
            {pack === 'new' && (
              <Field label="New pack name">
                <input required value={newPack} onChange={(e) => setNewPack(e.target.value)} />
              </Field>
            )}
            <details>
              <summary>Advanced</summary>
              <div className="stack">
                <Field label="Accepted Japanese variants · one per line">
                  <textarea name="variants" />
                </Field>
                <Field label="Alternate readings · one per line">
                  <textarea name="readings" />
                </Field>
                <Field label="Part of speech">
                  <input name="pos" />
                </Field>
                <Field label="JLPT level">
                  <select name="jlpt">
                    <option value="">Unspecified</option>
                    {['N5', 'N4', 'N3', 'N2', 'N1'].map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Tags · comma separated">
                  <input name="tags" />
                </Field>
                <Field label="Source">
                  <input name="source" />
                </Field>
                <Field label="Notes">
                  <textarea name="notes" />
                </Field>
              </div>
            </details>
            {!!candidates.length && (
              <div className="stack" role="status">
                <p>Matching written form and reading. Choose the intended sense.</p>
                {candidates.map((w) => (
                  <div key={w.id}>
                    <p>
                      {w.japanese} · {w.reading} · {w.meanings.join(' / ')} ·{' '}
                      {w.archived ? 'Archived' : 'Active'}
                    </p>
                    <div className="inline">
                      <Button type="button" disabled={busy} onClick={() => resolve(w.id)}>
                        {w.archived ? 'Restore & add to pack' : 'Use existing entry'}
                      </Button>
                      <Button type="button" variant="ghost" onClick={() => setEdit(w)}>
                        Edit existing entry
                      </Button>
                    </div>
                  </div>
                ))}
                <Button type="button" disabled={busy} variant="secondary" onClick={() => resolve()}>
                  Create separate entry
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setPending(undefined);
                    setCandidates([]);
                  }}
                >
                  Back to form
                </Button>
              </div>
            )}
            {!pending && (
              <div className="dialog-actions">
                <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy} value="another">
                  Save and add another
                </Button>
                <Button type="submit" disabled={busy} value="close">
                  Save and close
                </Button>
              </div>
            )}
          </form>
        )}
      </Dialog>
    </>
  );
}
