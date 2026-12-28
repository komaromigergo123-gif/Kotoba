import { BulkTags, ManageTags } from '../vocabulary/TagManagement';
import { listTags } from '../vocabulary/tags';
import { tagKey, uniqueTags } from '../domain/tags';
import { DifficultyButton } from '../components/DifficultyButton';
import { KanaReview } from '../components/KanaReview';
import { WordExamples } from '../components/WordExamples';
import { WordEditorDialog } from '../components/WordEditor';
import { openQuickCapture } from '../capture/QuickCapture';
import { vocabularySpeech } from '../pronunciation/policy';
import { PronunciationButton } from '../pronunciation/Pronunciation';
import { useState, useMemo } from 'react';
import {
  Plus,
  Search,
  Upload,
  Download,
  Archive,
  Pencil,
  Trash2,
  SlidersHorizontal,
  Ellipsis,
  Layers3,
  Tags,
  RotateCcw,
} from 'lucide-react';
import { useApp, useAttemptHistory } from '../app/context';
import { IconButton, Button, Dialog, Empty, Field } from '../components/ui';
import { useConfirm } from '../components/ConfirmDialog';
import { meaningsOf, wordAnswers } from '../domain/meanings';
import { now, type Word } from '../domain/models';
import { familiarities, familiarityLabels } from '../domain/labels';
import { db, deleteWord, deleteWords, archiveWords } from '../db/database';
import { effectiveDifficulty, wordMetrics, percent, outcomeLabel } from '../analytics/metrics';
import { WordStatus, wordStatus, wordStatuses } from '../progression/WordStatus';
import { useLiveQuery } from 'dexie-react-hooks';
import { packLabels } from '../domain/packLabels';
import { hiddenNotes } from '../domain/notes';
import { ImportDialog } from '../transfer/ImportDialog';
import { exportExclusionList } from '../transfer/packFormat';
import { exportVocabulary } from '../transfer/files';
import { searchIndex, searchQuery, matchesQuery, selectPage } from './librarySearch';
import { usePackLaunch } from '../guided/PackLaunch';
import { sessionHref } from '../guided/activity';
import { Familiarization } from '../practice/Familiarization';
import { startSession } from '../practice/engine';
import { saveWord, setFamiliarity } from '../db/database';
import { registry } from '../practice/exercises';
import { recordPackUnlocks } from '../guided/progression';
import { restoreToPack } from '../vocabulary/exclusions';
const deletionConsequences = `This removes the library entries and their pack memberships. Sentences targeting these words, or left without any vocabulary, will be removed; other sentence links will be detached. All recorded attempts and historical session/question snapshots (including vocabulary text) will be retained in history, statistics and full backups. Affected active sessions will end with their saved progress intact. This cannot be undone; export a full backup first if needed.`;
// One collator for every comparison: the same order as localeCompare(…, 'ja'), many times faster.
const japaneseOrder = new Intl.Collator('ja');
export function VocabularyPage() {
  const { words, packs, examples, exclusions, settings, run, notify } = useApp();
  const { attemptsByWord, metrics: savedMetrics } = useAttemptHistory();
  const { busy: launching, conflictDialog, switchActivity } = usePackLaunch();
  const [confirm, confirmation] = useConfirm();
  const [importing, setImporting] = useState(false);
  const [familiarizing, setFamiliarizing] = useState<Word[] | null>(null);
  const [managingTags, setManagingTags] = useState(false);
  const [bulkTags, setBulkTags] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [pack, setPack] = useState('');
  const [tag, setTag] = useState('');
  const [status, setStatus] = useState('');
  const [sort, setSort] = useState('japanese');
  const [archived, setArchived] = useState(false);
  // Words excluded from a pack's practice (D38), found here to restore them.
  const [excludedView, setExcludedView] = useState(false);
  const showExcluded = excludedView && !!exclusions.length;
  const excludedFrom = useMemo(() => {
    const byWord = new Map<string, string[]>();
    for (const row of exclusions)
      if (!pack || row.packId === pack)
        byWord.set(row.wordId, [...(byWord.get(row.wordId) ?? []), row.packId]);
    return byWord;
  }, [exclusions, pack]);
  const [form, setForm] = useState<Word | null>(null);
  const [detail, setDetail] = useState<Word | null>(null);
  const detailFamiliarity = detail && words.find((w) => w.id === detail.id)?.familiarity;
  const alternateReadings = detail?.readings.filter((reading) => reading !== detail.japanese) ?? [];
  const [selected, setSelected] = useState<string[]>([]);
  const selectedLabel = `${selected.length} selected ${selected.length === 1 ? 'word' : 'words'}`;
  const [assigning, setAssigning] = useState(false);
  const [bulkMore, setBulkMore] = useState(false);
  const [spreadsheetNotes, setSpreadsheetNotes] = useState(true);
  const folders = useLiveQuery(() => db.folders.toArray(), []) ?? [];
  const labels = packLabels(packs, folders);
  const bulkItem = (label: string, action: () => void, destructive = false) => (
    <Button
      key={label}
      variant="ghost"
      className={destructive ? 'pack-danger' : undefined}
      onClick={() => {
        setBulkMore(false);
        action();
      }}
    >
      {label}
    </Button>
  );
  const tags = useMemo(
    () => listTags(words, settings.vocabularyTags),
    [words, settings.vocabularyTags],
  );
  const activeTag = tags.some(({ name }) => tagKey(name) === tag) ? tag : '';
  const index = useMemo(() => searchIndex(words), [words]);
  const query = useMemo(() => searchQuery(search), [search]);
  const metrics = useMemo(() => {
    const empty = wordMetrics([]);
    return new Map(words.map((w) => [w.id, savedMetrics.get(w.id) ?? empty]));
  }, [words, savedMetrics]);
  const filtered = useMemo(
    () =>
      words
        .filter(
          (w) =>
            (showExcluded
              ? excludedFrom.has(w.id)
              : w.archived === archived && (!pack || w.packIds.includes(pack))) &&
            (!activeTag || w.tags.some((item) => tagKey(item) === activeTag)) &&
            (!status ||
              (status === 'Difficult'
                ? effectiveDifficulty(w, metrics.get(w.id))
                : wordStatus(metrics.get(w.id)) === status)) &&
            matchesQuery(index.get(w.id)!, query),
        )
        .sort((a, b) => {
          const ma = metrics.get(a.id)!,
            mb = metrics.get(b.id)!;
          return sort === 'english'
            ? a.meanings[0].localeCompare(b.meanings[0])
            : sort === 'reading'
              ? japaneseOrder.compare(a.reading, b.reading)
              : sort === 'accuracy'
                ? (ma.accuracy ?? -1) - (mb.accuracy ?? -1)
                : sort === 'attempts'
                  ? mb.count - ma.count
                  : sort === 'last'
                    ? (mb.last ?? '').localeCompare(ma.last ?? '')
                    : japaneseOrder.compare(a.japanese, b.japanese);
        }),
    [
      words,
      archived,
      showExcluded,
      excludedFrom,
      pack,
      activeTag,
      status,
      query,
      index,
      sort,
      metrics,
    ],
  );
  const pageKey = JSON.stringify([search, pack, tag, status, sort, archived, showExcluded]);
  const [lastPageKey, setLastPageKey] = useState(pageKey);
  if (lastPageKey !== pageKey) {
    setLastPageKey(pageKey);
    setPage(0);
  }
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / 50) - 1));
  const visible = filtered.slice(currentPage * 50, (currentPage + 1) * 50);
  const filteredIds = useMemo(() => new Set(filtered.map((w) => w.id)), [filtered]);
  const selectedWords = useMemo(() => {
    const ids = new Set(selected);
    return words.filter((w) => ids.has(w.id));
  }, [words, selected]);
  const selectedActive = useMemo(() => selectedWords.filter((w) => !w.archived), [selectedWords]);
  const hiddenNoteCount = useMemo(
    () => (exporting ? hiddenNotes(words, examples) : 0),
    [exporting, words, examples],
  );
  const filters = (
    <div className="filters library-filters">
      <select aria-label="Filter pack" value={pack} onChange={(e) => setPack(e.target.value)}>
        <option value="">All packs</option>
        {packs.map((p) => (
          <option key={p.id} value={p.id}>
            {labels.get(p.id)}
          </option>
        ))}
      </select>
      <select aria-label="Filter tag" value={activeTag} onChange={(e) => setTag(e.target.value)}>
        <option value="">All tags</option>
        {tags.map(({ name }) => (
          <option key={tagKey(name)} value={tagKey(name)}>
            {name}
          </option>
        ))}
      </select>
      <select aria-label="Filter status" value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="">All statuses</option>
        {[...wordStatuses, 'Difficult'].map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
      <select aria-label="Sort vocabulary" value={sort} onChange={(e) => setSort(e.target.value)}>
        {[
          ['japanese', 'Japanese'],
          ['english', 'English'],
          ['reading', 'Reading'],
          ['accuracy', 'Accuracy · lowest first'],
          ['attempts', 'Most attempts'],
          ['last', 'Last practiced'],
        ].map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </select>
    </div>
  );
  return (
    <>
      <div className="page-heading heading-actions">
        <div>
          <h1>Vocabulary</h1>
        </div>
        <Button onClick={() => openQuickCapture(pack || undefined)}>
          <Plus size={17} />
          Add word
        </Button>
      </div>
      <div className="toolbar">
        <div className="search">
          <Search size={18} />
          <input
            aria-label="Search vocabulary"
            placeholder="Search vocabulary…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Button variant="secondary" onClick={() => setImporting(true)}>
          <Upload size={16} />
          Import
        </Button>
        <Button variant="secondary" onClick={() => setExporting(true)}>
          <Download size={16} /> Export
        </Button>
        <Button className="mobile-filters" variant="secondary" onClick={() => setShowFilters(true)}>
          <SlidersHorizontal size={16} /> Filters
        </Button>
      </div>
      <div className="desktop-filters">{filters}</div>
      <div className="library-summary">
        <strong>
          {filtered.length} {filtered.length === 1 ? 'word' : 'words'}
        </strong>
        <div className="inline">
          <Button variant="ghost" onClick={() => setManagingTags(true)}>
            <Tags size={16} /> Manage tags
          </Button>
          <KanaReview />
          <Button
            variant={archived && !showExcluded ? 'secondary' : 'ghost'}
            aria-pressed={archived && !showExcluded}
            onClick={() => {
              setArchived(showExcluded || !archived);
              setExcludedView(false);
            }}
          >
            Show archived
          </Button>
          {!!exclusions.length && (
            <Button
              variant={showExcluded ? 'secondary' : 'ghost'}
              aria-pressed={showExcluded}
              onClick={() => {
                setExcludedView(!showExcluded);
                setArchived(false);
              }}
            >
              Show excluded
            </Button>
          )}
        </div>
      </div>
      {/* Bulk selection appears once something is selected (PA-28); the row checkboxes and
          Select all visible start a selection. */}
      <div className="inline selection-controls">
        {selected.length > 0 && (
          <>
            <Button variant="ghost" onClick={() => setSelected(filtered.map((w) => w.id))}>
              Select all {filtered.length} matching entries
            </Button>
            <Button variant="ghost" onClick={() => setSelected(words.map((w) => w.id))}>
              Select entire library ({words.length}, including archived)
            </Button>
          </>
        )}
        <Button
          variant="secondary"
          disabled={!filtered.length || archived}
          onClick={() => setFamiliarizing(filtered)}
        >
          Review filtered words
        </Button>
      </div>
      {selected.length > 0 && (
        <div className="bulk">
          <span>
            {selected.length} selected · {selected.filter((id) => !filteredIds.has(id)).length}{' '}
            outside current filter
          </span>
          {/* The usual steps; everything else is grouped by what the selection allows (76). */}
          {selectedActive.length > 0 && (
            <Button
              disabled={launching}
              onClick={() =>
                switchActivity('practice', async () =>
                  sessionHref(
                    await startSession({
                      ...settings.config,
                      wordIds: selectedActive.map((w) => w.id),
                      packIds: [],
                      selection: 'random',
                      count: selectedActive.length,
                      unlimited: false,
                    }),
                  ),
                )
              }
            >
              Practice selected
            </Button>
          )}
          {packs.length > 0 && (
            <Button variant="secondary" onClick={() => setAssigning(true)}>
              <Layers3 size={16} /> Add to pack
            </Button>
          )}
          <Button variant="secondary" onClick={() => setBulkTags(true)}>
            <Tags size={16} /> Edit tags
          </Button>
          <Dialog
            open={bulkMore}
            onOpenChange={setBulkMore}
            title="More actions"
            className="pack-action-dialog"
            trigger={
              <Button variant="secondary">
                <Ellipsis size={16} aria-hidden="true" /> More actions
              </Button>
            }
          >
            <div className="pack-menu">
              <p className="muted pack-menu-name">{selectedLabel}</p>
              <div role="group" aria-label="More actions for the selection">
                {selectedActive.length > 0 &&
                  bulkItem('Familiarize selected', () => setFamiliarizing(selectedActive))}
                {selectedWords.some((w) => w.familiarity) &&
                  bulkItem('Clear selected familiarity', () =>
                    run(() => setFamiliarity(selected, undefined)),
                  )}
                {selectedActive.length > 0 &&
                  bulkItem('Archive selected', () => {
                    void confirm({
                      title: `Archive ${selectedLabel}?`,
                      confirmLabel: 'Archive',
                      action: () =>
                        run(async () => {
                          await archiveWords(selected);
                          setSelected([]);
                        }),
                    });
                  })}
                {selectedWords.some((w) => w.archived) &&
                  bulkItem('Restore selected', () => {
                    void run(async () => {
                      await archiveWords(selected, false);
                      setSelected([]);
                      notify('Selected vocabulary restored.');
                    });
                  })}
                {bulkItem(
                  'Permanently delete selected',
                  () => {
                    void confirm({
                      title: `Permanently delete ${selectedLabel}?`,
                      message: deletionConsequences,
                      confirmLabel: 'Permanently delete',
                      destructive: true,
                      action: () =>
                        run(async () => {
                          await deleteWords(selected);
                          setSelected([]);
                          notify(
                            'Selected vocabulary permanently deleted. Historical results retained.',
                          );
                        }),
                    });
                  },
                  true,
                )}
              </div>
            </div>
          </Dialog>
          <Button variant="ghost" onClick={() => setSelected([])}>
            Clear
          </Button>
        </div>
      )}
      <div className="panel table-panel">
        {filtered.length ? (
          <div className="table-scroll vocabulary-table">
            <table>
              <thead>
                <tr>
                  <th>
                    <input
                      aria-label="Select all visible"
                      type="checkbox"
                      checked={visible.every((w) => selected.includes(w.id))}
                      onChange={(e) =>
                        setSelected(
                          selectPage(
                            selected,
                            visible.map((w) => w.id),
                            e.target.checked,
                          ),
                        )
                      }
                    />
                  </th>
                  <th>Japanese</th>
                  <th>Meaning</th>
                  <th>Learning status</th>
                  <th>Accuracy</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((w) => {
                  const m = metrics.get(w.id)!;
                  return (
                    <tr key={w.id}>
                      <td className="vocab-select">
                        <label>
                          <input
                            type="checkbox"
                            aria-label={`Select ${w.japanese}`}
                            checked={selected.includes(w.id)}
                            onChange={(e) =>
                              setSelected(
                                e.target.checked
                                  ? [...selected, w.id]
                                  : selected.filter((id) => id !== w.id),
                              )
                            }
                          />
                        </label>
                      </td>
                      <td className="vocab-japanese">
                        <button className="word-link" onClick={() => setDetail(w)} lang="ja">
                          {w.japanese}
                          {/* A reading equal to the written form is not repeated (PA-29). */}
                          {w.reading !== w.japanese && <small>{w.reading}</small>}
                        </button>
                        <PronunciationButton
                          text={vocabularySpeech(w)}
                          source={{ text: w.japanese, reading: w.reading }}
                        />
                      </td>
                      <td className="vocab-meaning">
                        {w.meanings.join(' / ')}
                        {showExcluded && (
                          <small className="excluded-note">
                            Excluded from{' '}
                            {(excludedFrom.get(w.id) ?? [])
                              .map((id) => packs.find((p) => p.id === id)?.name)
                              .join(', ')}
                          </small>
                        )}
                        {!!w.tags.length && (
                          <div className="tag-chips compact">
                            {uniqueTags(w.tags)
                              .slice(0, 3)
                              .map((tag) => (
                                <span className="tag-chip" key={tag}>
                                  {tag}
                                </span>
                              ))}
                            {uniqueTags(w.tags).length > 3 && (
                              <small>+{uniqueTags(w.tags).length - 3}</small>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="vocab-status">
                        <WordStatus word={w} metrics={m} />
                      </td>
                      <td className="vocab-accuracy">
                        {m.accuracy === null ? (
                          <span className="muted" aria-label="No checked answers">
                            —
                          </span>
                        ) : (
                          percent(m.accuracy)
                        )}
                      </td>
                      <td className="vocab-actions">
                        <div className="row-actions">
                          {showExcluded && (
                            <IconButton
                              tooltip="Restore to practice"
                              aria-label={`Restore ${w.japanese} to practice`}
                              onClick={() =>
                                void run(async () => {
                                  for (const id of excludedFrom.get(w.id) ?? [])
                                    await restoreToPack(w.id, id);
                                  notify(`${w.japanese} is back in practice.`);
                                })
                              }
                            >
                              <RotateCcw size={16} />
                            </IconButton>
                          )}
                          <DifficultyButton wordId={w.id} />
                          <IconButton
                            tooltip="Edit word"
                            aria-label={`Edit ${w.japanese}`}
                            onClick={() => setForm(w)}
                          >
                            <Pencil size={16} />
                          </IconButton>
                          {!showExcluded && (
                            <IconButton
                              tooltip={w.archived ? 'Restore word' : 'Archive word'}
                              aria-label={`${w.archived ? 'Restore' : 'Archive'} ${w.japanese}`}
                              onClick={() =>
                                void confirm({
                                  title: `${w.archived ? 'Restore' : 'Archive'} ${w.japanese}?`,
                                  confirmLabel: w.archived ? 'Restore' : 'Archive',
                                  action: () => run(() => archiveWords([w.id], !w.archived)),
                                })
                              }
                            >
                              <Archive size={16} />
                            </IconButton>
                          )}
                          <IconButton
                            tooltip="Permanently delete word"
                            aria-label={`Permanently delete ${w.japanese}`}
                            onClick={() =>
                              void confirm({
                                title: `Permanently delete ${w.japanese}?`,
                                message: deletionConsequences,
                                confirmLabel: 'Permanently delete',
                                destructive: true,
                                action: () =>
                                  run(async () => {
                                    await deleteWord(w.id);
                                    setSelected((ids) => ids.filter((id) => id !== w.id));
                                    notify(
                                      'Vocabulary permanently deleted. Historical results retained.',
                                    );
                                  }),
                              })
                            }
                          >
                            <Trash2 size={16} />
                          </IconButton>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            title={
              !words.length
                ? 'No words here yet'
                : search.trim()
                  ? 'No matching words'
                  : 'No words with these filters'
            }
          >
            {words.length ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setSearch('');
                  setPack('');
                  setTag('');
                  setStatus('');
                  setArchived(false);
                  setExcludedView(false);
                }}
              >
                Show all words
              </Button>
            ) : (
              <p>Add a word or import a word list.</p>
            )}
          </Empty>
        )}
      </div>
      {filtered.length > 50 && (
        <div className="pagination">
          <Button
            variant="secondary"
            disabled={!currentPage}
            onClick={() => setPage(currentPage - 1)}
          >
            Previous words
          </Button>
          <span>
            Page {currentPage + 1} / {Math.ceil(filtered.length / 50)} · 50 per page
          </span>
          <Button
            variant="secondary"
            disabled={(currentPage + 1) * 50 >= filtered.length}
            onClick={() => setPage(currentPage + 1)}
          >
            Next words
          </Button>
        </div>
      )}
      {form && (
        <WordEditorDialog
          open
          word={form}
          packId={!showExcluded && pack ? pack : undefined}
          save={saveWord}
          onClose={() => setForm(null)}
        />
      )}
      <Dialog open={!!detail} onOpenChange={() => setDetail(null)} title="Vocabulary details">
        {detail && (
          <div className="word-detail">
            <div className="word-title ja-with-audio" lang="ja">
              <h2>{detail.japanese}</h2>
              <PronunciationButton
                text={vocabularySpeech(detail)}
                source={{ text: detail.japanese, reading: detail.reading }}
              />
            </div>
            {(detail.reading !== detail.japanese || alternateReadings.length > 0) && (
              <p>
                {detail.reading !== detail.japanese && detail.reading}
                {alternateReadings.map((reading, index) => (
                  <span key={reading}>
                    {detail.reading !== detail.japanese || index > 0 ? ' / ' : ''}
                    {reading}
                    <PronunciationButton
                      text={reading}
                      source={{ text: detail.japanese, reading }}
                      label={`Pronounce ${reading}`}
                    />
                  </span>
                ))}
              </p>
            )}
            <div className="stack">
              {meaningsOf(detail).map((sense, index) => (
                <div key={sense.id ?? index}>
                  <h3>{sense.meaning}</h3>
                  {!!sense.acceptedAnswers.length && (
                    <p className="muted">Also accepted {sense.acceptedAnswers.join(' / ')}</p>
                  )}
                </div>
              ))}
              {!!wordAnswers(detail).length && (
                <p className="muted">Also accepted {wordAnswers(detail).join(' / ')}</p>
              )}
            </div>
            {!!detail.tags.length && (
              <div className="tag-chips">
                {uniqueTags(detail.tags).map((tag) => (
                  <span className="tag-chip" key={tag}>
                    {tag}
                  </span>
                ))}
              </div>
            )}
            {detail.notes && <p>{detail.notes}</p>}
            {detail.source && <p className="muted">Source · {detail.source}</p>}
            <DifficultyButton wordId={detail.id} />
            <WordExamples wordId={detail.id} />
            <p>
              Familiarity: {detailFamiliarity ? familiarityLabels[detailFamiliarity] : 'Not marked'}
            </p>
            <div className="inline">
              {familiarities.map((value) => (
                <Button
                  key={value}
                  variant="ghost"
                  aria-pressed={detailFamiliarity === value}
                  onClick={() => run(() => setFamiliarity([detail.id], value))}
                >
                  {familiarityLabels[value]}
                </Button>
              ))}
              <Button
                variant="ghost"
                onClick={() => run(() => setFamiliarity([detail.id], undefined))}
              >
                Clear familiarity
              </Button>
            </div>
            <h3>Recent attempts</h3>
            {(attemptsByWord.get(detail.id) ?? [])
              .slice(-20)
              .reverse()
              .map((a) => (
                <div className="review-row" key={a.id}>
                  <span>
                    {registry[a.exercise].name}
                    <small>{new Date(a.timestamp).toLocaleString()}</small>
                  </span>
                  <span>{a.answer || '—'}</span>
                  <span>
                    {outcomeLabel(a)}
                    {a.hint ? ' · assisted' : ''}
                  </span>
                </div>
              ))}
          </div>
        )}
      </Dialog>
      <Dialog open={exporting} onOpenChange={setExporting} title="Export vocabulary">
        <div className="stack export-formats">
          {hiddenNoteCount > 0 && (
            <label className="check-line">
              <input
                type="checkbox"
                checked={spreadsheetNotes}
                onChange={(event) => setSpreadsheetNotes(event.target.checked)}
              />
              Include hidden notes ({hiddenNoteCount}), marked as hidden
            </label>
          )}
          {(
            [
              ['xlsx', 'Excel (XLSX)', 'Words and example sentences'],
              ['csv', 'CSV', 'Words only, without example sentences'],
            ] as const
          ).map(([format, label, detail]) => (
            <Button
              key={format}
              variant="secondary"
              className="export-format"
              onClick={() =>
                void run(async () => {
                  const warning = await exportVocabulary(format, false, {
                    hiddenNotes: spreadsheetNotes,
                  });
                  setExporting(false);
                  if (warning) notify(warning, 'warning');
                })
              }
            >
              <Download size={16} aria-hidden="true" />
              <span>
                {label}
                <small>{detail}</small>
              </span>
            </Button>
          ))}
        </div>
        {/* Moved from Packs (PA-21): a list of known words for writing new packs elsewhere. */}
        <h3>Export word list for pack authors</h3>
        <p className="muted">
          A JSON list of every word in your library, so a new pack can leave out words you already
          have.
        </p>
        <Button
          variant="secondary"
          className="pack-exclusion-export"
          onClick={() =>
            void run(async () => {
              await exportExclusionList();
              setExporting(false);
            })
          }
        >
          <Download size={16} /> Export word list
        </Button>
      </Dialog>
      <Dialog open={showFilters} onOpenChange={setShowFilters} title="Vocabulary filters">
        {filters}
        <div className="dialog-actions">
          <Button
            variant="ghost"
            onClick={() => {
              setPack('');
              setTag('');
              setStatus('');
              setSort('japanese');
            }}
          >
            Clear filters
          </Button>
          <Button onClick={() => setShowFilters(false)}>Done</Button>
        </div>
      </Dialog>
      <Dialog open={assigning} onOpenChange={setAssigning} title="Add to pack">
        {assigning && (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              const target = String(new FormData(event.currentTarget).get('pack'));
              void run(async () => {
                await db.transaction('rw', db.tables, async () => {
                  if (!(await db.packs.get(target))) throw new Error('This pack no longer exists.');
                  await recordPackUnlocks([target]);
                  await db.words
                    .where('id')
                    .anyOf(selected)
                    .modify((word) => {
                      if (!word.packIds.includes(target)) {
                        word.packIds = [...word.packIds, target];
                        word.updatedAt = now();
                      }
                    });
                  await recordPackUnlocks([target]);
                });
                setAssigning(false);
                setSelected([]);
                notify(`${selectedLabel} added to ${labels.get(target)}.`);
              });
            }}
          >
            <Field label={`Add ${selectedLabel} to`}>
              <select name="pack" defaultValue={pack || packs[0]?.id}>
                {packs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {labels.get(p.id)}
                  </option>
                ))}
              </select>
            </Field>
            <Button type="submit">Add to pack</Button>
          </form>
        )}
      </Dialog>
      {managingTags && <ManageTags open onClose={() => setManagingTags(false)} />}
      {bulkTags && <BulkTags ids={selected} onClose={() => setBulkTags(false)} />}
      {importing && (
        <ImportDialog
          updateLibrary
          defaultPackId={pack || undefined}
          onClose={() => setImporting(false)}
        />
      )}
      {familiarizing && (
        <Familiarization words={familiarizing} onClose={() => setFamiliarizing(null)} />
      )}
      {confirmation}
      {conflictDialog}
    </>
  );
}
