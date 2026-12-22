import { officialExamStatus } from '../progression/examHistory';
import { examPassed, packDifficultConfig } from '../progression/policy';
import { useEffect, useId, useMemo, useState } from 'react';
import { ChevronRight, Search, X } from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp, useAttemptHistory } from '../app/context';
import { db } from '../db/database';
import { Button, Empty, Field, IconButton } from '../components/ui';
import { matchesQuery, searchIndex, searchQuery } from '../pages/librarySearch';
import { EditorDialog } from '../practice/PracticeEditor';
import { restoreToPack } from '../vocabulary/exclusions';
import { ProgressLine } from '../components/LearningSummary';
import { orderedMembers } from './policy';
import {
  difficultScope,
  EXAM_READINESS_LABEL,
  groupPreparation,
  packProgression,
  preparationPercent,
} from './progression';
import { NextGroupUnlock } from './NextGroupUnlock';
import { examSummary, ExamHistory, WordPreparation } from '../progression/PackProgress';
import { DifficultWordsList, packDifficultPool } from '../progression/DifficultWords';
import { ManagePackMenu, usePackManagement } from '../pages/PackManagement';
import { formatTotalTime, sumStudyTime } from '../study/ledger';
import { folderHref } from '../pages/packFolders';

export function LearningOverviewPage() {
  const { packId = '' } = useParams();
  const { packs, words, examples, sessions, settings, credits, exclusions, run, notify } = useApp();
  const { attemptsBySession, attemptsByWord, metrics } = useAttemptHistory();
  const saved = useLiveQuery(() => db.packLearning.get(packId), [packId]);
  const time = useLiveQuery(() => db.studyTime.where('packId').equals(packId).toArray(), [packId]);
  const folder = useLiveQuery(async () => {
    const pack = await db.packs.get(packId);
    return pack?.folderId ? db.folders.get(pack.folderId) : undefined;
  }, [packId]);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const requestedTab = (['progress', 'difficult', 'exams', 'excluded'] as const).find(
    (id) => id === params.get('tab'),
  );
  const selectTab = (id: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.set('tab', id);
        return next;
      },
      { replace: true },
    );
  const [filter, setFilter] = useState('all');
  // Search words within the selected group (v0.16.6, issue #18 §5).
  const [search, setSearch] = useState('');
  const searchId = useId();
  // Word readiness rows open the shared Edit word window; it stays mounted while closing.
  const [editor, setEditor] = useState<{ id: string; open: boolean }>();
  const index = useMemo(() => searchIndex(words, false), [words]);
  const query = useMemo(() => searchQuery(search), [search]);
  const management = usePackManagement({ afterDelete: () => navigate('/packs') });
  // Settings → Study preferences links to a pack's learning preferences (v0.16.0, PD-07).
  const requestedPreferences = params.has('preferences');
  useEffect(() => {
    if (!requestedPreferences) return;
    management.openPreferences(packId);
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete('preferences');
        return next;
      },
      { replace: true },
    );
  }, [requestedPreferences, packId]);
  const pack = packs.find((p) => p.id === packId);
  if (!pack)
    return (
      <Empty title="Pack unavailable">
        <Link to="/packs">Return to Packs</Link>
      </Empty>
    );
  const members = orderedMembers(words, packId, pack.wordOrder);
  // Words excluded from this pack's practice (D38), restorable here.
  const excluded = exclusions
    .filter((row) => row.packId === packId)
    .flatMap((row) => words.filter((word) => word.id === row.wordId))
    .sort((a, b) => a.japanese.localeCompare(b.japanese, 'ja'));
  const tab = requestedTab ?? (members.length || !excluded.length ? 'progress' : 'excluded');
  const editing = editor && words.find((word) => word.id === editor.id);
  const evidence = members.flatMap((word) => attemptsByWord.get(word.id) ?? []);
  const stage = packProgression(
    packId,
    members,
    saved,
    sessions,
    evidence,
    examples,
    attemptsBySession,
    credits,
  );
  const { learning, group, preparation, exams, allowed, pending } = stage;
  const groups = learning?.groups ?? [];
  const assigned = new Set(groups.flatMap((item) => item.wordIds));
  const upcoming = pending.filter((word) => !assigned.has(word.id));
  const size = learning?.preferences.groupSize ?? 10;
  const liveIds = new Set(members.map((word) => word.id));
  const nextSavedIndex = groups.findIndex(
    (item, index) =>
      index >= stage.groupNumber &&
      item.phase !== 'complete' &&
      item.wordIds.some((id) => liveIds.has(id)),
  );
  const nextGroupIndex = nextSavedIndex < 0 ? groups.length : nextSavedIndex;
  const studyTime = formatTotalTime(time?.length ? sumStudyTime(time) : 0);
  const upcomingIds = new Set(upcoming.map((word) => word.id));

  const passed = exams.learned && stage.unlocked;
  const latestExam = exams.history[0];
  const scope = difficultScope(saved, group?.id);
  const difficultConfig = packDifficultConfig(settings.config, packId, scope.groupId);
  // The same pool as the pack card's Practice difficult words, so the counts agree.
  const difficult = packDifficultPool(words, difficultConfig, scope.introduced, metrics);
  const rows = groupRows();
  const filterEntries =
    filter === 'all'
      ? preparation.entries
      : filter === 'upcoming'
        ? preparation.entries.filter(({ word }) => upcomingIds.has(word.id))
        : (rows.find((row) => row.id === filter)?.progress.entries ?? preparation.entries);
  const shownEntries = query.text
    ? filterEntries.filter(({ word }) => {
        const entry = index.get(word.id);
        return !!entry && matchesQuery(entry, query);
      })
    : filterEntries;
  const filterLabel =
    filter === 'upcoming'
      ? 'Not in a group yet'
      : (rows.find((row) => row.id === filter)?.name ?? 'All words');
  const tabs = [
    ['progress', 'Progress', undefined],
    ['difficult', 'Difficult', difficult.length],
    ['exams', 'Exams', exams.history.length],
    ['excluded', 'Excluded', excluded.length],
  ] as const;

  // An information dashboard (v0.16.0, PD-06/PD-11): launching stays on the pack card.
  return (
    <div className="stack overview-page">
      <nav className="folder-breadcrumb" aria-label="Breadcrumb">
        <Link to={folderHref(pack.folderId)}>{folder?.name ?? 'Packs'}</Link>
        <ChevronRight size={14} aria-hidden="true" />
        <Link to={`/packs/${packId}`}>{pack.name}</Link>
        <ChevronRight size={14} aria-hidden="true" />
        <span aria-current="page">Overview</span>
      </nav>
      <div className="page-heading overview-heading">
        <div>
          <h1>{pack.name}</h1>
          <p className="muted overview-subtitle">
            {members.length} {members.length === 1 ? 'word' : 'words'} ·{' '}
            <span aria-label={`Study time ${studyTime}`}>{studyTime}</span>
          </p>
          {pack.description && <p>{pack.description}</p>}
        </div>
        <ManagePackMenu pack={pack} actions={management.actions(pack)} />
      </div>
      {!!members.length && (
        <section
          className="panel overview-summary"
          aria-label={passed ? 'Final exam' : 'Learning progress'}
        >
          {passed ? (
            <div className="overview-exam-status">
              <strong>Exam passed</strong>
              {latestExam && (
                <span>
                  Latest exam · {examSummary(latestExam.result)}
                  {!examPassed(latestExam.result) && (
                    <span className="muted"> · {officialExamStatus(latestExam.result)}</span>
                  )}
                </span>
              )}
              {exams.best && exams.best.session.id !== latestExam?.session.id && (
                <span className="muted">Personal best · {examSummary(exams.best.result)}</span>
              )}
            </div>
          ) : (
            <>
              <div className="stack overview-readiness">
                <ProgressLine label={EXAM_READINESS_LABEL} value={preparation.percent} />
                <span className="muted">
                  {preparation.ready} of {members.length} words ready
                </span>
              </div>
              {/* Introduced words and the next unlock are separate measures (PA-06). */}
              {(saved || latestExam) && (
                <div className="overview-facts">
                  {saved && (
                    <div>
                      <span className="muted">Introduced</span>
                      <strong>
                        {allowed.length} of {members.length}
                      </strong>
                    </div>
                  )}
                  {latestExam && (
                    <div>
                      <span className="muted">Latest exam</span>
                      <strong>{examSummary(latestExam.result)}</strong>
                      <small className="muted">{officialExamStatus(latestExam.result)}</small>
                    </div>
                  )}
                </div>
              )}
              {stage.nextGroupUnlock && <NextGroupUnlock {...stage.nextGroupUnlock} />}
            </>
          )}
        </section>
      )}
      {(!!members.length || !!excluded.length) && (
        <>
          <div className="overview-tabs" role="tablist" aria-label="Overview sections">
            {tabs.map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`overview-tab-${id}`}
                aria-controls={`overview-panel-${id}`}
                aria-selected={tab === id}
                tabIndex={tab === id ? 0 : -1}
                onClick={() => selectTab(id)}
                onKeyDown={(event) => {
                  const index = tabs.findIndex(([item]) => item === id);
                  const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
                  if (!step) return;
                  event.preventDefault();
                  const next = tabs[(index + step + tabs.length) % tabs.length][0];
                  selectTab(next);
                  document.getElementById(`overview-tab-${next}`)?.focus();
                }}
              >
                {label}
                {/* Phones fit all four tabs; each section states its count (decision 70). */}
                {count !== undefined && <span className="tab-count"> ({count})</span>}
              </button>
            ))}
          </div>
          <section
            className="stack overview-panel"
            role="tabpanel"
            id={`overview-panel-${tab}`}
            aria-labelledby={`overview-tab-${tab}`}
          >
            {tab === 'progress' && (
              <>
                {rows.length > 0 && (
                  <div className="stack">
                    <h2>Groups</h2>
                    <ul className="group-rows">
                      {rows.map((row) => (
                        <li key={row.id}>
                          <button
                            type="button"
                            className="group-row"
                            aria-pressed={filter === row.id}
                            data-current={row.current || undefined}
                            disabled={!row.selectable}
                            onClick={() => setFilter(filter === row.id ? 'all' : row.id)}
                          >
                            <span className="group-row-name">
                              <strong>{row.name}</strong>
                              <span className="muted">
                                {row.count} words · {row.status}
                              </span>
                            </span>
                            {row.selectable ? (
                              <span className="group-row-progress">
                                <progress
                                  max={100}
                                  value={row.progress.percent}
                                  aria-label={`${row.name} readiness`}
                                />
                                <b>{preparationPercent(row.progress.percent)}</b>
                              </span>
                            ) : (
                              <span />
                            )}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="stack">
                  <h2>Word readiness</h2>
                  <div className="overview-word-tools">
                    <div className="field">
                      <label htmlFor={searchId}>Search words</label>
                      <div className="search overview-search">
                        <Search size={18} aria-hidden="true" />
                        <input
                          id={searchId}
                          type="search"
                          placeholder="Japanese, reading or meaning"
                          autoComplete="off"
                          value={search}
                          onChange={(event) => setSearch(event.target.value)}
                        />
                        {search && (
                          <IconButton
                            tooltip="Clear search"
                            aria-label="Clear search"
                            onClick={() => setSearch('')}
                          >
                            <X size={16} />
                          </IconButton>
                        )}
                      </div>
                    </div>
                    {(rows.length > 0 || upcomingIds.size > 0) && (
                      <Field label="Show">
                        <select value={filter} onChange={(event) => setFilter(event.target.value)}>
                          <option value="all">All words</option>
                          {rows
                            .filter((row) => row.selectable)
                            .map((row) => (
                              <option key={row.id} value={row.id}>
                                {row.name}
                              </option>
                            ))}
                          {upcomingIds.size > 0 && (
                            <option value="upcoming">Not in a group yet</option>
                          )}
                        </select>
                      </Field>
                    )}
                  </div>
                  <p className="muted" role="status">
                    {filterLabel} ·{' '}
                    {query.text
                      ? `${shownEntries.length} of ${filterEntries.length} ${filterEntries.length === 1 ? 'word' : 'words'}`
                      : `${filterEntries.length} ${filterEntries.length === 1 ? 'word' : 'words'}`}
                  </p>
                  {query.text && !shownEntries.length ? (
                    <div className="overview-no-results">
                      <p className="muted">
                        No words in {filterLabel} match “{search.trim()}”.
                      </p>
                      <Button variant="secondary" onClick={() => setSearch('')}>
                        Clear search
                      </Button>
                    </div>
                  ) : (
                    <WordPreparation
                      progress={{ entries: shownEntries }}
                      onEdit={(word) => setEditor({ id: word.id, open: true })}
                    />
                  )}
                </div>
              </>
            )}
            {tab === 'difficult' && (
              <>
                <h2>
                  Difficult words <span className="heading-count">{difficult.length}</span>
                </h2>
                <p className="muted">
                  {saved
                    ? 'Introduced words of this pack that need more work. '
                    : 'Words of this pack that need more work. '}
                  Each weak skill clears after 3 correct answers in a row. To practice them, use
                  Practice difficult words on the pack card.
                </p>
                {difficult.length ? (
                  <DifficultWordsList words={difficult} metrics={metrics} />
                ) : (
                  <p className="muted">No difficult words</p>
                )}
              </>
            )}
            {tab === 'exams' && (
              <h2>
                Final exams <span className="heading-count">{exams.history.length}</span>
              </h2>
            )}
            {tab === 'exams' &&
              (exams.history.length ? (
                <ExamHistory
                  history={exams.history}
                  best={exams.best?.session.id}
                  earlierBest={exams.earlierBest?.session.id}
                  from="overview"
                />
              ) : (
                <p className="muted">No Final exam taken yet.</p>
              ))}
            {tab === 'excluded' && (
              <>
                <h2>
                  Excluded words <span className="heading-count">{excluded.length}</span>
                </h2>
                <p className="muted">
                  Excluded words stay out of this pack's introductions, practice and exams. Their
                  progress and history are kept.
                </p>
                {excluded.length ? (
                  <ul className="excluded-list">
                    {excluded.map((word) => (
                      <li key={word.id}>
                        <div className="excluded-word">
                          <strong lang="ja">{word.japanese}</strong>
                          {word.reading !== word.japanese && (
                            <span className="muted" lang="ja">
                              {word.reading}
                            </span>
                          )}
                          <span>{word.meanings.join(' / ')}</span>
                        </div>
                        <Button
                          variant="secondary"
                          aria-label={`Restore ${word.japanese}`}
                          onClick={() =>
                            void run(async () => {
                              await restoreToPack(word.id, packId);
                              notify(`${word.japanese} is back in ${pack.name}.`);
                            })
                          }
                        >
                          Restore
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">
                    No excluded words. To exclude a word, open it in Word readiness and choose
                    Exclude from practice.
                  </p>
                )}
              </>
            )}
          </section>
        </>
      )}
      {editing && (
        <EditorDialog
          mode={editor.open ? 'word' : undefined}
          word={editing}
          packId={packId}
          onClose={() => setEditor({ id: editing.id, open: false })}
          onSaved={(word) => notify(`${word.japanese} is saved.`)}
        />
      )}
      {management.dialogs}
    </div>
  );

  function groupRows() {
    const saved = groups.map((item, index) => {
      const progress = groupPreparation(item, preparation);
      const current = item.id === group?.id;
      const practicing =
        current &&
        (stage.next === 'group-practice' ||
          (stage.active?.config.preparation && pending.length > 0));
      const seen = progress.entries.some(
        ({ word }) => item.introduced[word.id] || item.revealedWordId === word.id,
      );
      const next = index === nextGroupIndex;
      const status = practicing
        ? 'Currently practicing'
        : item.phase === 'complete'
          ? 'Introduced'
          : current
            ? item.finishedEarly || item.resumeSessionId
              ? 'Introduction paused'
              : 'Introduction in progress'
            : next
              ? 'Up next'
              : seen || item.resumeSessionId
                ? 'Introduction paused'
                : 'Upcoming';
      return {
        id: item.id,
        name: `Group ${index + 1}`,
        count: progress.entries.length,
        status,
        progress,
        current: current && (practicing || item.phase !== 'complete'),
        selectable: true,
      };
    });
    const future = Array.from({ length: Math.ceil(upcoming.length / size) }, (_, index) => ({
      id: `upcoming-${index}`,
      name: `Group ${groups.length + index + 1}`,
      count: Math.min(size, upcoming.length - index * size),
      status: groups.length + index === nextGroupIndex ? 'Up next' : 'Upcoming',
      progress: { entries: [], percent: 0 },
      current: false,
      selectable: false,
    }));
    return [...saved, ...future];
  }
}
