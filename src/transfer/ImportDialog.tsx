import { BatchReview } from './BatchReview';
import { droppedFiles, preflight, type BatchItem, type Source } from './batch';
import { FolderOpen, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../app/context';
import { formatWhen } from '../app/when';
import { useConfirm } from '../components/ConfirmDialog';
import { ActionDialog, Button, Dialog, Field } from '../components/ui';
import { db } from '../db/database';
import { installContextExamples } from '../domain/contextExamples';
import { installStarter } from '../domain/starter';
import { detectFile, detectText, type DetectedImport } from './detectImport';
import { EntriesPreview } from './EntriesPreview';
import { exportVocabulary, previewSpreadsheet, type Preview } from './files';
import { LibraryPreview } from './LibraryPreview';
import { packFromSpreadsheet, previewEntries, reviewPack, type PackPreview } from './packImport';
import { detectList, droppedSentences, listEntries, listRoles, mappingProblem } from './plainList';
import type { ListRole, WordList } from './plainList';
import { readRollback, undoImport } from './rollback';

type Spreadsheet = Extract<DetectedImport, { kind: 'spreadsheet' }>;
type Step =
  | { kind: 'columns'; name: string; list: WordList }
  | { kind: 'library'; preview: Preview; sheet: Spreadsheet }
  | { kind: 'entries'; preview: PackPreview; sheet?: Spreadsheet; list?: WordList };

const readLibrary = () => Promise.all([db.words.toArray(), db.examples.toArray()]);

/**
 * The one Import window (v0.17.0, decision 49), opened from Vocabulary, Packs, a pack and an
 * empty Home. It detects packs, Kotoba spreadsheets and ordinary word lists, shows how a list's
 * columns are read, and previews the result before anything is saved.
 */
export function ImportDialog({
  onClose,
  updateLibrary = false,
  defaultFolderId,
  defaultPackId,
}: {
  onClose: () => void;
  /** Vocabulary opens a Kotoba spreadsheet as a library update; Packs as pack content. */
  updateLibrary?: boolean;
  defaultFolderId?: string;
  defaultPackId?: string;
}) {
  const reading = useRef<AbortController | null>(null);
  useEffect(() => () => reading.current?.abort(), []);
  const [batch, setBatch] = useState<BatchItem[]>();
  const [step, setStep] = useState<Step>();
  const [pasted, setPasted] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function attempt(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not read this file.');
    } finally {
      setBusy(false);
    }
  }
  async function openSheet(sheet: Spreadsheet, library: boolean) {
    const preview = await previewSpreadsheet(sheet.source);
    setStep(
      library
        ? { kind: 'library', preview, sheet }
        : { kind: 'entries', preview: await packFromSpreadsheet(preview, sheet.name), sheet },
    );
  }
  const process = (load: () => DetectedImport | Promise<DetectedImport>) =>
    attempt(async () => {
      const detected = await load();
      if (detected.kind === 'list')
        setStep({ kind: 'columns', name: detected.name, list: detected.list });
      else if (detected.kind === 'spreadsheet') await openSheet(detected, updateLibrary);
      else if (detected.kind === 'entries')
        setStep({
          kind: 'entries',
          preview: await previewEntries(detected.name, detected.vocabulary),
        });
      else
        setStep({ kind: 'entries', preview: reviewPack(detected.pack, ...(await readLibrary())) });
    });
  const done = (imported: boolean) => (imported ? onClose() : setStep(undefined));
  const sheet = step && 'sheet' in step ? step.sheet : undefined;

  return (
    <Dialog open onOpenChange={busy ? () => {} : onClose} title="Import">
      <div className="stack import-dialog">
        {batch && (
          <BatchReview
            items={batch}
            folderId={defaultFolderId}
            packId={defaultPackId}
            back={() => setBatch(undefined)}
            close={onClose}
            busy={busy}
            run={attempt}
          />
        )}
        {!step && !batch && (
          <ImportSource
            busy={busy}
            pasted={pasted}
            onPasted={setPasted}
            onFiles={(input) =>
              void attempt(async () => {
                const files = await input;
                if (!files.length) throw new Error('No files found.');
                if (
                  files.length === 1 &&
                  !files[0].path.includes('/') &&
                  !/\.zip$/i.test(files[0].file.name)
                )
                  await process(() => detectFile(files[0].file));
                else {
                  const controller = new AbortController();
                  reading.current = controller;
                  const items = await preflight(files, updateLibrary, controller.signal);
                  if (!controller.signal.aborted) setBatch(items);
                  reading.current = null;
                }
              })
            }
            onText={() => void process(() => detectText(pasted))}
            onClose={onClose}
            onError={setError}
          />
        )}
        {busy && <p role="status">{batch ? 'Importing selected files…' : 'Reading words…'}</p>}
        {busy && !batch && (
          <Button
            variant="ghost"
            onClick={() => {
              reading.current?.abort();
              onClose();
            }}
          >
            Cancel
          </Button>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {sheet && (
          <Field label="Use this spreadsheet to">
            <select
              disabled={busy}
              value={step?.kind}
              onChange={(event) =>
                void attempt(() => openSheet(sheet, event.target.value === 'library'))
              }
            >
              <option value="library">Update your library</option>
              <option value="entries">Add words to a pack</option>
            </select>
          </Field>
        )}
        {step?.kind === 'columns' && (
          <ColumnMapping
            list={step.list}
            busy={busy}
            onChange={(list) => setStep({ ...step, list })}
            onBack={() => setStep(undefined)}
            onContinue={() =>
              void attempt(async () => {
                const entries = listEntries(step.list, await db.words.toArray());
                setStep({
                  kind: 'entries',
                  preview: await previewEntries(step.name, entries),
                  list: step.list,
                });
              })
            }
          />
        )}
        {step?.kind === 'library' && (
          <LibraryPreview key="library" initial={step.preview} onDone={done} />
        )}
        {step?.kind === 'entries' && (
          <EntriesPreview
            key="entries"
            initial={step.preview}
            defaultFolderId={defaultFolderId}
            defaultPackId={defaultPackId}
            onChangeColumns={
              step.list &&
              (() => setStep({ kind: 'columns', name: step.preview.name, list: step.list! }))
            }
            onDone={done}
          />
        )}
      </div>
    </Dialog>
  );
}

function ImportSource({
  busy,
  pasted,
  onPasted,
  onFiles,
  onText,
  onClose,
  onError,
}: {
  busy: boolean;
  pasted: string;
  onPasted: (text: string) => void;
  onFiles: (files: Source[] | Promise<Source[]>) => void;
  onText: () => void;
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const { run, notify } = useApp();
  const [confirm, confirmation] = useConfirm();
  const collect = (input: HTMLInputElement) => {
    const files = Array.from(input.files ?? [], (file) => ({
      file,
      path: file.webkitRelativePath || file.name,
    }));
    input.value = '';
    if (files.length) onFiles(files);
  };
  const rollback = useLiveQuery(readRollback, []);
  async function addStarter(install: () => Promise<void>, message: string) {
    try {
      await install();
      notify(message);
      onClose();
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : 'Could not add the starter content.');
    }
  }
  return (
    <>
      <label
        className="upload-zone"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          if (!busy) onFiles(droppedFiles(event.dataTransfer));
        }}
      >
        <Upload size={23} aria-hidden="true" />
        <strong>Choose files or drop them here</strong>
        <small>Kotoba packs or ZIP archives, Excel or CSV spreadsheets, or plain word lists</small>
        <input
          type="file"
          aria-label="Import file"
          accept=".zip,.kotoba.json,.json,.xlsx,.csv,.tsv,.txt"
          disabled={busy}
          multiple
          onChange={(event) => collect(event.currentTarget)}
        />
      </label>
      {'webkitdirectory' in document.createElement('input') && (
        <label className="folder-picker">
          <FolderOpen size={19} aria-hidden="true" />
          Choose a folder
          <input
            type="file"
            aria-label="Import folder"
            ref={(el) => {
              if (el) el.webkitdirectory = true;
            }}
            disabled={busy}
            onChange={(event) => collect(event.currentTarget)}
          />
        </label>
      )}
      <Field label="Or paste words">
        <textarea
          rows={4}
          placeholder={'食べる, たべる, to eat\n水, みず, water'}
          value={pasted}
          onChange={(event) => onPasted(event.target.value)}
        />
      </Field>
      <div className="inline">
        <Button variant="secondary" disabled={busy || !pasted.trim()} onClick={onText}>
          Preview words
        </Button>
        <ActionDialog title="Import format" label="Import format">
          <p>
            A word list needs the Japanese and an English meaning, one word per row. Separate
            several meanings with semicolons. Readings can have their own column or follow the word:
            食べる（たべる）.
          </p>
          <p>
            Kotoba spreadsheets also hold IDs, tags, packs, notes and sentences. Values are plain
            text separated by semicolons or JSON lists: ["water","drinking water"]. Rows with an ID
            update that word; empty cells and missing columns keep what is saved.
          </p>
          <p>
            In the Sentences worksheet, segments states the blank as JSON. Two packs with the same
            name are written as Folder/Pack.
          </p>
          <p>Up to 10 MB and 10,000 rows. Formulas are not accepted.</p>
          <Button
            variant="secondary"
            onClick={() => void run(() => exportVocabulary('xlsx', true))}
          >
            Download Excel template
          </Button>
        </ActionDialog>
      </div>
      {rollback && (
        <div className="import-last">
          <span>
            <strong>Last import</strong>
            <small>
              {rollback.label} · {formatWhen(rollback.at)}
            </small>
          </span>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() =>
              void confirm({
                title: 'Undo the last import?',
                message:
                  'Words, sentences and packs it added are removed, and entries it changed return to their earlier content.',
                confirmLabel: 'Undo import',
                destructive: true,
                action: () =>
                  undoImport().then(
                    () => notify('The last import was undone.'),
                    (reason: unknown) =>
                      onError(reason instanceof Error ? reason.message : 'Could not undo.'),
                  ),
              })
            }
          >
            Undo import
          </Button>
        </div>
      )}
      {/* Kotoba's optional starter content (moved from Data & backups in v0.16.6). */}
      <section className="stack starter-offer" aria-labelledby="starter-offer">
        <h3 id="starter-offer">Kotoba starter content</h3>
        <p className="muted">
          Optional example packs and sentences, added beside your own words. Existing words and
          progress are kept, and adding them again changes nothing.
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
      {confirmation}
    </>
  );
}

