import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { useApp } from '../app/context';
import { db } from '../db/database';
import { dimensions, skillLabels } from '../domain/models';
import {
  dimension,
  effectiveDifficulty,
  manualDifficulty,
  percent,
  summarize,
} from '../analytics/metrics';
import { Button, Field, ActionDialog } from '../components/ui';
import { DifficultyButton } from '../components/DifficultyButton';
import { startSession } from '../practice/engine';
import { learningDashboard } from '../analytics/dashboard';
import { StudyStatistics } from '../study/StudyStatistics';

export function StatisticsPage() {
  const { words, packs, attempts, metrics, settings, run } = useApp();
  const journeys = useLiveQuery(() => db.packLearning.toArray(), []) ?? [];
  const [packId, setPackId] = useState('');
  const [range, setRange] = useState('all');
  const navigate = useNavigate();
  const active = useMemo(
    () => words.filter((w) => !w.archived && (!packId || w.packIds.includes(packId))),
    [words, packId],
  );
  const dashboard = useMemo(
    () =>
      learningDashboard(
        active,
        attempts,
        metrics,
        range,
        Date.now(),
        packId ? new Set(words.filter((w) => w.packIds.includes(packId)).map((w) => w.id)) : null,
      ),
    [active, attempts, metrics, range, packId, words],
  );
  const introduced = useMemo(() => {
    const ids = new Set(attempts.map((a) => a.vocabularyId));
    for (const j of journeys)
      for (const g of j.groups) for (const id of Object.keys(g.introduced)) ids.add(id);
    for (const w of active) if (w.familiarity) ids.add(w.id);
    return active.filter((w) => ids.has(w.id)).length;
  }, [attempts, journeys, active]);
  const bySkill = useMemo(() => {
    const groups = new Map<(typeof dimensions)[number], typeof attempts>(
      dimensions.map((s) => [s, []]),
    );
    for (const a of dashboard.evidence)
      if (a.phase !== 'introduction' && a.exercise !== 'introduction')
        groups.get(dimension(a) as (typeof dimensions)[number])?.push(a);
    return dimensions.map((skill) => ({
      skill,
      sample: groups.get(skill) ?? [],
      summary: summarize(groups.get(skill) ?? []),
    }));
  }, [dashboard.evidence]);
  const difficult = active.filter((w) => effectiveDifficulty(w, metrics.get(w.id)));
  const weakSkills = bySkill.filter(
    (s) => s.summary.objectiveTotal >= 2 && (s.summary.accuracy ?? 1) < 0.75,
  );
  const practice = (skill?: (typeof dimensions)[number]) =>
    void run(async () => {
      const ids = skill
        ? active
            .filter(
              (w) =>
                !metrics.get(w.id)?.profiles[skill].checked ||
                (metrics.get(w.id)?.profiles[skill].accuracy ?? 0) < 0.75,
            )
            .map((w) => w.id)
        : difficult.map((w) => w.id);
      await startSession({
        ...settings.config,
        mode: 'practice',
        wordIds: ids,
        packIds: packId ? [packId] : [],
        selection: skill ? 'random' : 'weak',
        weakSkill: skill,
        ...(skill === 'production'
          ? { exercises: ['mental'], mentalDirection: 'production', adaptive: false }
          : skill === 'construction'
            ? { exercises: ['word-building'], adaptive: false }
            : {}),
      });
      navigate('/practice');
    });
  return (
    <>
      <div className="page-heading">
        <h1>Statistics</h1>
      </div>
      <div className="toolbar">
        <Field label="Pack">
          <select value={packId} onChange={(e) => setPackId(e.target.value)}>
            <option value="">All packs / retained history</option>
            {packs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Performance date range">
          <select value={range} onChange={(e) => setRange(e.target.value)}>
            <option value="all">All time</option>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
            <option value="365">Last year</option>
          </select>
        </Field>
      </div>
      <div className="metrics-grid">
        <div>
          <span>Active vocabulary</span>
          <strong>{active.length}</strong>
          <small>
            {introduced} introduced / encountered · {active.length - introduced} not introduced
          </small>
        </div>
        <div>
          <span>Strong recall evidence</span>
          <strong>{dashboard.strong}</strong>
          <small>Current evidence across separate sessions</small>
        </div>
        <div>
          <span>Difficult vocabulary</span>
          <strong>{difficult.length}</strong>
          <small>
            {difficult.filter((w) => manualDifficulty(w, metrics.get(w.id))).length} manually marked
            · counted once
          </small>
        </div>
      </div>
      <StudyStatistics packs={packs} packId={packId} />
      <section className="panel stack knowledge-panel">
        <h2>Current vocabulary knowledge</h2>
        {dashboard.distribution.map(({ label, count }) => (
          <div className="distribution-row" key={label}>
            <span>{label}</span>
            <progress max={Math.max(1, active.length)} value={count} aria-label={label} />
            <strong>{count}</strong>
          </div>
        ))}
        <p className="muted">
          Knowledge uses all recorded evidence. Strong recall requires successful checked answers
          across separate sessions.
        </p>
      </section>
      <h2>Performance by skill</h2>
      <p className="muted">
        Performance includes retained history. Pack filters use current membership; practice uses
        active words.
      </p>
      <div className="skill-grid">
        {bySkill.map(({ skill, summary: m }) => (
          <section className="panel stack" key={skill}>
            <h3>{skillLabels[skill]}</h3>
            <strong>{percent(m.accuracy)}</strong>
            <progress
              max={1}
              value={m.accuracy ?? 0}
              aria-label={`${skillLabels[skill]} accuracy`}
            />
            <p>
              {m.correct} / {m.objectiveTotal} independent initial checks
            </p>
            <ActionDialog title="Other evidence">
              {!!m.self.total && (
                <p>
                  Mental recall: {m.self.known} Knew it · {m.self.partial} Partially knew ·{' '}
                  {m.self.unknown} Did not know
                </p>
              )}
              <p>
                Assisted checked: {percent(m.assistedRate)} ({m.assistedChecked}). Corrective
                checked: {percent(m.correctiveRate)} ({m.correctiveTotal}). These do not enter
                accuracy.
              </p>
            </ActionDialog>
            {weakSkills.some((s) => s.skill === skill) && (
              <Button variant="secondary" onClick={() => practice(skill)}>
                Practice {skillLabels[skill].toLowerCase()}
              </Button>
            )}
          </section>
        ))}
      </div>
      <section className="panel stack encounters-panel">
        <h2>Vocabulary encountered over time</h2>
        <p>
          Distinct vocabulary with a recorded practice attempt in the selected period, accumulated
          by date. This measures encounters, not mastery.
        </p>
        {dashboard.history.length ? (
          <div className="chart">
            <ResponsiveContainer width="100%" height={250}>
              <LineChart data={dashboard.history}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" minTickGap={35} />
                <YAxis allowDecimals={false} />
                <Tooltip />
                <Line
                  type="stepAfter"
                  dataKey="encountered"
                  name="Distinct vocabulary encountered"
                  stroke="#a78bfa"
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p>No recorded practice in this period.</p>
        )}
      </section>
      <section className="panel stack">
        <div className="section-heading">
          <h2>Difficult vocabulary</h2>
          <Button disabled={!difficult.length} onClick={() => practice()}>
            Practice weak words
          </Button>
        </div>
        {!difficult.length && <p>No vocabulary currently identified as difficult.</p>}
        {difficult.slice(0, 50).map((w) => (
          <div className="review-row" key={w.id}>
            <span lang="ja">
              {w.japanese}
              <small>{w.reading}</small>
            </span>
            <span>
              {w.meanings.join(' / ')}
              <small>
                {manualDifficulty(w, metrics.get(w.id))
                  ? 'Manually marked'
                  : 'Recorded difficulty evidence'}
              </small>
            </span>
            <DifficultyButton wordId={w.id} />
          </div>
        ))}
        {difficult.length > 50 && (
          <p>Showing 50 / {difficult.length}. Practice includes all eligible difficult words.</p>
        )}
      </section>
    </>
  );
}
