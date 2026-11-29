import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../app/context';
import { Field } from '../components/ui';
import { db } from '../db/database';
import { guidedPreferencesSchema, type GuidedPreferences } from './models';
import { saveGuidedPreferences } from './service';

export function PackSettings() {
  const { packs } = useApp();
  const [selected, setSelected] = useState('');
  const packId = packs.some((p) => p.id === selected) ? selected : (packs[0]?.id ?? '');
  const learning = useLiveQuery(() => db.packLearning.get(packId), [packId]);
  return (
    <section className="panel stack">
      <h2>Pack settings</h2>
      {packs.length ? (
        <>
          <Field label="Pack">
            <select value={packId} onChange={(e) => setSelected(e.target.value)}>
              {packs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <LearningPreferences key={packId} packId={packId} preferences={learning?.preferences} />
        </>
      ) : (
        <p>Create a pack in Packs to configure its groups.</p>
      )}
    </section>
  );
}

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
        <Field label="Recall interaction">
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
          Group size changes apply to future groups. Active questions keep their saved settings.
          Counts and selection weights are engineering defaults, not a validated memory model.
        </p>
      </div>
    </div>
  );
}
