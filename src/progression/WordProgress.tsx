import type { packPreparation } from './policy';

export function WordProgress({
  entries,
}: {
  entries: ReturnType<typeof packPreparation>['wordProgress'];
}) {
  return (
    <section className="word-progress">
      <h2>Word progress</h2>
      <ul className="word-progress-list">
        {entries.map(({ word, percent, change }) => (
          <li key={word.id} className="word-progress-row">
            <div className="word-progress-label">
              <strong lang="ja">{word.japanese}</strong>
              <span>{word.meanings.join(' / ')}</span>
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
                aria-label={`Session change ${Math.round(change)} percentage points`}
              >
                {change > 0 ? '+' : ''}
                {Math.round(change)}%
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