/** How a plain list's columns are read, with sample values; every column can be changed. */
function ColumnMapping({
  list,
  busy,
  onChange,
  onBack,
  onContinue,
}: {
  list: WordList;
  busy: boolean;
  onChange: (list: WordList) => void;
  onBack: () => void;
  onContinue: () => void;
}) {
  const problem = mappingProblem(list);
  const rows = list.header ? list.cells.slice(1) : list.cells;
  const dropped = problem ? 0 : droppedSentences(list);
  return (
    <>
      <p>
        {rows.length} {rows.length === 1 ? 'word' : 'words'} found. Check what each column holds.
      </p>
      <label className="check-line">
        <input
          type="checkbox"
          checked={list.header}
          onChange={(event) =>
            onChange(
              event.target.checked
                ? { ...list, header: true }
                : { ...list, header: false, roles: detectList(list.cells).roles },
            )
          }
        />
        The first row names the columns
      </label>
      <ol className="import-columns">
        {list.roles.map((role, i) => (
          <li key={i}>
            <Field label={`Column ${i + 1}${list.header ? ` · ${list.cells[0][i]}` : ''}`}>
              <select
                value={role}
                onChange={(event) =>
                  onChange({
                    ...list,
                    roles: list.roles.map((item, at) =>
                      at === i ? (event.target.value as ListRole) : item,
                    ),
                  })
                }
              >
                {(Object.keys(listRoles) as ListRole[]).map((value) => (
                  <option key={value} value={value}>
                    {listRoles[value]}
                  </option>
                ))}
              </select>
            </Field>
            <p className="muted import-samples">
              {rows
                .map((row) => row[i])
                .filter(Boolean)
                .slice(0, 3)
                .join(' · ')}
            </p>
          </li>
        ))}
      </ol>
      {dropped > 0 && (
        <p className="muted">
          {dropped} example {dropped === 1 ? 'sentence has' : 'sentences have'} no translation and{' '}
          {dropped === 1 ? 'is' : 'are'} left out.
        </p>
      )}
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      <div className="dialog-actions">
        <Button variant="ghost" disabled={busy} onClick={onBack}>
          Choose another source
        </Button>
        <Button disabled={busy || !!problem || !rows.length} onClick={onContinue}>
          Preview import
        </Button>
      </div>
    </>
  );
}
