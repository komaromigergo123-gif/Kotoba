import { useEffect } from 'react';
import { useApp } from '../app/context';
import { Button } from '../components/ui';
import { harmless, recordProblem } from './problems';

/** Reports a failed operation inside the open application instead of covering it (v0.17.0). */
export function RuntimeProblems() {
  const { notify } = useApp();
  useEffect(
    () =>
      window.kotobaStartup?.onProblem((stage, error) => {
        if (harmless(error)) return;
        recordProblem(stage, error);
        // A page that cannot load or render shows its own message.
        if (stage !== 'runtime' && stage !== 'runtime-promise') return;
        notify(
          'That didn’t work. Answers and edits you already submitted are saved. Try the last step once more; if it fails again, reload.',
          'error',
        );
      }),
    [notify],
  );
  return null;
}

/** Replaces a page that failed after Kotoba had opened. */
export function PageProblem() {
  return (
    <main className="page-problem">
      <section className="panel stack" role="alert">
        <h1>This page could not be shown</h1>
        <p>
          Answers and edits you already submitted are saved on this device. An unfinished practice
          continues where it was.
        </p>
        <div className="settings-actions">
          <Button onClick={() => location.reload()}>Reload</Button>
          <Button variant="secondary" onClick={() => location.assign(import.meta.env.BASE_URL)}>
            Open Home
          </Button>
        </div>
      </section>
    </main>
  );
}
