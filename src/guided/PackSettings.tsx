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

/**
 * One session length of a pack (D34, issue #27). The draft may be empty or invalid while typing;
 * only a valid whole number is saved, with the same limits as Session length in practice setup.
 * Without a value the session is unlimited.
 */
function QuestionCountSetting({
  legend,
  label,
  value,
  onChange,
  allowUnlimited = false,
  hint,
}: {
  legend: string;
  label: string;
  value?: number;
  onChange: (count: number | undefined) => void;
  allowUnlimited?: boolean;
  hint: string;
}) {
  const [draft, setDraft] = useState<string>();
  const text = draft ?? (value === undefined ? '' : String(value));
  const valid = validQuestionCount(Number(text));
  const hintId = useId();
  const set = (next: string) => {
    setDraft(next);
    const count = Number(next);
    if (next !== '' && validQuestionCount(count) && count !== value) onChange(count);
  };
  const invalid = text !== '' && !valid;
  return (
    <fieldset className="setup-length">
      <legend>{legend}</legend>
      <div className="setup-presets" role="group" aria-label={`${legend} presets`}>
        {[10, 20, 50].map((count) => (
          <Button
            key={count}
            type="button"
            variant="secondary"
            aria-pressed={valid && Number(text) === count}
            onClick={() => set(String(count))}
          >
            {count}
          </Button>
        ))}
        {allowUnlimited && (
          <Button
            type="button"
            variant="secondary"
            aria-pressed={value === undefined && !draft}
            onClick={() => {
              setDraft(undefined);
              if (value !== undefined) onChange(undefined);
            }}
          >
            Unlimited
          </Button>
        )}
      </div>
      <div className="form-grid">
        <Field label={label}>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_QUESTION_COUNT}
            step={1}
            required={!allowUnlimited}
            placeholder={allowUnlimited ? 'Unlimited' : undefined}
            aria-invalid={invalid}
            aria-describedby={invalid ? hintId : undefined}
            value={text}
            onChange={(event) => set(event.target.value)}
            onBlur={() => setDraft(undefined)}
          />
        </Field>
        {invalid && (
          <p className="muted field-hint full" id={hintId}>
            Enter a whole number from 1 to {MAX_QUESTION_COUNT.toLocaleString('en')}.
          </p>
        )}
      </div>
      <p className="muted field-hint">{hint}</p>
    </fieldset>
  );
}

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
      <QuestionCountSetting
        legend="Questions per session"
        label="Question count"
        value={readinessQuestionCount(value)}
        onChange={(count) => save({ questionCount: count })}
        hint="Applies to exam preparation once every group is introduced. Fewer questions are planned when fewer remain. Group practice keeps its own length."
      />
      <QuestionCountSetting
        legend="After the exam is passed"
        label="Questions after the exam"
        value={value.learnedQuestionCount}
        onChange={(count) => save({ learnedQuestionCount: count })}
        allowUnlimited
        hint="A set number ends with results, and the next session goes on with the words not asked yet. Unlimited continues until you finish it."
      />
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
