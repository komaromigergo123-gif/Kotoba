import { useState, useSyncExternalStore } from 'react';
import { useApp } from '../app/context';
import { Button, Dialog } from '../components/ui';
import { download } from '../transfer/download';
import { diagnosticReport } from './report';
import {
  clearSpeed,
  measurementStatus,
  speedReport,
  startSpeed,
  stopSpeed,
  subscribeSpeed,
} from './speed';

/** Report a problem under About Kotoba (v0.17.0): the learner reads the report, then saves it. */
export function ReportProblem() {
  const { run } = useApp();
  const [text, setText] = useState<string>();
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

export function PerformanceDiagnostics() {
  const status = useSyncExternalStore(subscribeSpeed, measurementStatus);
  const active = status === 'active';
  return (
    <section className="panel stack" aria-labelledby="speed-measurement">
      <h2 id="speed-measurement">Performance diagnostics</h2>
      <p role="status">
        {active
          ? 'Measuring. Practice as usual, then come back here to download the report. Measuring stops after a day.'
          : status === 'saved'
            ? 'Stopped. Measurements are saved on this device. Starting again replaces them.'
            : 'Off. No measurements saved.'}
      </p>
      <p className="muted">
        Measure answers, typing and Continue. Timings, counts and exercise types stay on this
        device. The report contains no vocabulary or answers.
      </p>
      <div className="settings-actions">
        <Button variant="secondary" onClick={active ? stopSpeed : startSpeed}>
          {active ? 'Stop measuring' : 'Start measuring'}
        </Button>
        <Button
          variant="secondary"
          disabled={status === 'empty'}
          onClick={() =>
            download(
              JSON.stringify({ speed: speedReport() }, null, 2),
              'kotoba-speed.json',
              'application/json',
            )
          }
        >
          Download report
        </Button>
        <Button variant="ghost" disabled={status === 'empty'} onClick={clearSpeed}>
          Clear measurements
        </Button>
      </div>
    </section>
  );
}
