import { useId, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { introducedInPacks } from '../guided/progression';
import { Play } from 'lucide-react';
import { useApp, useAttemptHistory } from '../app/context';
import { Button, Dialog, Field } from '../components/ui';
import type { Config, Word } from '../domain/models';
import { Familiarization } from './Familiarization';
import { exercises } from './exercises';
import { selectPool } from './engine';
import { DIFFICULT_PRACTICE_COUNT, difficultPracticeConfig, quickPractice } from './quickPractice';

// The unofficial Practice "Exam" activity was removed in v0.15.0 (PA-17); its earlier results
// stay readable through ExamResults, and the pack's official Final exam is unaffected.
export const setupTitles = {
  custom: 'Custom practice',
  difficult: 'Difficult words',
  review: 'Vocabulary review',
  preferences: 'Quick practice preferences',
} as const;
/** Questions per session, one limit wherever it is edited (PA-10). */
export const MAX_QUESTION_COUNT = 10000;
export const validQuestionCount = (count: number) =>
  Number.isInteger(count) && count >= 1 && count <= MAX_QUESTION_COUNT;
export type Setup = keyof typeof setupTitles;

export function PracticeSetup({
  activity,
  initialPack,
  busy,
  error,
  onClose,
  onLaunch,
  onSave,
}: {
  activity: Setup;
  initialPack?: string;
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
  const difficult = activity === 'difficult';
  const [config, setConfig] = useState<Config>(() => {
    const base = quickPractice(settings.config);
    const scoped = { ...base, packIds: initialPack ? [initialPack] : base.packIds };
    if (difficult) return difficultPracticeConfig(settings.config, scoped.packIds);
    return scoped;
  });
  const [reviewWords, setReviewWords] = useState<Word[]>();
  // All vocabulary or Selected packs (PA-13); a selection is kept while switching back and forth.
  const [selectedPacks, setSelectedPacks] = useState(() => !!config.packIds.length);
  const [packChoice, setPackChoice] = useState(config.packIds);
  // The count is edited as text and committed only when valid (PA-02).
  const [countDraft, setCountDraft] = useState(() => String(config.count || ''));
  const countValid = validQuestionCount(Number(countDraft));
  const countHintId = useId();
  const noPackChosen = selectedPacks && !config.packIds.length;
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
          if (noPackChosen) return;
          const count = config.unlimited || review || difficult ? config.count : Number(countDraft);
          if (!review && !difficult && !config.unlimited && !validQuestionCount(count)) return;
          if (review) setReviewWords(pool);
          else if (preferences) onSave({ ...config, count });
          else onLaunch({ ...launch, count });
        }}
      >
        <fieldset className="setup-scope">
          <legend>Vocabulary</legend>
          <div className="setup-scope-choice">
            <label className="check-line">
              <input
                type="radio"
                name="setup-scope"
                checked={!selectedPacks}
                onChange={() => {
                  setSelectedPacks(false);
                  setConfig({ ...config, packIds: [] });
                }}
              />
              All vocabulary
            </label>
            <label className="check-line">
              <input
                type="radio"
                name="setup-scope"
                checked={selectedPacks}
                disabled={!packs.length}
                onChange={() => {
                  setSelectedPacks(true);
                  setConfig({ ...config, packIds: packChoice });
                }}
              />
              Selected packs
            </label>
          </div>
          {selectedPacks && (
            <div className="checks setup-packs" role="group" aria-label="Packs">
              {packs.map((pack) => (
                <label className="check-line" key={pack.id}>
                  <input
                    type="checkbox"
                    checked={config.packIds.includes(pack.id)}
                    onChange={(event) => {
                      const packIds = event.target.checked
                        ? [...config.packIds, pack.id]
                        : config.packIds.filter((id) => id !== pack.id);
                      setPackChoice(packIds);
                      setConfig({ ...config, packIds });
                    }}
                  />
                  {pack.name}
                </label>
              ))}
            </div>
          )}
          {noPackChosen && <p className="muted field-hint">Choose at least one pack.</p>}
        </fieldset>
        {!review && (
          <>
            <div className="form-grid">
              {!difficult && (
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
              {preferences && (
                <Field label="Practice objective">
                  <select
                    value={config.objective ?? 'balanced'}
                    onChange={(event) =>
                      setConfig({
                        ...config,
                        objective: event.target.value as Config['objective'],
                      })
                    }
                  >
                    <option value="balanced">Balanced</option>
                    <option value="comprehension">Comprehension</option>
                    <option value="production">Production</option>
                  </select>
                </Field>
              )}
              {!difficult && !config.unlimited && (
                <Field label="Question count">
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={MAX_QUESTION_COUNT}
                    step={1}
                    required
                    aria-invalid={countDraft !== '' && !countValid}
                    aria-describedby={countDraft !== '' && !countValid ? countHintId : undefined}
                    value={countDraft}
                    onChange={(event) => setCountDraft(event.target.value)}
                    onBlur={() => {
                      if (countValid) setCountDraft(String(Number(countDraft)));
                    }}
                  />
                </Field>
              )}
              {!difficult && !config.unlimited && countDraft !== '' && !countValid && (
                <p className="muted field-hint full" id={countHintId}>
                  Enter a whole number from 1 to {MAX_QUESTION_COUNT.toLocaleString('en')}.
                </p>
              )}
              {difficult ? (
                <span className="muted">{DIFFICULT_PRACTICE_COUNT} questions</span>
              ) : (
                <label className="check-line">
                  <input
                    type="checkbox"
                    checked={config.unlimited}
                    onChange={(event) => setConfig({ ...config, unlimited: event.target.checked })}
                  />{' '}
                  Unlimited session
                </label>
              )}
            </div>
            <fieldset className="stack">
              <legend>Exercises</legend>
              <div className="checks setup-exercises">
                {exercises
                  .filter(({ id }) => id !== 'en-ja-type' && id !== 'introduction')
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
              <label className="check-line">
                <input
                  type="checkbox"
                  checked={!!config.adaptive}
                  onChange={(event) => setConfig({ ...config, adaptive: event.target.checked })}
                />{' '}
                Choose exercises adaptively
              </label>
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
              noPackChosen ||
              (!review && (!config.exercises.length || (!config.unlimited && !countValid))) ||
              (!preferences && !pool.length)
            }
          >
            {!preferences && <Play size={16} />}{' '}
            {preferences ? 'Save preferences' : review ? 'Start review' : 'Start practice'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
