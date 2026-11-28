import { percent, summarize } from '../analytics/metrics';
import type { Attempt } from '../domain/models';
import { dimension, selfAssessmentEvidence } from '../analytics/metrics';
import { skillLabels } from '../domain/models';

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
        completed self-assessments
      </p>
      <details>
        <summary>Recall details</summary>
        <small>
          Self-assessed full recall = Knew it / completed self-assessments. Separate from
          objectively checked recall.
        </small>
        {(['meaning', 'production', 'reading'] as const).map((skill) => {
          const evidence = selfAssessmentEvidence(attempts.filter((a) => dimension(a) === skill));
          if (
            !evidence.unassisted.total &&
            !evidence.readingAssisted.total &&
            !evidence.otherAssisted.total &&
            !evidence.unknownAssistance.total
          )
            return null;
          return (
            <p key={skill}>
              {skillLabels[skill]}: {evidence.unassisted.known}/{evidence.unassisted.total}{' '}
              unassisted full recall · {evidence.readingAssisted.known}/
              {evidence.readingAssisted.total} reading-assisted full recall ·{' '}
              {evidence.otherAssisted.total} other assisted · {evidence.unknownAssistance.total}{' '}
              assistance unknown (historical)
            </p>
          );
        })}
      </details>
    </div>
  );
}
export function ObjectiveBreakdown({ attempts }: { attempts: Attempt[] }) {
  const m = summarize(attempts);
  return (
    <details className="panel metric-breakdown">
      <summary>Checked answer details</summary>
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
    </details>
  );
}
