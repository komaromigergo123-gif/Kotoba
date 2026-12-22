import { useState } from 'react';
import { useApp } from '../app/context';
import { Button, Dialog } from '../components/ui';
import { download } from '../transfer/download';
import { diagnosticReport } from './report';

/** Report a problem under About Kotoba (v0.17.0): the learner reads the report, then saves it. */
export function ReportProblem() {
  const { run } = useApp();
  const [text, setText] = useState<string>();
  return (
    <>
      <Button
        variant="secondary"
        onClick={() =>
          void run(async () => setText(JSON.stringify(await diagnosticReport(), null, 2)))
        }
      >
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
