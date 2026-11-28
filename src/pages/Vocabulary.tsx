import { vocabularySpeech } from '../pronunciation/policy';
import { PronunciationButton } from '../pronunciation/Pronunciation';
import { useState, useMemo } from 'react';
import { Plus, Search, Upload, Download, Archive, Pencil, Trash2 } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Dialog, Field, Empty } from '../components/ui';
import { now, uid, wordSchema, type Word } from '../domain/models';
import { db, saveWord, deleteWord, deleteWords, archiveWords } from '../db/database';
import { wordMetrics, percent, outcomeLabel } from '../analytics/metrics';
import { SelfAssessmentSummary } from '../components/PracticeMetrics';
import { ImportDialog } from '../transfer/ImportDialog';
import { exportVocabulary } from '../transfer/files';
import { searchIndex, searchQuery, matchesQuery, selectPage } from './librarySearch';
import { useNavigate } from 'react-router-dom';
import { Familiarization } from '../practice/Familiarization';
import { startSession } from '../practice/engine';
import { setFamiliarity } from '../db/database';
import { skillLabels, type Objective } from '../domain/models';
const lines = (s: string) =>
  s
    .split('\n')
    .map((v) => v.trim())
    .filter(Boolean);
const deletionConfirmation = (label: string) =>
  `Permanently delete ${label}? This removes the library entries and their pack memberships. Sentences targeting these words, or left without any vocabulary, will be removed; other sentence links will be detached. All recorded attempts and historical session/question snapshots (including vocabulary text) will be retained in history, statistics and full backups. Affected active sessions will end with their saved progress intact. This cannot be undone; export a full backup first if needed.`;
