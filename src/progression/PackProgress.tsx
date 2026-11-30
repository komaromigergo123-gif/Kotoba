import type { Attempt, Config, Session, Word } from '../domain/models';
import { Button } from '../components/ui';
import {
  examResult,
  finalExamConfig,
  packContents,
  packPreparation,
  preparationConfig,
} from './policy';
import { startSession } from '../practice/engine';

export function PackProgress({
  packId,
  words,
  attempts,
  sessions,
  config,
  introduced,
  launch,
}: {
  packId: string;
  words: Word[];
  attempts: Attempt[];
  sessions: Session[];
  config: Config;
  introduced: boolean;
  launch: (operation: () => Promise<Session>) => void;
}) {
  const progress = packPreparation(words, attempts);
  const contents = packContents(words);
  const history = sessions
    .filter((s) => s.officialExam?.packId === packId && s.status !== 'active')
    .sort((a, b) => (b.endedAt ?? b.startedAt).localeCompare(a.endedAt ?? a.startedAt));
  const completed = history.filter(
    (s) => s.officialExam?.contents === contents && examResult(s, attempts).complete,
  );
  const latest = completed[0];
  const best = [...completed].sort(
    (a, b) => examResult(b, attempts).score - examResult(a, attempts).score,
  )[0];
  const paused = sessions.find((s) => s.status === 'active' && s.officialExam?.packId === packId);
  const ready = words.length > 0 && progress.ready === words.length && introduced;
  return (
    <div className="stack">
      <span>Introduction → Preparation → Final exam</span>
      <label>
        Preparation {Math.round(progress.percent)}% · {progress.ready} / {words.length} ready
      </label>
      <progress
        aria-label="Pack preparation"
        max={100}
        value={progress.percent}
        style={{ width: '100%' }}
      />
      {best && (
        <span>
          {examResult(best, attempts).score >= 90 ? 'Learned · ' : ''}Best{' '}
          {examResult(best, attempts).score.toFixed(1)}% · {examResult(best, attempts).grade} ·{' '}
          {new Date(best.endedAt!).toLocaleDateString()}
        </span>
      )}
      {latest && (
        <span>
          Latest completed {examResult(latest, attempts).score.toFixed(1)}% ·{' '}
          {examResult(latest, attempts).grade} · {new Date(latest.endedAt!).toLocaleDateString()}
        </span>
      )}
      {introduced && (
        <Button
          onClick={() =>
            launch(async () => {
              if (paused) return paused;
              const ordinary = sessions.find(
                (s) =>
                  s.status === 'active' &&
                  !s.guided &&
                  s.config.packIds.length === 1 &&
                  s.config.packIds[0] === packId,
              );
              if (ordinary) return ordinary;
              if (ready)
                return startSession(finalExamConfig(config, packId, words), false, {
                  packId,
                  contents,
                });
              return startSession(preparationConfig(config, packId, words, attempts));
            })
          }
        >
          {paused
            ? 'Resume final exam'
            : ready
              ? completed.length
                ? 'Retake exam'
                : 'Take final exam'
              : 'Continue practice'}
        </Button>
      )}
      <details>
        <summary>Word preparation</summary>
        <p className="muted">
          25% each for checked recognition or recall, independent meaning recall, Japanese
          production, and successful recall in two sessions. Self-ratings grant no checked credit.
        </p>
        {progress.entries.map((entry) => (
          <div key={entry.word.id} className="stack">
            <span>
              {entry.word.japanese} · {entry.percent}%
              {entry.selfAssessed ? ` · ${entry.selfAssessed} self-ratings` : ''}
            </span>
            <progress
              aria-label={`${entry.word.japanese} preparation`}
              max={100}
              value={entry.percent}
            />
          </div>
        ))}
      </details>
      {!!history.length && (
        <details>
          <summary>Final exam history</summary>
          {history.map((s) => {
            const result = examResult(s, attempts);
            return (
              <p key={s.id}>
                {result.score.toFixed(1)}% · {result.grade} ·{' '}
                {result.complete ? 'Completed' : 'Incomplete'} ·{' '}
                {new Date(s.endedAt ?? s.startedAt).toLocaleDateString()}
                {s.officialExam?.contents !== contents ? ' · Previous contents' : ''}
              </p>
            );
          })}
        </details>
      )}
    </div>
  );
}
