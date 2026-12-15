import type { ReactNode } from 'react';
import { useApp } from '../app/context';
import { SummaryMetric } from '../components/LearningSummary';
import { Button } from '../components/ui';
import { DailyGoalDialog } from './DailyStudyIndicator';
import { dailyGoalOf, dailyProgress, formatMinutes, indicatorParts } from './dailyGoal';
import { useToday } from './useToday';

/**
 * Statistics' Today section (v0.14.10): today's study time with the daily goal, then sessions
 * completed and words practiced. It is global, so the pack and date range filters below it never
 * change it, and it reads the same calculations as Home's Today card and the study indicator.
 * Edit goal opens the indicator's dialog, so phones, which have no indicator, keep the goal.
 */
export function TodayStatistics({
  className,
  action,
}: {
  /** Home adds its own class; Statistics uses the section as it is. */
  className?: string;
  /** Home links to Statistics; Statistics edits the goal (phones have no indicator). */
  action?: ReactNode;
} = {}) {
  const { settings } = useApp();
  const today = useToday();
  // Study time is recorded only where the browser coordinates tabs (Web Locks); otherwise the
  // time is unavailable rather than a misleading 0m.
  const unavailable = !today.recorded && typeof navigator !== 'undefined' && !navigator.locks;
  const goal = dailyGoalOf(settings);
  const { state, fraction } = dailyProgress(today.ms, goal);
  const parts = indicatorParts(today.ms, goal);
  return (
    <section
      className={['panel today-statistics', className].filter(Boolean).join(' ')}
      aria-labelledby="today-statistics-title"
    >
      <div className="today-statistics-heading">
        <h2 id="today-statistics-title">Today</h2>
        {action ?? (
          // Phones have no study indicator (v0.14.10), so the goal is also edited from here.
          <DailyGoalDialog
            ms={today.ms}
            goal={goal}
            trigger={<Button variant="secondary">Edit goal</Button>}
          />
        )}
      </div>
      <div className="today-statistics-time">
        <span className="muted">Study time</span>
        <strong>
          {unavailable ? (
            'Unavailable'
          ) : (
            <>
              <span>{parts.main}</span> {today.ms >= 1000 && <small>{parts.seconds}</small>}
            </>
          )}
        </strong>
        <span className="muted">
          {goal.enabled
            ? `Daily goal ${formatMinutes(goal.minutes)}${state === 'reached' ? ' · reached' : ''}`
            : 'Daily goal off'}
        </span>
        {goal.enabled && (
          <progress
            className="daily-goal-progress"
            data-reached={fraction >= 1 || undefined}
            max={1}
            value={fraction}
            aria-label="Progress toward the daily goal"
          />
        )}
      </div>
      <div className="today-statistics-metrics">
        {/* One metric order everywhere: Study time, Words practiced, Sessions completed. */}
        <SummaryMetric label="Words practiced" value={today.words} />
        <SummaryMetric label="Sessions completed" value={today.sessions} />
      </div>
    </section>
  );
}
