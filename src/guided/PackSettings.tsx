import { useApp } from '../app/context';
import { Field } from '../components/ui';
import { guidedPreferencesSchema, type GuidedPreferences } from './models';
import { saveGuidedPreferences } from './service';

export function LearningPreferences({
  packId,
  preferences,
}: {
  packId: string;
  preferences?: GuidedPreferences;
}) {
  const { run } = useApp();
  const value = preferences ?? guidedPreferencesSchema.parse({});
  const save = (change: Partial<GuidedPreferences>) =>
    void run(() => saveGuidedPreferences(packId, change));
  return (
    <div className="stack">
      <div className="stack">
        <Field label="Words per group">
          <select
            value={value.groupSize}
            onChange={(e) => save({ groupSize: Number(e.target.value) as 5 | 10 | 15 })}
          >
            {[5, 10, 15].map((n) => (
              <option key={n} value={n}>
                {n} words
              </option>
            ))}
          </select>
        </Field>
        <Field label="Learning objective">
          <select
            value={value.objective}
            onChange={(e) => save({ objective: e.target.value as GuidedPreferences['objective'] })}
          >
            <option value="balanced">Balanced</option>
            <option value="comprehension">Comprehension</option>
            <option value="production">Production</option>
          </select>
        </Field>
        <Field label="Practice interaction">
          <select
            value={value.retrieval}
            onChange={(e) => save({ retrieval: e.target.value as GuidedPreferences['retrieval'] })}
          >
            <option value="mixed">Mixed</option>
            <option value="mental">Mental / spoken</option>
            <option value="typed">Typed</option>
          </select>
        </Field>
        <label className="check-line">
          <input
            type="checkbox"
            checked={value.includePrevious}
            onChange={(e) => save({ includePrevious: e.target.checked })}
          />
          Include earlier vocabulary
        </label>
        <p className="muted">
          Group size applies to future groups. Current questions stay unchanged.
        </p>
      </div>
    </div>
  );
}
