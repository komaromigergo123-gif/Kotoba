import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { introducedInPacks } from '../guided/progression';
import { Play } from 'lucide-react';
import { useApp, useAttemptHistory } from '../app/context';
import { Button, Dialog, Field } from '../components/ui';
import type { Config, Word } from '../domain/models';
import { Familiarization } from './Familiarization';
import { assessmentPreset } from './assessmentPolicy';
import { exercises } from './exercises';
import { selectPool } from './engine';
import { difficultPracticeConfig, quickPractice } from './quickPractice';

export const setupTitles = {
  custom: 'Custom practice',
  difficult: 'Difficult words',
  exam: 'Exam',
  review: 'Vocabulary review',
  preferences: 'Quick practice preferences',
} as const;
export type Setup = keyof typeof setupTitles;

export function PracticeSetup({
  activity,
  initialPack,
  interrupted,
  busy,
  error,
  onClose,
  onLaunch,
  onSave,
}: {
  activity: Setup;
  initialPack?: string;
  interrupted: boolean;
  busy: boolean;
  error?: string;
  onClose: () => void;
  onLaunch: (config: Config) => void;
  onSave: (config: Config) => void;
}) {
  const { packs, settings, words } = useApp();
  const { attempts, metrics } = useAttemptHistory();
  const preferences = activity === 'preferences';
  const review = activity === 'review';
  const exam = activity === 'exam';
  const difficult = activity === 'difficult';
  const [config, setConfig] = useState<Config>(() => {
    const base = quickPractice(settings.config);
    const scoped = { ...base, packIds: initialPack ? [initialPack] : base.packIds };
    if (exam) return { ...assessmentPreset(scoped, 'balanced'), count: 20 };
    if (difficult) return difficultPracticeConfig(settings.config, scoped.packIds);
    return scoped;
  });
  const [reviewWords, setReviewWords] = useState<Word[]>();
  // Difficult-word practice over selected packs shows only their introduced words (D10).
  const scopedPacks = difficult ? config.packIds : [];
  const learnings = useLiveQuery(() => db.packLearning.bulkGet(scopedPacks), [scopedPacks.join()]);
  const loading = !!scopedPacks.length && !learnings;
  const allowed =
    scopedPacks.length && learnings ? introducedInPacks(words, learnings, scopedPacks) : undefined;
  const launch = difficult
    ? { ...config, introducedOnly: config.packIds.length ? true : undefined }
    : config;
  const pool = loading
    ? []
    : selectPool(
        allowed ? words.filter((word) => allowed.has(word.id)) : words,
        attempts,
        review ? { ...config, selection: 'random' } : config,
        metrics,
      );
  if (reviewWords) return <Familiarization words={reviewWords} onClose={onClose} />;
  return (
    <Dialog open title={setupTitles[activity]} onOpenChange={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (review) setReviewWords(pool);
          else if (preferences) onSave(config);
          else onLaunch(launch);
        }}
      >
        <fieldset className="stack">
          <legend>Vocabulary packs</legend>
          <label className="check-line">
            <input
              type="checkbox"
              checked={!config.packIds.length}
              onChange={() => setConfig({ ...config, packIds: [] })}
            />{' '}
            All vocabulary
          </label>
          {!!packs.length && (
            <div className="checks setup-packs">
              {packs.map((pack) => (
                <label className="check-line" key={pack.id}>
                  <input
                    type="checkbox"
                    checked={config.packIds.includes(pack.id)}
                    onChange={(event) =>
                      setConfig({
                        ...config,
                        packIds: event.target.checked
                          ? [...config.packIds, pack.id]
                          : config.packIds.filter((id) => id !== pack.id),
                      })
                    }
                  />
                  {pack.name}
                </label>
              ))}
            </div>
          )}
        </fieldset>
        {!review && (
          <>
            <div className="form-grid">
              {!difficult && !exam && (
                <Field label="Word selection">
                  <select
                    value={config.selection}
                    onChange={(event) =>
                      setConfig({ ...config, selection: event.target.value as Config['selection'] })
                    }
                  >
                    <option value="mixed">Mix of new and practiced words</option>
                    <option value="random">Any words</option>
                    <option value="unpracticed">Unpracticed</option>
                    <option value="weak">Difficult</option>
                    <option value="familiar">Familiar</option>
                    <option value="unfamiliar">Unfamiliar</option>
                  </select>
                </Field>
              )}
              {!config.unlimited && (
                <Field label="Question count">
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    required
                    value={config.count || ''}
                    onChange={(event) =>
                      setConfig({ ...config, count: Number(event.target.value) })
                    }
                  />
                </Field>
              )}
              {!exam && (
                <label className="check-line">
                  <input
                    type="checkbox"
                    checked={config.unlimited}
                    onChange={(event) => setConfig({ ...config, unlimited: event.target.checked })}
                  />{' '}
                  Unlimited session
                </label>
              )}
              {exam && (
                <Field label="Answer feedback">
                  <select
                    value={config.feedbackMode ?? 'deferred'}
                    onChange={(event) =>
                      setConfig({
                        ...config,
                        feedbackMode: event.target.value as Config['feedbackMode'],
                      })
                    }
                  >
                    <option value="deferred">After the exam</option>
                    <option value="immediate">After each answer</option>
                  </select>
                </Field>
              )}
            </div>
            <fieldset className="stack">
              <legend>Exercises</legend>
              <div className="checks setup-exercises">
                {exercises
                  .filter(
                    ({ id }) =>
                      id !== 'en-ja-type' && id !== 'introduction' && (!exam || id !== 'mental'),
                  )
                  .map(({ id, name }) => (
                    <label key={id} className="check-line">
                      <input
                        type="checkbox"
                        checked={config.exercises.includes(id)}
                        onChange={(event) =>
                          setConfig({
                            ...config,
                            exercises: event.target.checked
                              ? [...config.exercises, id]
                              : config.exercises.filter((item) => item !== id),
                          })
                        }
                      />
                      {name}
                    </label>
                  ))}
              </div>
              {!exam && (
                <label className="check-line">
                  <input
                    type="checkbox"
                    checked={!!config.adaptive}
                    onChange={(event) => setConfig({ ...config, adaptive: event.target.checked })}
                  />{' '}
                  Choose exercises adaptively
                </label>
              )}
            </fieldset>
          </>
        )}
        {difficult && !loading && !pool.length && (
          <p className="muted">No difficult words in this selection.</p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={
              busy ||
              (!review && (!config.exercises.length || (!config.unlimited && !config.count))) ||
              (!preferences && (!pool.length || (interrupted && !review)))
            }
          >
            {!preferences && <Play size={16} />}{' '}
            {preferences
              ? 'Save preferences'
              : review
                ? 'Start review'
                : exam
                  ? 'Start exam'
                  : 'Start practice'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
