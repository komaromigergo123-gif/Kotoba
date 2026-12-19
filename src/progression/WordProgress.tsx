import type { packPreparation } from './policy';

/** Display only: the change is in percentage points and shown with a percent sign. */
export const sessionChange = (change: number) => {
  const rounded = Math.round(change) || 0;
  // An unchanged word says so rather than 0% (PA-24; a dash until v0.16.2).
  return rounded ? `${rounded > 0 ? '+' : ''}${rounded}%` : 'Unchanged';
};

export function WordProgress({
  entries,
}: {
  entries: (ReturnType<typeof packPreparation>['wordProgress'][number] & {
    introducedOnly?: boolean;
  })[];
}) {
  return (
    <section className="word-progress">
      <h2>Word progress</h2>
      {/* Column captions once at the top of each list column that has rows (PA-24, A86). */}
      <div className="word-progress-head" aria-hidden="true">
        {(entries.length > 1 ? [0, 1] : [0]).map((column) => (
          <div className="word-progress-value" key={column}>
            <span />
            <span>Progress</span>
            <span>This session</span>
          </div>
        ))}
      </div>
      <ul className="word-progress-list">
        {entries.map(({ word, percent, change, introducedOnly }) => (
          <li key={word.id} className="word-progress-row">
            <div className="word-progress-label">
              <strong lang="ja">{word.japanese}</strong>
              <span>{word.meanings.join(' / ')}</span>
              {introducedOnly && <small className="muted">Introduced only</small>}
            </div>
            <div className="word-progress-value">
              <progress max={100} value={percent} aria-label={`${word.japanese} exam readiness`} />
              <span>{Math.round(percent)}%</span>
              <span
                className={
                  change > 0 ? 'result-correct' : change < 0 ? 'result-incorrect' : 'muted'
                }
                aria-label={`This session ${sessionChange(change).toLowerCase()}`}
              >
                {sessionChange(change)}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
