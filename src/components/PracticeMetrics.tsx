import { percent, summarize } from '../analytics/metrics';
import type { Attempt } from '../domain/models';

export function SelfAssessmentSummary({ attempts }: { attempts: Attempt[] }) {
  const self = summarize(attempts).self;
  if (!self.total) return null;
  return (
    <div className="panel self-assessment-summary">
      <h2>Self-assessed recall</h2>
      <p>
        <strong>{percent(self.fullRate)} full recall</strong> · {percent(self.partialRate)} partial
        recall · {percent(self.unknownRate)} unknown
      </p>
      <p>
        {self.known} known · {self.partial} partially known · {self.unknown} unknown · {self.total}{' '}
        total assessed words
      </p>
      <small>
        Self-assessed full recall = Knew it / completed self-assessments. Separate from objectively
        checked recall.
      </small>
    </div>
  );
}
export function ObjectiveBreakdown({ attempts }: { attempts: Attempt[] }) {
  const m = summarize(attempts);
  return (
    <div className="panel metric-breakdown">
      <p>
        Independent recall: {percent(m.recallAccuracy)} · {m.recallTotal} eligible initial answers
      </p>
      <p>
        Recognition: {percent(m.recognitionAccuracy)} · {m.recognitionTotal} eligible initial
        answers
      </p>
      <p>
        Corrective success: {percent(m.correctiveRate)} · {m.correctiveTotal} unassisted checked
        retries
      </p>
      <p>
        Assisted performance: {percent(m.assistedRate)} · {m.assistedChecked} checked answers
      </p>
      <small>
        {m.skipped} skips · {m.revealed} explicit reveals · {m.assisted} assisted ·{' '}
        {m.introductions} introductions · {m.overrides} overrides · {m.equivalents} valid
        equivalents
      </small>
    </div>
  );
}
