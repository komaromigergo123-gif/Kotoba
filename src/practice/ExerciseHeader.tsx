import type { ReactNode } from 'react';
import { Check, RotateCcw, X } from 'lucide-react';
import { Button, IconButton } from '../components/ui';
import { VoiceVolume, VoiceVolumeButton } from '../pronunciation/VoiceVolume';
import { FooterTargets, usePhoneFooter } from './ExerciseFooter';

export type ExerciseDetails = {
  packName: string;
  coverage?: { introduced: number; total: number };
  group?: { number: number; introduced: number; total: number };
};

/**
 * Quiet context under the activity title: the pack, its group and introduction coverage, on one
 * line or balanced over two. What the title already says (the group's number) and what is
 * finished (a fully introduced group's count) is left out.
 */
function detailsText(activity: string, { packName, coverage, group }: ExerciseDetails) {
  const named = group && activity === `Group ${group.number}`;
  const introducing = group && (named || group.introduced < group.total);
  return [
    packName,
    group &&
      [
        !named && `Group ${group.number}`,
        introducing && `${group.introduced} / ${group.total} introduced`,
      ]
        .filter(Boolean)
        .join(': '),
    coverage &&
      `${coverage.introduced} / ${coverage.total} ${group ? 'in pack' : 'introduced in pack'}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function ExerciseHeader({
  activity,
  details,
  step,
  busy,
  history,
  finishLabel = 'Finish session',
  finishDisabled = false,
  voice = true,
  onExit,
  onFinish,
}: {
  activity: string;
  details?: ExerciseDetails;
  step?: 'introduction' | 'practice';
  busy: boolean;
  /** Session history, opposite the exit control; absent in protected assessments. */
  history?: ReactNode;
  /** A sectioned final exam ends with Submit exam instead of Finish session (D14). */
  finishLabel?: string;
  /** Finishing is unavailable while leaving still is (a covered exam). */
  finishDisabled?: boolean;
  /** Voice volume, at the top right; left out where nothing is spoken (exams). */
  voice?: boolean;
  onExit: () => void;
  onFinish: () => void;
}) {
  const summary = details && detailsText(activity, details);
  const phone = usePhoneFooter();
  return (
    <>
      {voice && !phone && <VoiceVolume />}
      <header className="exercise-header">
        <div className="exercise-header-start">
          <IconButton
            aria-label="Save & exit"
            tooltip="Save & exit"
            disabled={busy}
            onClick={onExit}
          >
            <X size={21} />
          </IconButton>
        </div>
        <div className="exercise-header-title">
          <h1>{activity}</h1>
          {summary && <p className="exercise-header-details">{summary}</p>}
        </div>
        <div className="exercise-header-end">
          {voice && phone && <VoiceVolumeButton disabled={busy} />}
          {history}
          {/* Phones keep Finish session in the bottom controls (ExerciseActions). */}
          <Button
            type="button"
            variant="ghost"
            className="exercise-header-finish"
            disabled={busy || finishDisabled}
            onClick={onFinish}
          >
            {finishLabel}
          </Button>
        </div>
      </header>
      {step && (
        <ol className="exercise-steps" aria-label="Group learning steps">
          <li
            aria-current={step === 'introduction' ? 'step' : undefined}
            className={step === 'practice' ? 'step-complete' : undefined}
          >
            {step === 'practice' && (
              <>
                <Check size={13} aria-hidden="true" />
                <span className="sr-only">Completed: </span>
              </>
            )}
            Introduction
          </li>
          <li aria-current={step === 'practice' ? 'step' : undefined}>Practice</li>
        </ol>
      )}
    </>
  );
}

export function ExerciseActions({
  children,
  busy,
  finishLabel = 'Finish session',
  onFinish,
}: {
  children?: ReactNode;
  busy: boolean;
  finishLabel?: string;
  onFinish: () => void;
}) {
  // On phones the footer stays at the bottom of the screen: the exercise's primary action and
  // Reveal answer (FooterSlot) above Undo and Finish session (v0.14.11).
  return (
    <div className="exercise-footer">
      <FooterTargets />
      <div className="question-actions exercise-actions">
        {children}
        <Button
          type="button"
          variant="ghost"
          className="mobile-finish-session"
          disabled={busy}
          onClick={onFinish}
        >
          {finishLabel}
        </Button>
      </div>
    </div>
  );
}

export function ExerciseProgress({
  label,
  position,
  total,
  completed,
  retry,
  retries = 0,
}: {
  label: string;
  position: number;
  total?: number;
  completed: number;
  /** The ID of the current question when it repeats a missed answer. */
  retry?: string;
  /** Repeats added to the planned questions so far. */
  retries?: number;
}) {
  const bounded = total !== undefined && total > 0;
  return (
    <div className="exercise-progress">
      <div className="exercise-progress-label">
        <div className="exercise-progress-name">
          <h2>{label}</h2>
          {/* A status, never a control (v0.17.3). One element per question, so its brief emphasis
              plays once and not again while the learner answers. */}
          {retry && (
            <span key={retry} className="retry-status">
              <RotateCcw size={16} aria-hidden="true" /> Retry question
            </span>
          )}
        </div>
        {bounded && retries > 0 && (
          <span className="exercise-retries">
            <span>includes </span>
            {retries} {retries === 1 ? 'retry' : 'retries'}
          </span>
        )}
        <span className="exercise-count">
          {bounded ? `${Math.min(position, total)} / ${total}` : `${completed} completed`}
        </span>
      </div>
      <progress
        aria-label={`${label} progress`}
        aria-valuetext={bounded ? `${Math.min(completed, total)} of ${total} completed` : undefined}
        value={bounded ? Math.min(completed, total) : undefined}
        max={bounded ? total : undefined}
      />
    </div>
  );
}
