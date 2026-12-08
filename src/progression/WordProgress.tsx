import type { packPreparation } from './policy';

/** Display only: the change is in percentage points and shown with a percent sign. */
export const sessionChange = (change: number) => {
  const rounded = Math.round(change) || 0;
  return `${rounded > 0 ? '+' : ''}${rounded}%`;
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
      <ul className="word-progress-list">
        {entries.map(({ word, percent, change, introducedOnly }) => (
          <li key={word.id} className="word-progress-row">
            <div className="word-progress-label">
              <strong lang="ja">{word.japanese}</strong>
              <span>{word.meanings.join(' / ')}</span>
              {introducedOnly && <small className="muted">Introduced only</small>}
            </div>
            <div className="word-progress-value">
              <progress
                max={100}
                value={percent}
                aria-label={`${word.japanese} exam preparation`}
              />
              <span>{Math.round(percent)}%</span>
              <span
                className={
                  change > 0 ? 'result-correct' : change < 0 ? 'result-incorrect' : 'muted'
                }
                aria-label={`Session change ${sessionChange(change)}`}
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
