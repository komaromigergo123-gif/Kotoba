import { useMemo } from 'react';
import { useApp, useAttemptHistory } from '../app/context';
import type { Config, Example } from '../domain/models';
import { exerciseEligible, selectPool } from '../practice/engine';
import { permittedExercises } from '../practice/policy';

export function PracticePoolSummary({ config }: { config: Config }) {
  const { words, examples } = useApp();
  const { attempts, metrics } = useAttemptHistory();
  const pool = useMemo(
    () => selectPool(words, attempts, config, metrics),
    [
      words,
      attempts,
      metrics,
      config.packIds,
      config.wordIds,
      config.selection,
      config.weakSkill,
      config.objective,
    ],
  );
  const available = useMemo(() => {
    const groups = new Map<string, Example[]>();
    for (const example of examples)
      for (const id of example.vocabularyIds) groups.set(id, [...(groups.get(id) ?? []), example]);
    return pool.filter((w) =>
      permittedExercises(config).some((id) =>
        exerciseEligible(id, w, pool, config, groups.get(w.id) ?? []),
      ),
    ).length;
  }, [
    pool,
    examples,
    config.exercises,
    config.adaptive,
    config.mode,
    config.assessmentKind,
    config.mentalDirection,
    config.contextualVariant,
    config.weakSkill,
  ]);
  return (
    <p className="muted" role="status">
      {pool.length} selected active words · {available} eligible for these exercises
      {config.mode === 'assessment'
        ? ` · up to ${Math.min(config.count, available)} distinct questions · ${config.assessmentKind === 'self-assessed' ? 'mental recall' : 'objectively checked'}`
        : ` · ${config.adaptive ? 'adaptive' : 'manual'} practice`}
      .{' '}
      {available < pool.length &&
        'Choice/matching need distinct unambiguous entries; reading needs kanji; contextual exercises need authored examples.'}
    </p>
  );
}
