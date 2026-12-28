import { ExercisePreviewLink } from '../components/ExercisePreviewLink';
import { familiarityLabels } from '../domain/labels';
import { useApp } from '../app/context';
import { db } from '../db/database';
import { registry } from '../practice/exercises';
import { packExercises } from './skills';
import { defaultPolicy } from './credit';

export function FamiliaritySettings() {
  const { settings, run } = useApp();
  const policy = settings.familiarityPolicy ?? defaultPolicy;
  return (
    <section className="panel stack">
      <h2>{familiarityLabels.familiar}</h2>
      <p className="muted">
        Choose what to skip for newly familiar words. Recheck removes automatic credit if a word
        becomes difficult. Earned progress stays.
      </p>
      <div className="credit-settings">
        <span>Exercise</span>
        <span>Auto-complete</span>
        <span>Recheck if difficult</span>
        {packExercises.map((id) => {
          const name = registry[id].name;
          const auto = policy.auto.includes(id);
          return (
            <div key={id}>
              <ExercisePreviewLink exercise={id} />
              {(['auto', 'recheck'] as const).map((key) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    aria-label={`${key === 'auto' ? 'Auto-complete' : 'Recheck if difficult'} · ${name}`}
                    checked={policy[key].includes(id)}
                    disabled={key === 'recheck' && !auto}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      void run(() =>
                        db.transaction('rw', db.settings, async () => {
                          const saved =
                            (await db.settings.get('user'))?.familiarityPolicy ?? defaultPolicy;
                          const next = {
                            ...saved,
                            [key]: checked
                              ? [...new Set([...saved[key], id])]
                              : saved[key].filter((x) => x !== id),
                          };
                          next.recheck = next.recheck.filter((x) => next.auto.includes(x));
                          await db.settings.update('user', { familiarityPolicy: next });
                        }),
                      );
                    }}
                  />
                </label>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}
