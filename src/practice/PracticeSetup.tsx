import { ExercisePreviewLink } from '../components/ExercisePreviewLink';
import { useBackLayer } from '../components/backLayers';
import { useId, useState, useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { introducedInPacks } from '../guided/progression';
import { Play } from 'lucide-react';
import { useApp, useAttemptHistory } from '../app/context';
import { ActionDialog, Button, Dialog, Field } from '../components/ui';
import { DifficultWordsList } from '../progression/DifficultWords';
import type { Config, Word } from '../domain/models';
import { Familiarization } from './Familiarization';
import { registry } from './exercises';
import { selectPool } from './engine';
import {
  DIFFICULT_PRACTICE_COUNT,
  PRACTICE_EXERCISES,
  QUICK_PRACTICE_COUNT,
  automaticExercises,
  globalDifficultConfig,
  quickPractice,
  usesAutomaticExercises,
} from './quickPractice';

// The unofficial Practice "Exam" activity was removed in v0.15.0 (PA-17); its earlier results
// stay readable through ExamResults, and the pack's official Final exam is unaffected.
export const setupTitles = {
  custom: 'Custom practice',
  difficult: 'Difficult words',
  review: 'Vocabulary review',
} as const;
/** Learning focus (v0.16.1, formerly Objective); stored values are unchanged. */
export const learningFocusOptions = [
  ['balanced', 'Balanced', 'Practice both directions.'],
  ['comprehension', 'Comprehension', 'Recognize Japanese and recall meanings and readings.'],
  ['production', 'Recall', 'Build Japanese words and complete sentences.'],
] as const;
/** Questions per session, one limit wherever it is edited (PA-10). */
export const MAX_QUESTION_COUNT = 10000;
export const validQuestionCount = (count: number) =>
  Number.isInteger(count) && count >= 1 && count <= MAX_QUESTION_COUNT;
export type Setup = keyof typeof setupTitles;
const selectionHints: Record<Config['selection'], string> = {
  mixed: 'New words and words you have practiced, balanced by need.',
  random: 'Any words in the chosen vocabulary.',
  unpracticed: 'Only words you have not practiced yet.',
  weak: 'Words marked difficult or with weak skills, in an ordinary session.',
  familiar: 'Words you know well, for review.',
  unfamiliar: 'Words you do not know well yet.',
};

export function PracticeSetup({
  activity,
  preferences,
  initialPack,
  busy,
  error,
  onClose,
  onLaunch,
  onSave,
}: {
  activity: Setup;
  preferences?: boolean;
  initialPack?: string;
  busy: boolean;
  error?: string;
  onClose: () => void;
  onLaunch: (config: Config) => void;
  onSave: (config: Config) => void;
}) {
  const { packs, settings, practiceWords: words } = useApp();
  const attempts = useAttemptHistory();
  const { metrics } = attempts;
  useBackLayer(true, () => {
    if (!busy) onClose();
  });
  const review = activity === 'review';
  const difficult = activity === 'difficult';
  const [config, setConfig] = useState<Config>(() => {
    const base = quickPractice(settings.config);
    const scoped = { ...base, packIds: initialPack ? [initialPack] : base.packIds };
    // Difficult words never inherit the Quick practice pack scope (v0.16.1): the setup starts
    // library-wide, like the one-click action, unless it was opened for a pack.
    if (difficult) return globalDifficultConfig(settings.config, initialPack ? [initialPack] : []);
    // A one-off Custom session always opens at ten. Preferences edits the actual Quick preset.
    return activity === 'custom' && !preferences
      ? { ...scoped, count: QUICK_PRACTICE_COUNT, unlimited: false }
      : scoped;
  });
  const [reviewWords, setReviewWords] = useState<Word[]>();
  // All vocabulary or Selected packs (PA-13); a selection is kept while switching back and forth.
  const [selectedPacks, setSelectedPacks] = useState(() => !!config.packIds.length);
  const [packChoice, setPackChoice] = useState(config.packIds);
  // The count is edited as text and committed only when valid (PA-02).
  const [countDraft, setCountDraft] = useState(() => String(config.count || ''));
  const countValid = validQuestionCount(Number(countDraft));
  const countHintId = useId();
  const exerciseIdPrefix = useId();
  const noPackChosen = selectedPacks && !config.packIds.length;
  const activeCount = useMemo(() => words.filter((word) => !word.archived).length, [words]);
  // Difficult-word practice over selected packs shows only their introduced words (D10).
  const scopedPacks = difficult ? config.packIds : [];
  const learnings = useLiveQuery(() => db.packLearning.bulkGet(scopedPacks), [scopedPacks.join()]);
  const loading = !!scopedPacks.length && !learnings;
  const allowed =
    scopedPacks.length && learnings ? introducedInPacks(words, learnings, scopedPacks) : undefined;
  const launch = difficult
    ? { ...config, introducedOnly: config.packIds.length ? true : undefined }
    : config;
  const pool = useMemo(
    () =>
      loading
        ? []
        : selectPool(
            allowed ? words.filter((word) => allowed.has(word.id)) : words,
            attempts,
            review ? { ...config, selection: 'random' } : config,
            metrics,
          ),
    [
      loading,
      words,
      attempts,
      review,
      metrics,
      config.packIds,
      config.wordIds,
      config.selection,
      config.weakSkill,
      config.objective,
      learnings,
    ],
  );
  // Automatic exercises need no choice; Customize exercises opens for a restriction (v0.16.1).
  const automatic = usesAutomaticExercises(config);
  const [showExercises, setShowExercises] = useState(() => !automatic);
  const incomplete =
    noPackChosen ||
    (!review && (!config.exercises.length || (!config.unlimited && !difficult && !countValid)));
  const emptyMessage = difficult
    ? 'No difficult words in this selection.'
    : !words.some((word) => !word.archived)
      ? 'Add words in Vocabulary to practice.'
      : 'No words match. Choose another word selection or more packs.';
  if (reviewWords) return <Familiarization words={reviewWords} onClose={onClose} />;
  return (
    <Dialog
      className={activity === 'custom' ? 'custom-setup' : undefined}
      open
      title={setupTitles[activity]}
      onOpenChange={onClose}
    >
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (noPackChosen) return;
          const count = config.unlimited || review || difficult ? config.count : Number(countDraft);
          if (!review && !difficult && !config.unlimited && !validQuestionCount(count)) return;
          if (review) setReviewWords(pool);
          else onLaunch({ ...launch, count });
        }}
      >
        {preferences && <strong>Quick practice preferences</strong>}
        {difficult && (
          <p className="setup-difficult-length">
            <strong>{DIFFICULT_PRACTICE_COUNT} questions</strong>
            <span className="muted"> · missed words come back later in the session</span>
          </p>
        )}
        <div className="setup-columns">
          <div className="stack">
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
                <span className="muted setup-scope-count">{activeCount} words</span>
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
            {!review && !difficult && (
              <div className="stack">
                <Field label="Word selection">
                  <select
                    value={config.selection}
                    onChange={(event) =>
                      setConfig({
                        ...config,
                        selection: event.target.value as Config['selection'],
                      })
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
                <p className="muted field-hint full">{selectionHints[config.selection]}</p>
              </div>
            )}
          </div>
          {!review && !difficult && (
            <fieldset className="setup-length">
              <legend>Session length</legend>
              <div className="setup-presets" role="group" aria-label="Session length presets">
                {[10, 20, 50].map((count) => (
                  <Button
                    key={count}
                    type="button"
                    variant="secondary"
                    aria-pressed={!config.unlimited && Number(countDraft) === count}
                    onClick={() => {
                      setCountDraft(String(count));
                      setConfig({ ...config, unlimited: false });
                    }}
                  >
                    {count}
                  </Button>
                ))}
              </div>
              <div className="setup-count">
                {!config.unlimited && (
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
                <label className="check-line">
                  <input
                    type="checkbox"
                    checked={config.unlimited}
                    onChange={(event) => setConfig({ ...config, unlimited: event.target.checked })}
                  />{' '}
                  Unlimited session
                </label>
                {!config.unlimited && countDraft !== '' && !countValid && (
                  <p className="muted field-hint full" id={countHintId}>
                    Enter a whole number from 1 to {MAX_QUESTION_COUNT.toLocaleString('en')}.
                  </p>
                )}
              </div>
            </fieldset>
          )}
        </div>
        {!review && !difficult && (
          <fieldset className="setup-objective">
            <legend>Learning focus</legend>
            {learningFocusOptions.map(([id, label, hint]) => (
              <label className="setup-choice" key={id}>
                <input
                  type="radio"
                  name="setup-objective"
                  checked={(config.objective ?? 'balanced') === id}
                  onChange={() => setConfig({ ...config, objective: id })}
                />
                <span>
                  <strong>{label}</strong>
                  <small>{hint}</small>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {!review && (
          <>
            {/* Automatic exercises by default; a restriction is optional (v0.16.1). */}
            <details
              className="setup-exercises-details"
              open={showExercises}
              onToggle={(event) => setShowExercises(event.currentTarget.open)}
            >
              <summary>
                Customize exercises
                <span className="muted">
                  {' '}
                  ·{' '}
                  {automatic
                    ? 'All suitable exercises'
                    : `${config.exercises.length} of ${PRACTICE_EXERCISES.length}${config.adaptive ? ', adaptive' : ''}`}
                </span>
              </summary>
              <div className="stack">
                <p className="muted field-hint">
                  {automatic
                    ? 'Kotoba chooses among all exercises each word can use, favoring skills that need work and your learning focus. Uncheck exercises to leave them out.'
                    : config.adaptive
                      ? 'Kotoba chooses only among the checked exercises, favoring skills that need work.'
                      : 'Each question uses one of the checked exercises, without adapting to your results.'}
                </p>
                <fieldset className="stack">
                  <legend>Exercises</legend>
                  <div className="checks setup-exercises">
                    {PRACTICE_EXERCISES.map((id) => (
                      <div key={id} className="check-line setup-exercise">
                        <input
                          aria-label={registry[id].name}
                          id={`${exerciseIdPrefix}-${id}`}
                          type="checkbox"
                          aria-describedby={`${exerciseIdPrefix}-${id}-hint`}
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
                        <span>
                          <ExercisePreviewLink exercise={id} />
                          <small className="muted" id={`${exerciseIdPrefix}-${id}-hint`}>
                            {registry[id].description}
                          </small>
                        </span>
                      </div>
                    ))}
                  </div>
                </fieldset>
                <label className="check-line">
                  <input
                    type="checkbox"
                    checked={!!config.adaptive}
                    onChange={(event) => setConfig({ ...config, adaptive: event.target.checked })}
                  />{' '}
                  Choose exercises adaptively
                </label>
                {!automatic && (
                  <Button
                    type="button"
                    variant="secondary"
                    className="setup-reset-exercises"
                    onClick={() => setConfig(automaticExercises(config))}
                  >
                    Use all exercises
                  </Button>
                )}
              </div>
            </details>
            {/* Shown outside the disclosure so a collapsed empty selection is explained. */}
            {!config.exercises.length && (
              <p className="muted field-hint" role="status">
                Choose at least one exercise, or use all exercises.
              </p>
            )}
          </>
        )}
        {!loading && !noPackChosen && (
          <div className="setup-summary" role="status">
            {pool.length ? (
              <>
                <strong>
                  {pool.length} {pool.length === 1 ? 'word' : 'words'} available
                </strong>
                {difficult && (
                  <ActionDialog title="Difficult words" label="View words">
                    {() => <DifficultWordsList words={pool} metrics={metrics} />}
                  </ActionDialog>
                )}
              </>
            ) : (
              <span className="muted">{emptyMessage}</span>
            )}
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {/* Quick practice changes only here, never by starting a session (v0.17.0, 11A). */}
          {activity === 'custom' && (
            <Button
              type="button"
              variant="secondary"
              disabled={busy || incomplete}
              onClick={() =>
                onSave({ ...config, count: config.unlimited ? config.count : Number(countDraft) })
              }
            >
              Save as Quick default
            </Button>
          )}
          <Button type="submit" disabled={busy || incomplete || !pool.length}>
            <Play size={16} /> {review ? 'Start review' : 'Start practice'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
