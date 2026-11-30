import { useEffect, useState } from 'react';
import { Button } from '../components/ui';
type InstallEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> };
let pendingInstall: InstallEvent | undefined;
if (typeof window !== 'undefined')
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    pendingInstall = event as InstallEvent;
  });
export function InstallSettings() {
  const [prompt, setPrompt] = useState<InstallEvent | undefined>(pendingInstall);
  const [waiting, setWaiting] = useState<ServiceWorker>();
  const [error, setError] = useState('');
  useEffect(() => {
    const install = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallEvent);
    };
    window.addEventListener('beforeinstallprompt', install);
    let disposed = false;
    if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.getRegistration().then((registration) => {
        if (!registration || disposed) return;
        setWaiting(registration.waiting ?? undefined);
        registration.addEventListener('updatefound', () => {
          registration.installing?.addEventListener('statechange', () => {
            if (!disposed) setWaiting(registration.waiting ?? undefined);
          });
        });
      });
    }
    return () => {
      disposed = true;
      window.removeEventListener('beforeinstallprompt', install);
    };
  }, []);
  return (
    <section className="panel stack">
      <h2>Install & update</h2>
      {prompt && (
        <Button
          onClick={() => {
            void prompt
              .prompt()
              .then(() => {
                pendingInstall = undefined;
                setPrompt(undefined);
              })
              .catch(() => setError('Installation was unavailable. Use the browser menu.'));
          }}
        >
          Install Kotoba
        </Button>
      )}
      <p>Chrome: menu → Install app. Safari: Share → Add to Home Screen → Open as Web App.</p>
      <p className="muted">
        Open once online for offline use. Keep site data to preserve your progress.
      </p>
      {waiting && (
        <Button
          variant="secondary"
          onClick={() => {
            if (
              !confirm(
                'Apply the update and reload? Submitted progress and pending synchronization are retained. Finish typing an unsubmitted answer first.',
              )
            )
              return;
            navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), {
              once: true,
            });
            waiting.postMessage({ type: 'SKIP_WAITING' });
          }}
        >
          Apply available update
        </Button>
      )}
      {error && <p role="status">{error}</p>}
    </section>
  );
}
