import { useSyncExternalStore } from 'react';
import { Button } from '../components/ui';
import { isOutdatedTab, subscribeOutdated } from '../db/writer';

/** Shown in a tab that another tab's update made read-only (v0.17.0). */
export function OutdatedTab() {
  const outdated = useSyncExternalStore(subscribeOutdated, isOutdatedTab);
  return outdated ? (
    <div role="alert" className="outdated-tab">
      <p>
        <strong>Kotoba was updated in another tab.</strong> This tab can be read but can’t save.
        Everything saved before is kept; reload to continue here.
      </p>
      <Button onClick={() => location.reload()}>Reload this tab</Button>
    </div>
  ) : null;
}
