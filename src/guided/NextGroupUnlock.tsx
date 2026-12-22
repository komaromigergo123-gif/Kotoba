import {
  MIXED_PREPARATION_LABEL,
  NEXT_GROUP_THRESHOLD,
  NEXT_GROUP_UNLOCK_LABEL,
} from './progression';

/** Shown once, where a pack's group learning ends (v0.17.0, 10A). */
export function MixedPreparationNote() {
  return (
    <p className="mixed-preparation-note">
      <strong>{MIXED_PREPARATION_LABEL} begins</strong>
      Every group is introduced. Practice now mixes all exercises, whatever your Learning focus.
    </p>
  );
}

/**
 * The newest group's real preparation with a marker where the next group unlocks (v0.17.0, 21A),
 * so 30% reads as 30% and not as most of the way to a separate goal.
 */
export function NextGroupUnlock({
  percent,
  ready,
  detail,
}: {
  percent: number;
  ready: boolean;
  detail: string;
}) {
  return (
    <div className="next-group-unlock" data-ready={ready || undefined}>
      <div className="progress-line">
        <div>
          <strong>{NEXT_GROUP_UNLOCK_LABEL}</strong>
          <span>{percent}%</span>
        </div>
        <div className="threshold-progress">
          <progress
            aria-label={NEXT_GROUP_UNLOCK_LABEL}
            aria-valuetext={`${percent}%, ${ready ? 'unlocked' : `unlocks at ${NEXT_GROUP_THRESHOLD}%`}`}
            max={100}
            value={percent}
          />
          <span
            className="threshold-marker"
            aria-hidden="true"
            style={{ insetInlineStart: `${NEXT_GROUP_THRESHOLD}%` }}
          />
        </div>
      </div>
      <p className="muted">
        {detail}
        {!ready && ` · unlocks at ${NEXT_GROUP_THRESHOLD}%`}
      </p>
    </div>
  );
}
