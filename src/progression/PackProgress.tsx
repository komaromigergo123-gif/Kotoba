import { packSessionId } from '../guided/activity';
import { effectiveDifficulty, metricsByWord } from '../analytics/metrics';
import type { Attempt, Config, Example, Session, Word } from '../domain/models';
import { Button, ActionDialog } from '../components/ui';
import {
  examResult,
  finalExamConfig,
  packContents,
  packPreparation,
  preparationConfig,
  packPracticeConfig,
  packExamUnlocked,
  WORD_BUILDING_EXAM,
} from './policy';
import { startSession } from '../practice/engine';

export function PackProgress({
  packId,
  words,
  attempts,
  examples,
  sessions,
  config,
  introduced,
  launch,
}: {
  packId: string;
  words: Word[];
  attempts: Attempt[];
  examples: Example[];
  sessions: Session[];
  config: Config;
  introduced: boolean;
  launch: (operation: () => Promise<Session>) => void;
}) {
  const progress = packPreparation(words, attempts, examples);
  const contents = packContents(words);
  const history = sessions
    .filter((s) => s.officialExam?.packId === packId && s.status !== 'active')
    .sort((a, b) => (b.endedAt ?? b.startedAt).localeCompare(a.endedAt ?? a.startedAt));
  const completed = history.filter(
    (s) => s.officialExam?.contents === contents && examResult(s, attempts).complete,
  );
  const current = completed.filter((s) => s.officialExam?.configuration === WORD_BUILDING_EXAM);
  const learned = completed.some((s) => examResult(s, attempts).score >= 90);
  const latest = current[0];
  const best = [...current].sort(
    (a, b) => examResult(b, attempts).score - examResult(a, attempts).score,
  )[0];
  const paused = sessions.find((s) => s.status === 'active' && s.officialExam?.packId === packId);
  const ready = packExamUnlocked(packId, words, attempts, sessions, introduced, progress.ready);
  const interrupted = sessions.find(
    (s) => s.status === 'active' && !s.guided && packSessionId(s) === packId,
  );
  const memberIds = new Set(words.map((word) => word.id));
  const metrics = metricsByWord(attempts.filter((a) => memberIds.has(a.vocabularyId)));
  const hasDifficult = words.some((word) => effectiveDifficulty(word, metrics.get(word.id)));
  return (
    <div className="stack">
      <span>Introduction → Preparation → Final exam</span>
      <label>
        Exam preparation {Math.round(progress.percent)}% · {progress.ready} / {words.length} ready
      </label>
      <progress
        aria-label="Exam preparation"
        max={100}
        value={progress.percent}
        style={{ width: '100%' }}
      />
      {learned && <span>Learned</span>}
      {best && (
        <span>
          Best {examResult(best, attempts).score.toFixed(1)}% · {examResult(best, attempts).grade} ·{' '}
          {new Date(best.endedAt!).toLocaleDateString()}
        </span>
      )}
      {latest && (
        <span>
          Latest completed {examResult(latest, attempts).score.toFixed(1)}% ·{' '}
          {examResult(latest, attempts).grade} · {new Date(latest.endedAt!).toLocaleDateString()}
        </span>
      )}
      {introduced && words.length > 0 && (
        <div className="inline">
          {interrupted ? (
            <Button onClick={() => launch(async () => interrupted)}>
              {paused ? 'Resume final exam' : 'Resume practice'}
            </Button>
          ) : (
            <>
              <Button
                onClick={() =>
                  launch(() =>
                    startSession(
                      ready
                        ? packPracticeConfig(config, packId, false)
                        : preparationConfig(config, packId, words, attempts, examples),
                    ),
                  )
                }
              >
                {ready ? 'Practice this pack' : 'Continue practice'}
              </Button>
              {ready && (
                <Button
                  variant="secondary"
                  onClick={() =>
                    launch(() =>
                      startSession(finalExamConfig(config, packId, words), false, {
                        packId,
                        contents,
                      }),
                    )
                  }
                >
                  {completed.length ? 'Retake exam' : 'Take final exam'}
                </Button>
              )}
              {hasDifficult && (
                <Button
                  variant="secondary"
                  onClick={() =>
                    launch(() => startSession(packPracticeConfig(config, packId, true)))
                  }
                >
                  Practice difficult words
                </Button>
              )}
            </>
          )}
        </div>
      )}
      <ActionDialog title="Word preparation">
        {progress.entries.map((entry) => (
          <div key={entry.word.id} className="stack">
            <span>
              {entry.word.japanese} · {Math.round(entry.percent)}%
            </span>
            <progress
              aria-label={`${entry.word.japanese} preparation`}
              max={100}
              value={entry.percent}
            />
          </div>
        ))}
      </ActionDialog>
      {!!history.length && (
        <ActionDialog title="Final exam history">
          {history.map((s) => {
            const result = examResult(s, attempts);
            return (
              <p key={s.id}>
                {result.score.toFixed(1)}% · {result.grade} ·{' '}
                {result.complete ? 'Completed' : 'Incomplete'} ·{' '}
                {new Date(s.endedAt ?? s.startedAt).toLocaleDateString()}
                {s.officialExam?.contents !== contents ? ' · Previous contents' : ''}
                {s.officialExam?.configuration === WORD_BUILDING_EXAM
                  ? ' · Word building exam'
                  : ' · Earlier exam format'}
              </p>
            );
          })}
        </ActionDialog>
      )}
    </div>
  );
}
