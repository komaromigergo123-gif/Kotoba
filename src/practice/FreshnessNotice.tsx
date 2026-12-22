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
 * Nothing while the check is quick and unnoticed; a short line while an action waits for it; and
 * a choice when the account cannot be reached.
 */
export function FreshnessNotice({ waiting }: { waiting: boolean }) {
  const phase = useSyncExternalStore(freshness.subscribe, freshness.snapshot, freshness.snapshot);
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
  return waiting && phase === 'checking' ? (
    <p className="freshness-checking muted" role="status">
      Checking for progress from your other devices…
    </p>
  ) : null;
}
