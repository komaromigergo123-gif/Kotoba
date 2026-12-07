import { ActionDialog } from './ui';
import { percent, summarize } from '../analytics/metrics';
import type { Attempt } from '../domain/models';
import { mentalRatingLabels } from '../domain/labels';

export function ObjectiveBreakdown({ attempts }: { attempts: Attempt[] }) {
  const m = summarize(attempts);
  return (
    <ActionDialog title="Answer details">
      {!!m.self.total && (
        <p>
          Mental recall: {m.self.known} {mentalRatingLabels.knew} · {m.self.partial}{' '}
          {mentalRatingLabels.partial} · {m.self.unknown} {mentalRatingLabels['did-not-know']}
        </p>
      )}
      <p>
        Independent recall: {percent(m.recallAccuracy)} · {m.recallTotal} eligible initial answers
      </p>
      {m.constructionTotal > 0 && (
        <p>
          Word building accuracy {percent(m.constructionAccuracy)} · {m.constructionTotal} checked
          answers
        </p>
      )}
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
    </ActionDialog>
  );
}
