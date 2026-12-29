import { useEffect, useState } from 'react';
import { version } from '../../package.json';
import { Button } from '../components/ui';
import { useConfirm } from '../components/ConfirmDialog';
import { PerformanceDiagnostics, ReportProblem } from '../diagnostics/ReportProblem';
import { useAppUpdateStatus } from './updates';

const RELEASE_NOTES = 'https://github.com/komaromigergo123-gif/Kotoba/blob/main/CHANGELOG.md';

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
  const [confirm, confirmation] = useConfirm();
  const installed =
    typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches;
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const showInstall = !installed && (!!prompt || touch || !!installError);
  useEffect(() => {
    const install = (event: Event) => setPrompt(event as InstallEvent);
    window.addEventListener('beforeinstallprompt', install);
    return () => window.removeEventListener('beforeinstallprompt', install);
  }, []);
  return (
    <>
      {confirmation}
      <section className="panel stack">
        <h2>About Kotoba</h2>
        <p className="app-version">
          <strong>Version {version}</strong>
        </p>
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
              onClick={() =>
                void confirm({
                  title: 'Reload Kotoba to update?',
                  message: 'Submitted progress and pending synchronization are retained.',
                  confirmLabel: 'Reload Kotoba',
                  action: () => window.kotobaUpdates?.apply(),
                })
              }
            >
              {update === 'available' ? 'Apply available update' : 'Reload Kotoba'}
            </Button>
          )}
          <ReportProblem />
        </div>
        {updateMessages[update] && <p role="status">{updateMessages[update]}</p>}
        <a className="release-notes" href={RELEASE_NOTES} target="_blank" rel="noreferrer">
          Release notes
        </a>
      </section>
      <PerformanceDiagnostics />
      {/* Install guidance only where it applies (v0.16.0): not once installed, and on
          desktop only when the browser offers installation. */}
      {showInstall && (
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
          {!prompt && (
            <p>
              In Chrome, use Install app in the menu. In Safari, use Share → Add to Home Screen.
            </p>
          )}
          {installError && <p role="status">{installError}</p>}
        </section>
      )}
    </>
  );
}
