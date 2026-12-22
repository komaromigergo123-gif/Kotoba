import { useEffect, useId, useState, type ReactElement } from 'react';
import { Check, Clock } from 'lucide-react';
import { useApp } from '../app/context';
import { VOICE_VOLUME_SLOT } from '../pronunciation/VoiceVolume';
import { Button, Dialog } from '../components/ui';
import { db } from '../db/database';
import type { DailyGoal } from '../domain/models';
import {
  dailyGoalOf,
  dailyProgress,
  formatMinutes,
  goalPresets,
  indicatorParts,
  parseGoalMinutes,
  wholeMinutes,
} from './dailyGoal';
import { useTodayStudyTime } from './useToday';

const RADIUS = 15;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function ProgressRing({ ms, goal }: { ms: number; goal: DailyGoal }) {
  const { state, fraction } = dailyProgress(ms, goal);
  return (
    <span className="study-ring" data-state={state} aria-hidden="true">
      <svg className="study-ring-arc" viewBox="0 0 36 36" width="36" height="36">
        <circle className="study-ring-track" cx="18" cy="18" r={RADIUS} />
        {goal.enabled && fraction > 0 && (
          <circle
            className="study-ring-value"
            cx="18"
            cy="18"
            r={RADIUS}
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={CIRCUMFERENCE * (1 - fraction)}
            transform="rotate(-90 18 18)"
          />
        )}
      </svg>
      {state === 'reached' ? <Check size={16} strokeWidth={2.5} /> : <Clock size={16} />}
    </span>
  );
}

function spokenSummary(ms: number, goal: DailyGoal) {
  const studied = formatMinutes(wholeMinutes(ms)) + ' ' + indicatorParts(ms, goal).seconds;
  if (!goal.enabled) return `Today's study time: ${studied}`;
  const reached = ms >= goal.minutes * 60_000 ? ', goal reached' : '';
  return `Today's study time: ${studied} of ${formatMinutes(goal.minutes)}${reached}`;
}

function GoalSettings({ ms, goal }: { ms: number; goal: DailyGoal }) {
  const { run } = useApp();
  const id = useId();
  const [draft, setDraft] = useState(String(goal.minutes));
  useEffect(() => setDraft(String(goal.minutes)), [goal.minutes]);
  const save = (change: Partial<DailyGoal>) =>
    void run(() =>
      db.transaction('rw', db.settings, async () => {
        const latest = await db.settings.get('user');
        if (!latest) return;
        await db.settings.update('user', { dailyGoal: { ...dailyGoalOf(latest), ...change } });
      }),
    );
  const invalid = parseGoalMinutes(draft) === undefined;
  const { fraction } = dailyProgress(ms, goal);
  const studied = wholeMinutes(ms);
  return (
    <div className="stack daily-goal-settings">
      <div className="daily-goal-summary">
        <strong>{formatMinutes(studied)}</strong>
        <span className="muted">
          {goal.enabled ? `of ${formatMinutes(goal.minutes)} today` : 'studied today'}
        </span>
      </div>
      {goal.enabled && (
        <progress
          className="daily-goal-progress"
          data-reached={fraction >= 1 || undefined}
          max={1}
          value={fraction}
          aria-label="Progress toward the daily goal"
        />
      )}
      <label className="check-line">
        <input
          type="checkbox"
          checked={goal.enabled}
          onChange={(event) => save({ enabled: event.target.checked })}
        />
        Daily goal
      </label>
      {goal.enabled && (
        <>
          <div className="field">
            <label htmlFor={id}>Minutes per day</label>
            <input
              id={id}
              type="number"
              inputMode="numeric"
              min={1}
              max={1440}
              step={1}
              value={draft}
              aria-invalid={invalid || undefined}
              aria-describedby={invalid ? `${id}-error` : undefined}
              onChange={(event) => {
                setDraft(event.target.value);
                const minutes = parseGoalMinutes(event.target.value);
                if (minutes !== undefined && minutes !== goal.minutes) save({ minutes });
              }}
              onBlur={() => setDraft(String(goal.minutes))}
            />
            {invalid && (
              <p id={`${id}-error`} className="muted">
                Enter whole minutes from 1 to 1440.
              </p>
            )}
          </div>
          <div className="goal-presets" role="group" aria-label="Common goals">
            {goalPresets.map((minutes) => (
              <Button
                key={minutes}
                variant="secondary"
                aria-pressed={goal.minutes === minutes}
                onClick={() => save({ minutes })}
              >
                {formatMinutes(minutes)}
              </Button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** The themed Today's study time dialog, opened by the indicator and by Statistics' Today. */
export function DailyGoalDialog({
  ms,
  goal,
  trigger,
}: {
  ms: number;
  goal: DailyGoal;
  trigger: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title="Today's study time"
      className="daily-goal-dialog"
      trigger={trigger}
    >
      {open && <GoalSettings ms={ms} goal={goal} />}
    </Dialog>
  );
}

/**
 * Today's study time and the optional daily goal, in the shell's top bar (v0.14.6). The
 * bar is desktop and tablet only (v0.14.10): on phones Home and Statistics carry today's time.
 * Voice volume appears beside it in exercises and in Settings → Audio (v0.17.1).
 */
export function DailyStudyIndicator() {
  const { settings } = useApp();
  const { ms } = useTodayStudyTime();
  const goal = dailyGoalOf(settings);
  const time = ms;
  const parts = indicatorParts(time, goal);
  const { state } = dailyProgress(time, goal);
  return (
    <div className="study-topbar">
      {/* An exercise with audio puts its volume here (`VoiceVolume`, v0.17.1). */}
      <div id={VOICE_VOLUME_SLOT} className="study-topbar-voice" />
      <div className="study-topbar-controls">
        <DailyGoalDialog
          ms={time}
          goal={goal}
          trigger={
            <button
              type="button"
              className="study-indicator"
              data-state={state}
              aria-label={spokenSummary(time, goal)}
              aria-haspopup="dialog"
            >
              <ProgressRing ms={time} goal={goal} />
              <span className="study-indicator-time">
                {parts.main} <span className="study-seconds">{parts.seconds}</span>
                {parts.target}
              </span>
            </button>
          }
        />
      </div>
    </div>
  );
}
