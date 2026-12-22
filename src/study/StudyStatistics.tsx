import { useMemo, useState } from 'react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { ActionDialog } from '../components/ui';
import type { Pack } from '../domain/models';
import { registry } from '../practice/exercises';
import {
  formatStudyTime,
  localDay,
  studyPeriods,
  summarizeStudyTime,
  type StudyTime,
} from './ledger';
import { useLocalDay } from './useLocalDay';

type Period = 'day' | 'week' | 'month';

/** Bars and title of the chart: its own span, never past the selected date range (25A). */
export function chartSpan(period: Period, now: number, days?: number) {
  const usual = period === 'month' ? 6 : period === 'week' ? 8 : 7;
  let count = usual;
  if (days) {
    const start = new Date(localDay(now) + 'T12:00:00');
    start.setDate(start.getDate() - days + 1);
    const current = studyPeriods(now);
    const first = studyPeriods(+start);
    const covered =
      period === 'day'
        ? days
        : period === 'week'
          ? Math.round((Date.parse(current.monday) - Date.parse(first.monday)) / 604_800_000) + 1
          : (Number(current.day.slice(0, 4)) - Number(first.day.slice(0, 4))) * 12 +
            Number(current.day.slice(5, 7)) -
            Number(first.day.slice(5, 7)) +
            1;
    count = Math.min(usual, covered);
  }
  const unit = period === 'month' ? 'month' : period === 'week' ? 'week' : 'day';
  const title =
    days && count < usual ? `Last ${days} days` : `Last ${count} ${unit}${count === 1 ? '' : 's'}`;
  return { count, title };
}

function studySeries(
  summary: ReturnType<typeof summarizeStudyTime>,
  period: Period,
  now: number,
  days?: number,
) {
  const current = studyPeriods(now);
  const { count, title } = chartSpan(period, now, days);
  const values = Array.from({ length: count }, (_, index) => {
    const offset = index - count + 1;
    const date = new Date((period === 'week' ? current.monday : current.day) + 'T12:00:00');
    if (period === 'month') date.setMonth(date.getMonth() + offset, 1);
    else date.setDate(date.getDate() + offset * (period === 'week' ? 7 : 1));
    const key = localDay(+date);
    const label = date.toLocaleDateString(undefined, {
      month: 'short',
      ...(period === 'month' ? { year: 'numeric' } : { day: 'numeric' }),
    });
    const tick =
      period === 'day'
        ? date.toLocaleDateString(undefined, { weekday: 'short' })
        : period === 'month'
          ? date.toLocaleDateString(undefined, { month: 'short' })
          : label;
    const duration =
      period === 'month'
        ? summary.byMonth.get(key.slice(0, 7))
        : period === 'week'
          ? summary.byWeek.get(key)
          : summary.byDay.get(key);
    return { tick, date: period === 'week' ? 'Week of ' + label : label, duration };
  });
  return { title, values };
}

function TimeList({ title, entries }: { title: string; entries: [string, number][] }) {
  const list = (items: [string, number][]) => (
    <dl className="study-time-list">
      {items.map(([name, time], i) => (
        <div key={i}>
          <dt>{name}</dt>
          <dd>{formatStudyTime(time)}</dd>
        </div>
      ))}
    </dl>
  );
  return (
    <div className="stack">
      <h3>{title}</h3>
      {list(entries.slice(0, 5))}
      {entries.length > 5 && (
        <ActionDialog title={title} label={`View all ${entries.length}`}>
          {() => list(entries)}
        </ActionDialog>
      )}
    </div>
  );
}

export function StudyStatistics({
  packs,
  packId,
  rows,
  days,
}: {
  packs: Pack[];
  packId: string;
  /** The rows of the selected date range. */
  rows: StudyTime[] | undefined;
  /** The date range in days; absent for all time. */
  days?: number;
}) {
  const [period, setPeriod] = useState<Period>('day');
  const day = useLocalDay();
  const today = +new Date(day + 'T12:00:00');
  const summary = useMemo(() => rows && summarizeStudyTime(rows, today), [rows, today]);
  const unavailable = !navigator.locks && (
    <p className="muted">This browser needs Web Locks support to record study time.</p>
  );
  if (!summary) return null;
  if (!summary.total)
    return (
      <section className="panel stack study-statistics">
        <h2>Study time</h2>
        {unavailable}
        <p className="muted">
          No study time recorded{packId ? ' for this pack' : days ? '' : ' yet'}
          {days ? ' in this date range' : ''}.
        </p>
      </section>
    );

  const names = new Map(packs.map((pack) => [pack.id, pack.name]));
  const packEntries: [string, number][] = [];
  let deleted = 0;
  for (const [id, duration] of summary.byPack) {
    const name = id ? names.get(id) : 'General practice';
    if (name) packEntries.push([name, duration]);
    else deleted += duration;
  }
  if (deleted) packEntries.push(['Deleted packs', deleted]);
  packEntries.sort((a, b) => b[1] - a[1]);
  const recent = studySeries(summary, period, today, days);
  const exerciseEntries: [string, number][] = [...summary.byExercise]
    .sort((a, b) => b[1] - a[1])
    .map(([id, duration]) => [
      id === 'introduction' ? 'Vocabulary introduction' : registry[id].name,
      duration,
    ]);

  return (
    <section className="panel stack study-statistics">
      <h2>Study time</h2>
      {unavailable}
      {/* Today and the History summary already show these totals (PA-16); the chart and
          breakdowns stay. */}
      <div className="study-chart stack">
        <div className="study-chart-heading">
          <h3>{recent.title}</h3>
          <select
            aria-label="Group study time by"
            value={period}
            onChange={(event) => setPeriod(event.target.value as Period)}
          >
            <option value="day">Daily</option>
            <option value="week">Weekly</option>
            <option value="month">Monthly</option>
          </select>
        </div>
        {recent.values.some(({ duration }) => duration) ? (
          <div
            role="img"
            aria-label={recent.values
              .map(
                ({ date, duration }) =>
                  `${date}: ${duration ? formatStudyTime(duration) : 'No time recorded'}`,
              )
              .join(', ')}
          >
            <ResponsiveContainer width="100%" height={130}>
              <BarChart data={recent.values} accessibilityLayer={false}>
                <XAxis dataKey="tick" tickLine={false} axisLine={false} stroke="var(--muted)" />
                <Tooltip
                  cursor={{ fill: 'var(--border)' }}
                  contentStyle={{ background: 'var(--panel)', borderColor: 'var(--border)' }}
                  labelStyle={{ color: 'var(--text)' }}
                  formatter={(value) => [formatStudyTime(Number(value)), 'Study time']}
                />
                <Bar
                  dataKey="duration"
                  fill="var(--accent)"
                  maxBarSize={40}
                  radius={[4, 4, 0, 0]}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="muted">No study time recorded in this period.</p>
        )}
      </div>
      <div className="study-breakdowns">
        <TimeList title="By pack" entries={packEntries} />
        <TimeList title="By exercise" entries={exerciseEntries} />
      </div>
    </section>
  );
}
