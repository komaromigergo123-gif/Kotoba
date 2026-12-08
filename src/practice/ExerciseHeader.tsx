import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Check, MoreHorizontal, X } from 'lucide-react';
import { Button, IconButton } from '../components/ui';

export type ExerciseDetails = {
  packName: string;
  coverage?: { introduced: number; total: number };
  group?: { number: number; introduced: number; total: number };
};

export function ExerciseHeader({
  activity,
  details,
  step,
  busy,
  history,
  onExit,
  onFinish,
}: {
  activity: string;
  details?: ExerciseDetails;
  step?: 'introduction' | 'practice';
  busy: boolean;
  /** Session history, opposite the exit control; absent in protected assessments. */
  history?: ReactNode;
  onExit: () => void;
  onFinish: () => void;
}) {
  const [open, setOpen] = useState(false);
  const options = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  useEffect(() => {
    if (!open) return;
    const dismissOutside = (event: PointerEvent | FocusEvent) => {
      if (event.target instanceof Node && !options.current?.contains(event.target)) setOpen(false);
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && options.current?.contains(document.activeElement)) {
        event.preventDefault();
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    document.addEventListener('keydown', dismissOnEscape);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('focusin', dismissOutside);
      document.removeEventListener('keydown', dismissOnEscape);
    };
  }, [open]);
  return (
    <>
      <header className="exercise-header">
        <IconButton aria-label="Save & exit" tooltip="Save & exit" disabled={busy} onClick={onExit}>
          <X size={21} />
        </IconButton>
        <h1>{activity}</h1>
        <div className="exercise-header-end">
          {history}
          <div className="exercise-overflow" ref={options}>
            <IconButton
              tooltip="Session options"
              ref={trigger}
              aria-label="Session options"
              aria-expanded={open}
              aria-controls={open ? panelId : undefined}
              disabled={busy}
              onClick={() => setOpen(!open)}
            >
              <MoreHorizontal size={22} />
            </IconButton>
            {open && (
              <div className="exercise-menu" id={panelId}>
                {details && (
                  <div className="exercise-menu-details">
                    <strong>{details.packName}</strong>
                    {details.coverage && (
                      <span>
                        {details.coverage.introduced} / {details.coverage.total} introduced in pack
                      </span>
                    )}
                    {details.group && (
                      <span>
                        Group {details.group.number} · {details.group.introduced} /{' '}
                        {details.group.total} introduced
                      </span>
                    )}
                  </div>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setOpen(false);
                    trigger.current?.focus();
                    onFinish();
                  }}
                >
                  Finish session
                </Button>
              </div>
            )}
          </div>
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
  onFinish,
}: {
  children?: ReactNode;
  busy: boolean;
  onFinish: () => void;
}) {
  return (
    <div className="question-actions exercise-actions">
      {children}
      <Button
        type="button"
        variant="ghost"
        className="mobile-finish-session"
        disabled={busy}
        onClick={onFinish}
      >
        Finish session
      </Button>
    </div>
  );
}

export function ExerciseProgress({
  label,
  position,
  total,
  completed,
  retry,
}: {
  label: string;
  position: number;
  total?: number;
  completed: number;
  retry?: boolean;
}) {
  const bounded = total !== undefined && total > 0;
  return (
    <div className="exercise-progress">
      <div className="exercise-progress-label">
        <h2>{label}</h2>
        {retry && <span className="muted">Retry</span>}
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
