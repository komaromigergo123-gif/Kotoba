import { useState } from 'react';
import { Flag } from 'lucide-react';
import { percent, effectiveDifficulty, type Status, type wordMetrics } from '../analytics/metrics';
import { Dialog } from '../components/ui';
import { formatWhen } from '../app/when';
import type { Word } from '../domain/models';
import { DifficultyReasons } from './DifficultWords';

type Metrics = ReturnType<typeof wordMetrics>;

/** The plain word statuses (v0.17.0, 22A). Difficulty is a separate flag, never a status. */
export const wordStatuses = ['New', 'Learning', 'Familiar', 'Strong'] as const;
export type WordStatusName = (typeof wordStatuses)[number];
const names: Record<Status, WordStatusName> = {
  Unpracticed: 'New',
  Learning: 'Learning',
  Struggling: 'Learning',
  Familiar: 'Familiar',
  Strong: 'Strong',
};
export const wordStatus = (metrics?: Pick<Metrics, 'status'>): WordStatusName =>
  names[metrics?.status ?? 'Unpracticed'];

const explanations: Record<WordStatusName, string> = {
  New: 'Not practiced yet.',
  Learning: 'Practiced, without enough correct answers yet.',
  Familiar: 'Most recent answers are correct.',
  Strong: 'Recalled correctly in several sessions.',
};

/** One status and, when it applies, the difficult flag; the evidence opens on tap. */
export function WordStatus({ word, metrics }: { word: Word; metrics: Metrics }) {
  const [open, setOpen] = useState(false);
  const status = wordStatus(metrics);
  const difficult = effectiveDifficulty(word, metrics);
  return (
    <>
      <button
        type="button"
        className="word-status"
        aria-label={`${word.japanese}: ${status}${difficult ? ', difficult' : ''}. Show details`}
        onClick={() => setOpen(true)}
      >
        <span className={`status status-${status.toLowerCase()}`}>{status}</span>
        {difficult && <Flag className="word-status-flag" size={14} aria-hidden="true" />}
      </button>
      <Dialog open={open} onOpenChange={setOpen} title={`${word.japanese} · ${status}`}>
        {open && (
          <div className="stack word-status-details">
            <p>{explanations[status]}</p>
            <dl className="word-status-facts">
              <div>
                <dt>Accuracy</dt>
                <dd>{percent(metrics.accuracy)}</dd>
              </div>
              <div>
                <dt>Answers</dt>
                <dd>{metrics.count}</dd>
              </div>
              <div>
                <dt>Last practiced</dt>
                <dd>{metrics.last ? formatWhen(metrics.last) : 'Never'}</dd>
              </div>
            </dl>
            {difficult && (
              <section className="stack">
                <h3>Difficult</h3>
                <DifficultyReasons word={word} metrics={metrics} />
              </section>
            )}
          </div>
        )}
      </Dialog>
    </>
  );
}
