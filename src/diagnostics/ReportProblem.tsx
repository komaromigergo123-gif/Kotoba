import { useState, useSyncExternalStore } from 'react';
import { useApp } from '../app/context';
import { Button, Dialog } from '../components/ui';
import { download } from '../transfer/download';
import { diagnosticReport } from './report';
import { clearSpeed, measuring, startSpeed, stopSpeed, subscribeSpeed } from './speed';

/** Report a problem under About Kotoba (v0.17.0): the learner reads the report, then saves it. */
export function ReportProblem() {
  const { run } = useApp();
  const [text, setText] = useState<string>();
  const active = useSyncExternalStore(subscribeSpeed, measuring);
  const build = () => run(async () => setText(JSON.stringify(await diagnosticReport(), null, 2)));
  return (
    <>
      <Button variant="secondary" onClick={() => void build()}>
        Report a problem
      </Button>
      <Dialog
        open={text !== undefined}
        onOpenChange={(open) => !open && setText(undefined)}
        title="Report a problem"
        className="report-problem"
      >
        <div className="stack">
          <p>
            This report describes the app, this browser and how much data there is. It contains no
            words, answers, notes, email address or account details, and Kotoba sends it nowhere.
          </p>
          <section className="speed-measurement" aria-labelledby="speed-measurement">
            <h3 id="speed-measurement">Is Kotoba slow on this device?</h3>
            <p className="muted">
              {active
                ? 'Measuring. Practice as usual, then come back here and download the report. Measuring stops by itself after a day.'
                : 'Measure how long answers, Continue and other steps take while you practice. Only times and exercise types are kept, on this device.'}
            </p>
            <Button
              variant="secondary"
              onClick={() => {
                if (active) stopSpeed();
                else {
                  clearSpeed();
                  startSpeed();
                }
                void build();
              }}
            >
              {active ? 'Stop measuring' : 'Measure speed'}
            </Button>
          </section>
          <pre tabIndex={0} aria-label="Report contents">
            {text}
          </pre>
          <p className="muted">
            Save the file and send it yourself with a short description of what went wrong.
          </p>
          <div className="settings-actions">
            <Button
              onClick={() =>
                download(
                  text!,
                  `kotoba-report-${new Date().toISOString().slice(0, 10)}.json`,
                  'application/json',
                )
              }
            >
              Download report
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
