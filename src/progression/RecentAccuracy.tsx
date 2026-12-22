import { percent, type recentAccuracy } from '../analytics/metrics';

/**
 * Accuracy of the latest checked answers (v0.17.0, 15A), always beside Preparation progress: the
 * one is earned and stays, the other follows recent results.
 */
export function RecentAccuracy({ recent }: { recent: ReturnType<typeof recentAccuracy> }) {
  if (!recent.count) return null;
  return (
    <p className="muted recent-accuracy">
      Recent accuracy <strong>{percent(recent.accuracy)}</strong> · last {recent.count} checked{' '}
      {recent.count === 1 ? 'answer' : 'answers'}
    </p>
  );
}