export function WordForm({ word, onClose }: { word?: Word; onClose: () => void }) {
  const { packs, run } = useApp();
  const [selected, setSelected] = useState(word?.packIds ?? []);
  const [error, setError] = useState('');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const get = (s: string) => String(f.get(s) ?? '');
        try {
          const t = now();
          const next = wordSchema.parse({
            id: word?.id ?? uid(),
            japanese: get('japanese'),
            reading: get('reading'),
            readings: lines(get('readings')),
            meanings: lines(get('meanings')),
            acceptedJapanese: lines(get('variants')),
            partOfSpeech: get('pos'),
            jlpt: get('jlpt'),
            notes: get('notes'),
            source: get('source'),
            tags: get('tags')
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
            packIds: selected,
            createdAt: word?.createdAt ?? t,
            updatedAt: t,
            archived: word?.archived ?? false,
            familiarity: word?.familiarity,
          });
          void run(async () => {
            await saveWord(next);
            onClose();
          });
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Invalid vocabulary.');
        }
      }}
      className="form-grid"
    >
      <Field label="Japanese written form *">
        <input name="japanese" required defaultValue={word?.japanese} lang="ja" />
      </Field>
      <Field label="Kana reading *">
        <input name="reading" required defaultValue={word?.reading} lang="ja" />
      </Field>
      <Field label="English meanings · one per line *">
        <textarea name="meanings" required defaultValue={word?.meanings.join('\n')} />
      </Field>
      <Field label="Accepted Japanese variants · one per line">
        <textarea name="variants" defaultValue={word?.acceptedJapanese.join('\n')} />
      </Field>
      <Field label="Alternate readings · one per line">
        <textarea name="readings" defaultValue={word?.readings.join('\n')} />
      </Field>
      <Field label="Part of speech">
        <input name="pos" defaultValue={word?.partOfSpeech} placeholder="noun, verb, adjective…" />
      </Field>
      <Field label="JLPT level">
        <select name="jlpt" defaultValue={word?.jlpt}>
          <option value="">Unspecified</option>
          {['N5', 'N4', 'N3', 'N2', 'N1'].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </Field>
      <Field label="Tags · comma separated">
        <input name="tags" defaultValue={word?.tags.join(', ')} />
      </Field>
      <Field label="Source">
        <input name="source" defaultValue={word?.source} />
      </Field>
      <Field label="Notes">
        <textarea name="notes" defaultValue={word?.notes} />
      </Field>
      <fieldset className="full">
        <legend>Packs</legend>
        <div className="checks">
          {packs.map((p) => (
            <label key={p.id}>
              <input
                type="checkbox"
                checked={selected.includes(p.id)}
                onChange={(e) =>
                  setSelected(
                    e.target.checked ? [...selected, p.id] : selected.filter((id) => id !== p.id),
                  )
                }
              />
              {p.name}
            </label>
          ))}
        </div>
      </fieldset>
      {error && <p className="error full">{error}</p>}
      <div className="dialog-actions full">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit">Save word</Button>
      </div>
    </form>
  );
}
export function VocabularyPage() {
  const {
    words,
    packs,
    attemptsByWord,
    metrics: savedMetrics,
    examples,
    settings,
    run,
    notify,
  } = useApp();
  const navigate = useNavigate();
  const [familiarizing, setFamiliarizing] = useState<Word[] | null>(null);
  const [objective, setObjective] = useState<Objective>('balanced');
  const [knowledge, setKnowledge] = useState('');
  const [evidenceFilter, setEvidenceFilter] = useState('');
  const [contextFilter, setContextFilter] = useState(false);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [pack, setPack] = useState('');
  const [tag, setTag] = useState('');
  const [level, setLevel] = useState('');
  const [pos, setPos] = useState('');
  const [status, setStatus] = useState('');
  const [sort, setSort] = useState('japanese');
  const [archived, setArchived] = useState(false);
  const [form, setForm] = useState<Word | 'new' | null>(null);
  const [detail, setDetail] = useState<Word | null>(null);
  const [importing, setImporting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkPack, setBulkPack] = useState('');
  const contextualIds = useMemo(
    () => new Set(examples.flatMap((e) => (e.targetVocabularyId ? [e.targetVocabularyId] : []))),
    [examples],
  );
  const index = useMemo(() => searchIndex(words), [words]);
  const query = useMemo(() => searchQuery(search), [search]);
  const metrics = useMemo(
    () => new Map(words.map((w) => [w.id, savedMetrics.get(w.id) ?? wordMetrics([])])),
    [words, savedMetrics],
  );
  const filtered = useMemo(
    () =>
      words
        .filter(
          (w) =>
            w.archived === archived &&
            (!pack || w.packIds.includes(pack)) &&
            (!tag || w.tags.includes(tag)) &&
            (!level || w.jlpt === level) &&
            (!pos || w.partOfSpeech === pos) &&
            (!status || metrics.get(w.id)?.status === status) &&
            (!knowledge || metrics.get(w.id)?.objectives[objective].label === knowledge) &&
            (!contextFilter || contextualIds.has(w.id)) &&
            (!evidenceFilter ||
              (evidenceFilter === 'weak'
                ? metrics.get(w.id)?.weak
                : evidenceFilter === 'unpracticed'
                  ? !metrics.get(w.id)?.count
                  : evidenceFilter === 'unfamiliar'
                    ? w.familiarity === 'unfamiliar'
                    : w.familiarity === 'familiar')) &&
            matchesQuery(index.get(w.id)!, query),
        )
        .sort((a, b) => {
          const ma = metrics.get(a.id)!,
            mb = metrics.get(b.id)!;
          return sort === 'english'
            ? a.meanings[0].localeCompare(b.meanings[0])
            : sort === 'reading'
              ? a.reading.localeCompare(b.reading, 'ja')
              : sort === 'accuracy'
                ? (ma.accuracy ?? -1) - (mb.accuracy ?? -1)
                : sort === 'attempts'
                  ? mb.count - ma.count
                  : sort === 'last'
                    ? (mb.last ?? '').localeCompare(ma.last ?? '')
                    : a.japanese.localeCompare(b.japanese, 'ja');
        }),
    [
      words,
      archived,
      pack,
      tag,
      level,
      pos,
      status,
      query,
      index,
      sort,
      metrics,
      knowledge,
      objective,
      contextFilter,
      contextualIds,
      evidenceFilter,
    ],
  );
  const pageKey = `${search}|${pack}|${tag}|${level}|${pos}|${status}|${sort}|${archived}|${objective}|${knowledge}|${contextFilter}|${evidenceFilter}`;
  const [lastPageKey, setLastPageKey] = useState(pageKey);
  if (lastPageKey !== pageKey) {
    setLastPageKey(pageKey);
    setPage(0);
  }
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / 50) - 1));
  const visible = filtered.slice(currentPage * 50, (currentPage + 1) * 50);
  const filteredIds = useMemo(() => new Set(filtered.map((w) => w.id)), [filtered]);
  const selectedActive = useMemo(() => {
    const ids = new Set(selected);
    return words.filter((w) => ids.has(w.id) && !w.archived);
  }, [words, selected]);
  return (
    <>
      <div className="page-heading heading-actions">
        <div>
          <h1>Vocabulary</h1>
        </div>
        <Button onClick={() => setForm('new')}>
          <Plus size={17} />
          Add word
        </Button>
      </div>
      <div className="toolbar">
        <div className="search">
          <Search size={18} />
          <input
            aria-label="Search vocabulary"
            placeholder="Search Japanese, reading, or meaning…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Button variant="secondary" onClick={() => setImporting(true)}>
          <Upload size={16} />
          Import
        </Button>
        <Button variant="secondary" onClick={() => run(() => exportVocabulary('xlsx'))}>
          <Download size={16} />
          XLSX
        </Button>
        <Button variant="secondary" onClick={() => run(() => exportVocabulary('csv'))}>
          CSV
        </Button>
      </div>
      <div className="filters">
        <select
          aria-label="Knowledge objective"
          value={objective}
          onChange={(e) => setObjective(e.target.value as Objective)}
        >
          <option value="balanced">Balanced knowledge</option>
          <option value="comprehension">Comprehension knowledge</option>
          <option value="production">Production knowledge</option>
        </select>
        <select
          aria-label="Filter objective knowledge"
          value={knowledge}
          onChange={(e) => setKnowledge(e.target.value)}
        >
          <option value="">All objective knowledge</option>
          {['Not assessed', 'Needs practice', 'Developing', 'Familiar', 'Strong evidence'].map(
            (label) => (
              <option key={label}>{label}</option>
            ),
          )}
        </select>
        <select
          aria-label="Filter practice evidence"
          value={evidenceFilter}
          onChange={(e) => setEvidenceFilter(e.target.value)}
        >
          <option value="">All practice evidence</option>
          <option value="unpracticed">Unpracticed</option>
          <option value="unfamiliar">Marked unfamiliar</option>
          <option value="familiar">Marked familiar</option>
          <option value="weak">Weak vocabulary</option>
        </select>
        <label>
          <input
            type="checkbox"
            checked={contextFilter}
            onChange={(e) => setContextFilter(e.target.checked)}
          />
          Authored context available
        </label>
        <select aria-label="Filter pack" value={pack} onChange={(e) => setPack(e.target.value)}>
          <option value="">All packs</option>
          {packs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select aria-label="Filter tag" value={tag} onChange={(e) => setTag(e.target.value)}>
          <option value="">All tags</option>
          {[...new Set(words.flatMap((w) => w.tags))].sort().map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <select aria-label="Filter level" value={level} onChange={(e) => setLevel(e.target.value)}>
          <option value="">All levels</option>
          {['N5', 'N4', 'N3', 'N2', 'N1'].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <select
          aria-label="Filter part of speech"
          value={pos}
          onChange={(e) => setPos(e.target.value)}
        >
          <option value="">All parts of speech</option>
          {[...new Set(words.map((w) => w.partOfSpeech))].filter(Boolean).map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <select
          aria-label="Filter status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">All learning statuses</option>
          {['Unpracticed', 'Learning', 'Struggling', 'Familiar', 'Strong'].map((v) => (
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
        <label>
          <input
            type="checkbox"
            checked={archived}
            onChange={(e) => setArchived(e.target.checked)}
          />
          Archived
        </label>
      </div>
      <div className="inline selection-controls">
        <Button variant="ghost" onClick={() => setSelected(filtered.map((w) => w.id))}>
          Select all {filtered.length} matching entries
        </Button>
        <Button variant="ghost" onClick={() => setSelected(words.map((w) => w.id))}>
          Select entire library ({words.length}, including archived)
        </Button>
        <Button
          variant="secondary"
          disabled={!filtered.length || archived}
          onClick={() => setFamiliarizing(filtered)}
        >
          Familiarize filtered vocabulary
        </Button>
      </div>
      {selected.length > 0 && (
        <div className="bulk">
          <span>
            {selected.length} selected · {selected.filter((id) => !filteredIds.has(id)).length}{' '}
            outside current filter
          </span>
          <Button
            disabled={!selectedActive.length}
            onClick={() =>
              run(async () => {
                const session = await startSession({
                  ...settings.config,
                  wordIds: selectedActive.map((w) => w.id),
                  packIds: [],
                  selection: 'random',
                  count: selectedActive.length,
                  unlimited: false,
                });
                navigate(`/practice?session=${session.id}`);
              })
            }
          >
            Practice selected
          </Button>
          <Button
            variant="secondary"
            disabled={!selectedActive.length}
            onClick={() => setFamiliarizing(selectedActive)}
          >
            Familiarize selected
          </Button>
          <Button variant="ghost" onClick={() => run(() => setFamiliarity(selected, undefined))}>
            Clear selected familiarity
          </Button>
          <select
            aria-label="Bulk pack"
            value={bulkPack}
            onChange={(e) => setBulkPack(e.target.value)}
          >
            <option value="">Assign to pack…</option>
            {packs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <Button
            disabled={!bulkPack}
            onClick={() =>
              run(async () => {
                await db.transaction('rw', db.words, async () => {
                  for (const id of selected) {
                    const w = await db.words.get(id);
                    if (w)
                      await saveWord({ ...w, packIds: [...new Set([...w.packIds, bulkPack])] });
                  }
                });
                setSelected([]);
                notify('Pack assigned.');
              })
            }
          >
            Assign
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              if (confirm(`Archive ${selected.length} selected words?`))
                void run(async () => {
                  await archiveWords(selected);
                  setSelected([]);
                });
            }}
          >
            Archive selected
          </Button>
          <Button
            variant="secondary"
            onClick={() =>
              run(async () => {
                await archiveWords(selected, false);
                setSelected([]);
                notify('Selected vocabulary restored.');
              })
            }
          >
            Restore selected
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              if (confirm(deletionConfirmation(`${selected.length} selected words`)))
                void run(async () => {
                  await deleteWords(selected);
                  setSelected([]);
                  notify('Selected vocabulary permanently deleted. Historical results retained.');
                });
            }}
          >
            Permanently delete selected
          </Button>
          <Button variant="ghost" onClick={() => setSelected([])}>
            Clear
          </Button>
        </div>
      )}
      <div className="panel table-panel">
        <div className="table-caption">
          {filtered.length} words <span>Progress belongs to each word, across all its packs.</span>
        </div>
        {filtered.length ? (
          <div className="table-scroll">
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
                      <td>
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
                      </td>
                      <td>
                        <button className="word-link" onClick={() => setDetail(w)} lang="ja">
                          {w.japanese}
                          <small>{w.reading}</small>
                        </button>
                        <PronunciationButton text={vocabularySpeech(w)} />
                      </td>
                      <td>
                        {w.meanings.join(' / ')}
                        <small>{w.tags.join(' · ')}</small>
                      </td>
                      <td>
                        <span className={`status status-${m.status.toLowerCase()}`}>
                          {m.status}
                        </span>
                        <small>
                          {objective}: {m.objectives[objective].label}
                        </small>
                        {w.familiarity && <small>Self-reported: {w.familiarity}</small>}
                      </td>
                      <td>
                        {percent(m.accuracy)}
                        <small>{m.count} attempts</small>
                      </td>
                      <td>
                        <div className="row-actions">
                          <button aria-label={`Edit ${w.japanese}`} onClick={() => setForm(w)}>
                            <Pencil size={16} />
                          </button>
                          <button
                            aria-label={`${w.archived ? 'Restore' : 'Archive'} ${w.japanese}`}
                            onClick={() => {
                              if (confirm(`${w.archived ? 'Restore' : 'Archive'} ${w.japanese}?`))
                                void run(() => archiveWords([w.id], !w.archived));
                            }}
                          >
                            <Archive size={16} />
                          </button>
                          <button
                            aria-label={`Permanently delete ${w.japanese}`}
                            onClick={() => {
                              if (confirm(deletionConfirmation(w.japanese)))
                                void run(async () => {
                                  await deleteWord(w.id);
                                  setSelected((ids) => ids.filter((id) => id !== w.id));
                                  notify(
                                    'Vocabulary permanently deleted. Historical results retained.',
                                  );
                                });
                            }}
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="No words here yet">
            <p>Add a word, import a spreadsheet, or adjust your filters.</p>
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
      <Dialog
        open={!!form}
        onOpenChange={() => setForm(null)}
        title={form === 'new' ? 'Add a word' : 'Edit word'}
      >
        {form && (
          <WordForm word={form === 'new' ? undefined : form} onClose={() => setForm(null)} />
        )}
      </Dialog>
      <Dialog open={!!detail} onOpenChange={() => setDetail(null)} title="Vocabulary details">
        {detail && (
          <div className="word-detail">
            <h2 lang="ja">
              {detail.japanese}
              <PronunciationButton text={vocabularySpeech(detail)} />
            </h2>
            <p>
              {detail.reading}
              {detail.readings.map((reading) => (
                <span key={reading}>
                  {' '}
                  / {reading}
                  <PronunciationButton text={reading} label={`Pronounce ${reading}`} />
                </span>
              ))}
            </p>
            <h3>{detail.meanings.join(' / ')}</h3>
            <p>
              {detail.partOfSpeech} {detail.jlpt}
            </p>
            <p>{detail.notes}</p>
            <p className="muted">Source: {detail.source || 'Not specified'}</p>
            <h3>Example sentences</h3>
            {examples
              .filter((e) => e.vocabularyIds.includes(detail.id))
              .map((e) => (
                <blockquote key={e.id}>
                  <p className="learning-sentence" lang="ja">
                    {e.japanese}
                    <PronunciationButton text={e.japanese} label="Pronounce sentence" />
                  </p>
                  <p>{e.translation}</p>
                </blockquote>
              ))}
            {!examples.some((e) => e.vocabularyIds.includes(detail.id)) && (
              <p className="muted">
                No examples yet. Add a sentence on the Sentences page or import a workbook.
              </p>
            )}
            <h3>Performance by skill</h3>
            <SelfAssessmentSummary attempts={attemptsByWord.get(detail.id) ?? []} />
            {Object.entries(metrics.get(detail.id)!.profiles)
              .filter(([skill]) => !['recall', 'context'].includes(skill))
              .map(([skill, profile]) => (
                <p key={skill}>
                  {skillLabels[skill as keyof typeof skillLabels]}: {profile.label} ·{' '}
                  {percent(profile.accuracy)} · {profile.checked} eligible checks ·{' '}
                  {profile.sessions} successful sessions
                </p>
              ))}
            <p>
              Self-reported familiarity:{' '}
              {words.find((w) => w.id === detail.id)?.familiarity ?? 'Not marked'}
            </p>
            <div className="inline">
              {(['familiar', 'partial', 'unfamiliar', undefined] as const).map((value) => (
                <Button
                  key={value ?? 'clear'}
                  variant="ghost"
                  onClick={() => run(() => setFamiliarity([detail.id], value))}
                >
                  {value ?? 'Clear familiarity'}
                </Button>
              ))}
            </div>
            <Button variant="ghost" onClick={() => navigate('/sentences')}>
              Edit authored examples
            </Button>
            <h3>Recent attempts</h3>
            {(attemptsByWord.get(detail.id) ?? [])
              .slice(-20)
              .reverse()
              .map((a) => (
                <div className="review-row" key={a.id}>
                  <span>
                    {a.exercise}
                    <small>{new Date(a.timestamp).toLocaleString()}</small>
                  </span>
                  <span>{a.answer || '—'}</span>
                  <span>
                    {outcomeLabel(a)}
                    {a.hint ? ' · hint' : ''}
                  </span>
                </div>
              ))}
          </div>
        )}
      </Dialog>
      <ImportDialog open={importing} onClose={() => setImporting(false)} />
      {familiarizing && (
        <Familiarization words={familiarizing} onClose={() => setFamiliarizing(null)} />
      )}
    </>
  );
}
