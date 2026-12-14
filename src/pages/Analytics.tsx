import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp, useAttemptHistory } from '../app/context';
import { db } from '../db/database';
import {
  groupAttempts,
  effectiveDifficulty,
  manualDifficulty,
  percent,
  summarize,
} from '../analytics/metrics';
import { Button, Field } from '../components/ui';
import { ProgressLine, SummaryMetric } from '../components/LearningSummary';
import { DifficultyButton } from '../components/DifficultyButton';
import { startSession } from '../practice/engine';
import { registry } from '../practice/exercises';
import { difficultPracticeConfig } from '../practice/quickPractice';
import { sessionHref } from '../guided/activity';
import { usePackLaunch } from '../guided/PackLaunch';
import { StudyStatistics } from '../study/StudyStatistics';
import { TodayStatistics } from '../study/TodayStatistics';
import { formatTotalTime, localDay, sumStudyTime } from '../study/ledger';
import { useLocalDay } from '../study/useLocalDay';
import { useCompletedSessions } from '../study/useCompletedSessions';
import { exerciseIds, progressionEvidence } from '../domain/models';
import { introducedInPacks } from '../guided/progression';
import { mentalRatingLabels } from '../domain/labels';

export function StatisticsPage() {
  const { words, packs, settings } = useApp();
  const { attempts, attemptsByWord, metrics } = useAttemptHistory();
  const [packId, setPackId] = useState('');
  const [range, setRange] = useState('all');
  const { busy, switchActivity, conflictDialog } = usePackLaunch();
  const active = useMemo(
    () => words.filter((word) => !word.archived && (!packId || word.packIds.includes(packId))),
    [words, packId],
  );
  // The date range ends today and renews at local midnight, like the daily study indicator.
  const today = useLocalDay();
  const startDay = new Date(today + 'T12:00:00');
  startDay.setDate(startDay.getDate() - Math.max(0, Number(range) - 1));
  const since = range === 'all' ? '' : localDay(+startDay);
  const study = useLiveQuery(
    () => (packId ? db.studyTime.where('packId').equals(packId).toArray() : db.studyTime.toArray()),
    [packId],
  );
  const filtered = useMemo(() => {
    const scoped = packId
      ? words.flatMap((word) =>
          word.packIds.includes(packId) ? (attemptsByWord.get(word.id) ?? []) : [],
        )
      : attempts;
    return since
      ? scoped.filter((attempt) => localDay(Date.parse(attempt.timestamp)) >= since)
      : scoped;
  }, [attempts, attemptsByWord, words, packId, since]);
  const evidence = useMemo(() => {
    // Isolated difficult-word practice is study, not evidence (D10).
    const qualified = filtered.filter(
      (attempt) =>
        attempt.exercise !== 'introduction' &&
        !attempt.preparationSupport &&
        progressionEvidence(attempt),
    );
    const byExercise = groupAttempts(qualified, 'exercise');
    return {
      total: summarize(qualified),
      words: new Set(qualified.map((attempt) => attempt.vocabularyId)).size,
      exercises: exerciseIds
        .filter((id) => !['introduction', 'mental'].includes(id))
        .map((id) => ({
          id,
          result: summarize(byExercise.get(id) ?? []),
        }))
        .filter(
          ({ id, result }) => !['en-ja-type', 'context-meaning'].includes(id) || result.total > 0,
        ),
    };
  }, [filtered]);
  const assessed = evidence.exercises.filter(({ result }) => result.objectiveTotal > 0);
  const unassessed = evidence.exercises.filter(({ result }) => !result.objectiveTotal);
  const difficult = active.filter((word) => effectiveDifficulty(word, metrics.get(word.id)));
  const journey = useLiveQuery(() => (packId ? db.packLearning.get(packId) : undefined), [packId]);
  // A pack's difficult-word practice never includes its words that are not introduced yet (D10).
  const allowed = packId ? introducedInPacks(difficult, [journey], [packId]) : undefined;
  const practicable = allowed ? difficult.filter((word) => allowed.has(word.id)) : difficult;
  const periodTime = sumStudyTime(study?.filter((row) => row.day >= since) ?? []);
  // Completed learning sessions in the range and pack, like Home's Today summary (D23).
  const completed = useCompletedSessions()?.filter(
    (session) => (!packId || session.packIds.includes(packId)) && session.day >= since,
  );
  // A paused activity opens the interrupted-activity dialog instead of a disabled button (PA-03).
  const practice = () =>
    switchActivity('difficult', async () =>
      sessionHref(
        await startSession({
          ...difficultPracticeConfig(
            settings.config,
            packId ? [packId] : [],
            practicable.map((word) => word.id),
          ),
          unlimited: settings.config.unlimited,
        }),
      ),
    );

  return (
    <div className="dashboard stack">
      <div className="page-heading">
        <h1>Statistics</h1>
      </div>
      <TodayStatistics />
      <div className="heading-actions statistics-history-heading">
        <h2>History</h2>
        <div className="inline statistics-filters">
          <Field label="Pack">
            <select value={packId} onChange={(event) => setPackId(event.target.value)}>
              <option value="">All packs</option>
              {packs.map((pack) => (
                <option key={pack.id} value={pack.id}>
                  {pack.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Date range">
            <select value={range} onChange={(event) => setRange(event.target.value)}>
              <option value="all">All time</option>
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
              <option value="365">Last year</option>
            </select>
          </Field>
        </div>
      </div>
      <div className="summary-grid statistics-summary">
        <SummaryMetric label="Study time" value={formatTotalTime(periodTime)} />
        <SummaryMetric label="Words practiced" value={evidence.words} />
        <SummaryMetric
          label="Sessions completed"
          value={completed?.length ?? 0}
          detail={`${completed?.filter((session) => session.day === today).length ?? 0} today`}
        />
        <SummaryMetric
          label="Accuracy"
          value={evidence.total.accuracy === null ? '—' : percent(evidence.total.accuracy)}
          detail={
            evidence.total.objectiveTotal
              ? `${evidence.total.objectiveTotal} checked answers`
              : 'No checked answers'
          }
        />
        <SummaryMetric
          label="Difficult words"
          value={difficult.length}
          detail="Current vocabulary"
        />
      </div>
      <StudyStatistics packs={packs} packId={packId} rows={study} />
      <section className="panel stack exercise-statistics">
        <div>
          <h2>Accuracy by exercise</h2>
          <p className="muted">First answers checked without assistance.</p>
        </div>
        {/* Only exercises with checked answers; the rest are named on one line (PA-16). */}
        {assessed.length ? (
          <div className="exercise-stat-grid">
            {assessed.map(({ id, result }) => (
              <div className="exercise-stat" key={id}>
                <ProgressLine
                  label={registry[id].name}
                  value={(result.accuracy ?? 0) * 100}
                  detail={result.accuracy === null ? 'Not assessed' : percent(result.accuracy)}
                />
                <small>{`${result.correct} / ${result.objectiveTotal} correct`}</small>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted">No checked answers{packId ? ' for this pack' : ''} yet.</p>
        )}
        {!!unassessed.length && (
          <p className="muted exercise-unassessed">
            Not yet assessed: {unassessed.map(({ id }) => registry[id].name).join(', ')}
          </p>
        )}
        {!!evidence.total.self.total && (
          <div className="mental-summary">
            <h3>Mental recall ratings</h3>
            <dl>
              <div>
                <dt>{mentalRatingLabels.knew}</dt>
                <dd>{evidence.total.self.known}</dd>
              </div>
              <div>
                <dt>{mentalRatingLabels.partial}</dt>
                <dd>{evidence.total.self.partial}</dd>
              </div>
              <div>
                <dt>{mentalRatingLabels['did-not-know']}</dt>
                <dd>{evidence.total.self.unknown}</dd>
              </div>
            </dl>
          </div>
        )}
      </section>
      <section className="panel stack difficult-statistics">
        <div className="heading-actions">
          <div>
            <h2>Difficult words</h2>
            <p className="muted">Current vocabulary · all recorded practice</p>
          </div>
          <Button disabled={!practicable.length || busy} onClick={practice}>
            Practice difficult words
          </Button>
        </div>
        {!difficult.length && <p className="muted">No difficult words in this selection.</p>}
        {!!difficult.length && !practicable.length && (
          <p className="muted">These words are not introduced in this pack yet.</p>
        )}
        {difficult.slice(0, 50).map((word) => (
          <div className="review-row" key={word.id}>
            <div lang="ja">
              <strong>{word.japanese}</strong>
              {word.reading !== word.japanese && <small>{word.reading}</small>}
            </div>
            <div>
              {word.meanings.join(' / ')}
              <small>
                {manualDifficulty(word, metrics.get(word.id))
                  ? 'Marked difficult'
                  : 'Needs practice'}
              </small>
            </div>
            <DifficultyButton wordId={word.id} />
          </div>
        ))}
        {difficult.length > 50 && <p className="muted">Showing 50 of {difficult.length} words.</p>}
      </section>
      {conflictDialog}
    </div>
  );
}
