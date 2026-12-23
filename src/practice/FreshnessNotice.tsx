import { useEffect, useSyncExternalStore } from 'react';
import { Button } from '../components/ui';
import { freshness } from '../sync/service';

/** Studying on after a quiet while looks for progress from other devices first (v0.17.1). */
export function useFreshActivity() {
  useEffect(() => {
    const active = () => freshness.active();
    window.addEventListener('pointerdown', active, true);
    window.addEventListener('keydown', active, true);
    return () => {
      window.removeEventListener('pointerdown', active, true);
      window.removeEventListener('keydown', active, true);
    };
  }, []);
}

/**
 * Nothing until an action has to wait for the check; then a short line, and a choice when the
 * account cannot be reached. Reading a question never shows either.
 */
export function FreshnessNotice() {
  const phase = useSyncExternalStore(freshness.subscribe, freshness.snapshot, freshness.snapshot);
  const holding = useSyncExternalStore(freshness.subscribe, freshness.holding, freshness.holding);
  if (!holding) return null;
  if (phase === 'unreachable')
    return (
      <div className="freshness-notice" role="status">
        <p>Your other devices’ latest progress could not be checked.</p>
        <div className="inline">
          <Button type="button" variant="secondary" onClick={freshness.retry}>
            Try again
          </Button>
          <Button type="button" variant="ghost" onClick={freshness.proceed}>
            Continue on this device
          </Button>
        </div>
      </div>
    );
  return phase === 'checking' ? (
    <p className="freshness-checking muted" role="status">
      Checking for progress from your other devices…
    </p>
  ) : null;
}
