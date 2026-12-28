import { useId, useState } from 'react';
import { useApp } from '../app/context';
import { Button, Field } from '../components/ui';
import { MAX_QUESTION_COUNT, validQuestionCount } from '../practice/PracticeSetup';
import { guidedPreferencesSchema, readinessQuestionCount, type GuidedPreferences } from './models';
import { saveGuidedPreferences } from './service';

/**
 * Learning focus for a pack's group practice (v0.16.1). Stored values are unchanged; the
 * descriptions follow `planGuidedQuestions`: the focus chooses the recall exercises.
 */
export const packFocusOptions = [
  ['balanced', 'Balanced', 'Recall practice types meanings and readings and builds words.'],
  [
    'comprehension',
    'Comprehension',
    'Recall practice types meanings and readings, without building words from English.',
  ],
  ['production', 'Recall', 'Recall practice builds the Japanese word from its English meaning.'],
] as const;
/** Practice style (formerly Practice interaction); stored values are unchanged (v0.16.1). */
export const practiceStyleOptions = [
  [
    'mixed',
    'Mixed',
    'Typed answers, word building and choices, plus Flashcards for words that have not earned them yet.',
  ],
  [
    'mental',
    'Flashcards only',
    'Recall each word, reveal it and rate yourself. No typing or choices.',
  ],
  [
    'typed',
    'Without flashcards',
    'Typed answers, word building and choices. No self-rated Flashcards.',
  ],
] as const;

/** Pack settings (v0.16.1, formerly Learning preferences), saved as each change is made. */
export function PackSettings({
  packId,
  preferences,
}: {
  packId: string;
  preferences?: GuidedPreferences;
}) {
  const { run } = useApp();
  // Shown at once while the change is saved; the saved preferences stay authoritative.
  const [pending, setPending] = useState<Partial<GuidedPreferences>>({});
  const value = { ...(preferences ?? guidedPreferencesSchema.parse({})), ...pending };
  const save = (change: Partial<GuidedPreferences>) => {
    setPending((current) => ({ ...current, ...change }));
    void run(() => saveGuidedPreferences(packId, change));
  };
  // Questions per session (D34): the draft may be empty or invalid while typing; only a valid
  // whole number is saved, with the same limits as Session length in practice setup.
  const questionCount = readinessQuestionCount(value);
  const [countDraft, setCountDraft] = useState<string>();
  const countText = countDraft ?? String(questionCount);
  const countValid = validQuestionCount(Number(countText));
  const countHintId = useId();
  const setCount = (text: string) => {
    setCountDraft(text);
    const count = Number(text);
    if (text !== '' && validQuestionCount(count) && count !== questionCount)
      save({ questionCount: count });
  };
  return (
    <div className="stack pack-settings">
      <fieldset className="setup-length">
        <legend>Words per group</legend>
        <div className="setup-presets" role="group" aria-label="Words per group">
          {([5, 10, 15] as const).map((size) => (
            <Button
              key={size}
              type="button"
              variant="secondary"
              aria-pressed={value.groupSize === size}
              onClick={() => save({ groupSize: size })}
            >
              {size}
            </Button>
          ))}
        </div>
        <p className="muted field-hint">
          Applies to groups not started yet. Group practice covers every word of its group.
        </p>
      </fieldset>
      <fieldset className="setup-length">
        <legend>Questions per session</legend>
        <div className="setup-presets" role="group" aria-label="Questions per session presets">
          {[10, 20, 50].map((count) => (
            <Button
              key={count}
              type="button"
              variant="secondary"
              aria-pressed={countValid && Number(countText) === count}
              onClick={() => setCount(String(count))}
            >
              {count}
            </Button>
          ))}
        </div>
        <div className="form-grid">
          <Field label="Question count">
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_QUESTION_COUNT}
              step={1}
              required
              aria-invalid={countText !== '' && !countValid}
              aria-describedby={countText !== '' && !countValid ? countHintId : undefined}
              value={countText}
              onChange={(event) => setCount(event.target.value)}
              onBlur={() => setCountDraft(undefined)}
            />
          </Field>
          {countText !== '' && !countValid && (
            <p className="muted field-hint full" id={countHintId}>
              Enter a whole number from 1 to {MAX_QUESTION_COUNT.toLocaleString('en')}.
            </p>
          )}
        </div>
        <p className="muted field-hint">
          Applies to exam preparation once every group is introduced. Fewer questions are planned
          when fewer remain. Group practice keeps its own length, and a learned pack’s practice
          continues until you finish it.
        </p>
      </fieldset>
      <fieldset className="setup-objective">
        <legend>Learning focus</legend>
        {packFocusOptions.map(([id, label, hint]) => (
          <label className="setup-choice" key={id}>
            <input
              type="radio"
              name={`pack-focus-${packId}`}
              checked={value.objective === id}
              onChange={() => save({ objective: id })}
            />
            <span>
              <strong>{label}</strong>
              <small>{hint}</small>
            </span>
          </label>
        ))}
        <p className="muted field-hint">
          Applies while you learn the groups. Once every group is introduced, exam preparation mixes
          all exercises.
        </p>
      </fieldset>
      <label className="check-line">
        <input
          type="checkbox"
          checked={value.includePrevious}
          onChange={(e) => save({ includePrevious: e.target.checked })}
        />
        Include previously introduced words
      </label>
      <p className="muted field-hint">
        Mix a few words from earlier groups into introduction practice, favoring difficult words.
      </p>
      <details className="setup-exercises-details">
        <summary>
          Advanced preferences
          <span className="muted">
            {' '}
            · {practiceStyleOptions.find(([id]) => id === value.retrieval)?.[1]}
          </span>
        </summary>
        <fieldset className="setup-objective setup-style">
          <legend>Practice style</legend>
          {practiceStyleOptions.map(([id, label, hint]) => (
            <label className="setup-choice" key={id}>
              <input
                type="radio"
                name={`pack-style-${packId}`}
                checked={value.retrieval === id}
                onChange={() => save({ retrieval: id })}
              />
              <span>
                <strong>{label}</strong>
                <small>{hint}</small>
              </span>
            </label>
          ))}
        </fieldset>
      </details>
      <p className="muted">
        Changes apply to this pack’s next practice session. Questions already planned stay
        unchanged.
      </p>
    </div>
  );
}
