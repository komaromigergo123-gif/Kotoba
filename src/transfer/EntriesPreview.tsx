import { useMemo, useState } from 'react';
import { packHints } from './packQuality';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../app/context';
import { FolderOptions } from '../components/FolderOptions';
import { Button, Field } from '../components/ui';
import { db } from '../db/database';
import { packLabels } from '../domain/packLabels';
import type { Correction } from './corrections';
import {
  canAddMeaning,
  combineNewRows,
  describeAction,
  importPackWithReceipt,
  packSummary,
  reviewPack,
  senseMatches,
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
const words = (count: number) => `${count} ${count === 1 ? 'word' : 'words'}`;

/** A kana or missing reading typed beside the entry that needs it. */
function ReadingField({ label, onApply }: { label: string; onApply: (reading: string) => void }) {
  const [reading, setReading] = useState('');
  const apply = () => reading.trim() && onApply(reading.trim());
  return (
    <div className="import-reading">
      <Field label={label}>
        <input
          lang="ja"
          autoComplete="off"
          value={reading}
          onChange={(event) => setReading(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            event.preventDefault();
            apply();
          }}
        />
      </Field>
      <Button variant="secondary" disabled={!reading.trim()} onClick={apply}>
        Use reading
      </Button>
    </div>
  );
}

/** What a corrected file changes in one word, before and after. */
function Corrections({ correction }: { correction: Correction }) {
  return (
    <ul className="import-corrections">
      {correction.changes.map((change, i) => (
        <li key={i}>
          <span className="muted">{change.what}</span>
          {change.before && <del>{change.before}</del>}
          {change.after ? <ins>{change.after}</ins> : <span className="muted">Removed</span>}
        </li>
      ))}
    </ul>
  );
}

/** Preview of entries joining a new pack, an existing pack or the library (v0.17.0). */
export function EntriesPreview({
  initial,
  archive,
  defaultFolderId,
  defaultPackId,
  onChangeColumns,
  onDone,
  onReview,
}: {
  initial: PackPreview;
  archive?: boolean;
  defaultFolderId?: string;
  defaultPackId?: string;
  onChangeColumns?: () => void;
  onReview?: (preview: PackPreview) => void;
  onDone: (imported: boolean) => void;
}) {
  const { notify, packs } = useApp();
  const folderRows = useLiveQuery(() => db.folders.toArray(), []);
  const folders = useMemo(() => folderRows ?? [], [folderRows]);
  const [folderId, setFolderId] = useState(defaultFolderId ?? '');
  const [destination, setDestination] = useState(defaultPackId ?? 'new');
  const [preview, setPreview] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<{ index: number; json: string }>();
  const labels = useMemo(() => packLabels(packs, folders), [packs, folders]);
  const target = packs.find((pack) => pack.id === destination);
  const summary = packSummary(preview);
  // Meanings the file leaves without a sentence; a note for the author, never a blocker (v0.17.6).
  const bare = useMemo(() => {
    const active = preview.rows.flatMap((row, index) =>
      row.entry && !row.excluded ? [{ entry: row.entry, index }] : [],
    );
    return new Set(
      packHints(active.map((row) => row.entry))
        .filter(({ kind }) => kind === 'missing' || kind === 'missing-meaning')
        .map(({ entry }) => active[entry - 1].index),
    );
  }, [preview.rows]);
  const show = (value: string) => {
    setFilter(value);
    setPage(0);
  };
  function change(index: number, patch: Partial<ImportRow>) {
    setPreview({
      ...preview,
      rows: preview.rows.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    });
  }
  /** Replaces one entry and reviews the file again, keeping the other rows' decisions. */
  function correct(index: number, value: unknown) {
    const reviewed = reviewPack(
      {
        ...preview,
        vocabulary: preview.rows.map((row, i) => (i === index ? value : row.raw)),
      },
      preview.library,
      preview.examples,
    );
    setPreview({
      ...reviewed,
      rows: reviewed.rows.map((row, i) => {
        const old = preview.rows[i];
        return i !== index && old.status === row.status && old.withinFile === row.withinFile
          ? {
              ...row,
              action: old.action,
              targetId: old.targetId,
              senseMap: old.senseMap,
              excluded: old.excluded,
            }
          : row;
      }),
    });
    setEditing(undefined);
    setError('');
  }
  const rows = preview.rows
    .map((row, i) => ({ row, i }))
    .filter(
      ({ row, i }) =>
        filter === 'all' ||
        (filter === 'undecided'
          ? !row.excluded && row.action === 'skip' && !['existing', 'invalid'].includes(row.status)
          : filter === 'update'
            ? !!row.correction && !row.excluded
            : filter === 'no-example'
              ? bare.has(i)
              : filter === row.status),
    );
  const pageSize = 25;
  const currentPage = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  const blockers = preview.rows.some(
    (row) =>
      !row.excluded &&
      (row.status === 'invalid' ||
        (['link', 'add', 'add-and-link'].includes(row.action) &&
          (!row.targetId || !!describeAction(row, preview)?.plan.ambiguous.length))),
  );
  const place = archive
    ? 'the selected destination'
    : target
      ? labels.get(target.id)!
      : destination === 'library'
        ? 'your library'
        : preview.name || 'the new pack';
  return (
    <fieldset className="stack" disabled={busy}>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!onReview && (
        <Field label="Add words to">
          <select value={destination} onChange={(event) => setDestination(event.target.value)}>
            <option value="new">New pack</option>
            <option value="library">Library only, no pack</option>
            {packs.length > 0 && (
              <optgroup label="Existing packs">
                {[...packs]
                  .sort((a, b) => labels.get(a.id)!.localeCompare(labels.get(b.id)!))
                  .map((pack) => (
                    <option key={pack.id} value={pack.id}>
                      {labels.get(pack.id)}
                    </option>
                  ))}
              </optgroup>
            )}
          </select>
        </Field>
      )}
      {!archive && destination === 'new' && (
        <>
          {!onReview && (
            <Field label="Destination folder">
              <select value={folderId} onChange={(event) => setFolderId(event.target.value)}>
                <FolderOptions folders={folders} />
              </select>
            </Field>
          )}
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
        </>
      )}
      <div className="import-outcome" role="status">
        <p>
          <strong>
            {words(summary.created + summary.linked)} to {place}
          </strong>
        </p>
        <ul>
          <li>{words(summary.created)} created</li>
          {summary.linked > 0 && (
            <li>
              {words(summary.linked)} linked to your library
              {summary.exact > 0 &&
                ` · ${summary.exact} exact ${summary.exact === 1 ? 'match' : 'matches'}`}
            </li>
          )}
          {summary.corrected > 0 && (
            <li>
              {words(summary.corrected)} updated from the file{' '}
              <Button variant="ghost" onClick={() => show('update')}>
                Show
              </Button>
            </li>
          )}
          {summary.updated > 0 && <li>{words(summary.updated)} gain a meaning without linking</li>}
          {summary.separate > 0 && (
            <li>{words(summary.separate)} kept as separate entries with the same spelling</li>
          )}
          {summary.sentences > 0 && (
            <li>
              {summary.sentences} {summary.sentences === 1 ? 'sentence' : 'sentences'} with new
              words
            </li>
          )}
          {bare.size > 0 && (
            <li>
              {words(bare.size)} without an example for every meaning{' '}
              <Button variant="ghost" onClick={() => show('no-example')}>
                Show
              </Button>
            </li>
          )}
          {summary.undecided > 0 && (
            <li>
              {summary.undecided} left out until you choose an action{' '}
              <Button variant="ghost" onClick={() => show('undecided')}>
                Review
              </Button>
            </li>
          )}
          {summary.skipped + summary.excluded > 0 && (
            <li>{summary.skipped + summary.excluded} left out</li>
          )}
          {summary.invalid > 0 && (
            <li className="error">
              {summary.invalid} {summary.invalid === 1 ? 'needs' : 'need'} a correction{' '}
              <Button variant="ghost" onClick={() => show('invalid')}>
                Correct
              </Button>
            </li>
          )}
        </ul>
      </div>
      <div className="inline">
        {preview.rows.some(
          (row) => row.status === 'existing' && !row.excluded && row.action === 'skip',
        ) && (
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
        )}
        {preview.rows.some(
          (row) =>
            !row.excluded &&
            (row.status === 'invalid' || (row.status !== 'new' && row.action !== 'skip')),
        ) && (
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
        )}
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
          <option value="undecided">Waiting for a choice</option>
          <option value="update">Updated words</option>
          <option value="no-example">Without an example</option>
          {Object.entries(statuses).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <ol className="stack pack-import-rows">
        {rows.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map(({ row, i }) => (
          <li key={i} className="stack">
            <strong lang={row.entry ? 'ja' : undefined}>
              {i + 1}.{' '}
              {row.entry
                ? `${row.entry.japanese} · ${row.entry.reading}`
                : (rawWord(row.raw) ?? 'Invalid entry')}
            </strong>
            {row.entry && <p>{row.entry.meanings.map((sense) => sense.meaning).join(' / ')}</p>}
            <p className="muted">
              {row.excluded ? 'Excluded' : statuses[row.status]}
              {row.note && ` · ${row.note}`}
            </p>
            {!row.excluded && needsReading(row) && (
              <ReadingField
                label={`Reading of ${rawWord(row.raw)}`}
                onApply={(reading) => correct(i, { ...(row.raw as object), reading })}
              />
            )}
            {!row.excluded && row.candidates.length === 1 && (
              <p className="muted">In your library · {row.candidates[0].meanings.join(' / ')}</p>
            )}
            {!row.excluded && row.entry && (
              <Field label={`Action for entry ${i + 1}`}>
                <select
                  value={row.action}
                  onChange={(event) => change(i, { action: event.target.value as ImportAction })}
                >
                  <option value="skip">Skip</option>
                  {row.correction && <option value="update">Update this word</option>}
                  {(row.status === 'new' || (row.status === 'review' && !row.withinFile)) && (
                    <option value="create">Create entry</option>
                  )}
                  {!!row.candidates.length && !row.withinFile && (
                    <option value="link">
                      {row.own ? 'Keep your version' : 'Link existing entry'}
                    </option>
                  )}
                  {!row.withinFile && row.candidates.some((word) => canAddMeaning(row, word)) && (
                    <>
                      <option value="add">Add new meaning to existing entry</option>
                      <option value="add-and-link">Add new meaning and link</option>
                    </>
                  )}
                </select>
              </Field>
            )}
            {!row.excluded && row.correction && row.action !== 'link' && (
              <Corrections correction={row.correction} />
            )}
            {!row.excluded && !row.own && ['link', 'add', 'add-and-link'].includes(row.action) && (
              <Field label={`Existing entry for row ${i + 1}`}>
                <select
                  value={row.targetId ?? ''}
                  onChange={(event) => change(i, { targetId: event.target.value || undefined })}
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
                        <Field key={senseIndex} label={`Existing meaning for “${sense.meaning}”`}>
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
                onClick={() => setEditing({ index: i, json: JSON.stringify(row.raw, null, 2) })}
              >
                Edit entry
              </Button>
              <Button variant="ghost" onClick={() => change(i, { excluded: !row.excluded })}>
                {row.excluded ? 'Include entry' : 'Exclude entry'}
              </Button>
            </div>
            {editing?.index === i && (
              <div className="stack">
                <Field label={`JSON for entry ${i + 1}`}>
                  <textarea
                    rows={8}
                    value={editing.json}
                    onChange={(event) => setEditing({ ...editing, json: event.target.value })}
                  />
                </Field>
                <div className="inline">
                  <Button
                    variant="secondary"
                    onClick={() => {
                      try {
                        correct(i, JSON.parse(editing.json));
                      } catch (reason) {
                        setError(reason instanceof Error ? reason.message : 'Invalid JSON entry.');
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
        <Button variant="ghost" onClick={() => onDone(false)}>
          {onReview ? 'Back' : 'Choose another source'}
        </Button>
        {onChangeColumns && (
          <Button variant="ghost" onClick={onChangeColumns}>
            Change columns
          </Button>
        )}
        <Button
          disabled={
            blockers ||
            (destination === 'new' && !preview.name.trim()) ||
            !!editing ||
            !(summary.created + summary.linked + summary.updated)
          }
          onClick={async () => {
            if (onReview) return onReview(preview);
            setBusy(true);
            setError('');
            try {
              const { reused } = await importPackWithReceipt(
                {
                  ...preview,
                  destination: target
                    ? { packId: target.id }
                    : destination === 'library'
                      ? 'library'
                      : undefined,
                },
                folderId || undefined,
              );
              notify(
                reused
                  ? 'This file was already imported here. The existing pack was kept.'
                  : `${words(summary.created + summary.linked)} imported to ${place}. To undo it, open Import again.`,
              );
              onDone(true);
            } catch (reason) {
              setError(reason instanceof Error ? reason.message : 'Could not import the pack.');
            } finally {
              setBusy(false);
            }
          }}
        >
          {onReview ? 'Save choices' : 'Confirm import'}
        </Button>
      </div>
    </fieldset>
  );
}

const rawWord = (raw: unknown) =>
  raw && typeof raw === 'object' && 'japanese' in raw && typeof raw.japanese === 'string'
    ? raw.japanese || undefined
    : undefined;
/** An ordinary list's entry that only lacks its reading. */
const needsReading = (row: ImportRow) =>
  row.status === 'invalid' &&
  !!rawWord(row.raw) &&
  !(row.raw as { reading?: unknown }).reading &&
  !!(row.raw as { meanings?: unknown[] }).meanings?.length;
