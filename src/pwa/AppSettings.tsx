import { useEffect, useState } from 'react';
import { version } from '../../package.json';
import { Button } from '../components/ui';
import { useAppUpdateStatus } from './updates';

type InstallEvent = Event & { prompt(): Promise<void> };
let pendingInstall: InstallEvent | undefined;
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  pendingInstall = event as InstallEvent;
});

const updateMessages: Record<AppUpdateStatus, string> = {
  idle: '',
  checking: 'Checking for updates…',
  current: 'Kotoba is up to date.',
  available: 'An update is available.',
  offline: 'Connect to the internet to check for updates.',
  unavailable: 'Update checks are unavailable in this browser.',
  error: 'The update could not be completed. Try again online.',
  applying: 'Applying update…',
  reload: 'Reload to finish updating Kotoba.',
};

export function AppSettings() {
  const [prompt, setPrompt] = useState(pendingInstall);
  const [installError, setInstallError] = useState('');
  const update = useAppUpdateStatus();
  useEffect(() => {
    const install = (event: Event) => setPrompt(event as InstallEvent);
    window.addEventListener('beforeinstallprompt', install);
    return () => window.removeEventListener('beforeinstallprompt', install);
  }, []);
  return (
    <>
      <section className="panel stack">
        <h2>Application updates</h2>
        <p>Kotoba v{version}</p>
        <div className="inline">
          <Button
            variant="secondary"
            disabled={['checking', 'unavailable', 'available', 'applying', 'reload'].includes(
              update,
            )}
            onClick={() => void window.kotobaUpdates?.check()}
          >
            Check for updates
          </Button>
          {(update === 'available' || update === 'reload') && (
            <Button
              onClick={() => {
                if (
                  confirm(
                    'Reload Kotoba to update? Submitted progress and pending synchronization are retained.',
                  )
                )
                  window.kotobaUpdates?.apply();
              }}
            >
              {update === 'available' ? 'Apply available update' : 'Reload Kotoba'}
            </Button>
          )}
        </div>
        {updateMessages[update] && <p role="status">{updateMessages[update]}</p>}
      </section>
      <section className="panel stack">
        <h2>Install Kotoba</h2>
        {prompt && (
          <Button
            onClick={() => {
              setPrompt(undefined);
              pendingInstall = undefined;
              void prompt
                .prompt()
                .catch(() => setInstallError('Install Kotoba from the browser menu.'));
            }}
          >
            Install Kotoba
          </Button>
        )}
        <p>Chrome uses Install app in the menu. In Safari, use Share → Add to Home Screen.</p>
        {installError && <p role="status">{installError}</p>}
      </section>
    </>
  );
}
